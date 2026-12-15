import { OpResult, Prepared, execute } from "./engine";
import { clearBeat as opClearBeat, clearMeasureContent, clearRange, deleteNote } from "./ops";
import { Selection, TrackScope, expandAtomic, resolveScope, selectStructuralMeasure } from "./selection";
import { Payload, Slice, copyPayload, putSlice, realizeBeats, takeSlice } from "./clipboard";
import { insertPayload } from "./ops";
import { Piece, assemble, blocks, carve, isRepeat, linkTwins, lockedChange, nextName, propagate, sections, tidyLinks } from "./sections";
import { restore, snapshot } from "./snapshot";
import { Beat, Duration, Note, Song, Track, barTicks, beatTicks, demoSong, drumName, fretted, midiOf, pitchName, placeMidi, setRepeat, voiceTicks } from "./model";

/** Ciò che il file aperto contiene e Sashimi non riproduce esattamente. */
export interface Issue { level: "approx" | "missing"; what: string; count: number; at: [number, number][] }
export interface Cursor { track: number; bar: number; voice: number; beat: number; s: number }
export const prefs = {
  profile: "sidebar" as "sidebar" | "horizontal",
  tab: "notation", sidebarOpen: true, sidebar: 262, zoom: 100, view: "track" as "track" | "score",
  theme: "auto" as "auto" | "light" | "dark", panel: "none" as "none" | "instrument" | "keyboard" | "roll", overview: 172, overviewOpen: true,
  layout: "wide" as "wide" | "page",
  /** Dopo aver scritto un tasto il cursore resta ("stay") o passa al movimento seguente ("next"). */
  entryStep: "stay" as "stay" | "next",
  // strumenti: preferiti, nascosti, gruppi chiusi, righe di gruppi e pulsanti spostati dall'utente
  pinned: [] as string[], hidden: [] as string[], closed: [] as string[], rows: [] as string[][], tools: {} as Record<string, string[]>,
};
try { Object.assign(prefs, JSON.parse(localStorage.getItem("sashimi.prefs") ?? "{}")); } catch { /* preferenze illeggibili: valori iniziali */ }
export const savePrefs = () => localStorage.setItem("sashimi.prefs", JSON.stringify(prefs));

export const st = {
  song: demoSong(),
  cur: { track: 0, bar: 0, voice: 0, beat: 0, s: 5 } as Cursor,
  anchor: null as { bar: number; beat: number } | null,
  /** Battute strutturali scelte con il comando apposito: l'intervallo `anchor`..`cur` le mostra, questo ne dice il livello. */
  structural: null as { from: number; to: number } | null,
  dur: 8 as Duration, dots: 0, tup: undefined as [number, number] | undefined,
  dirty: false,
  /** Revisione del documento: cresce a ogni modifica, annullamento e ripristino. */
  rev: 0,
  file: null as { name: string; format: string; issues: Issue[] } | null,
  undo: [] as { song: Song; cur: Cursor; label: string }[],
  redo: [] as { song: Song; cur: Cursor; label: string }[],
  clip: [] as Beat[],
  clipFrom: null as Track | null,
  clipAll: null as Slice | null, // tutte le tracce in parallelo; esclude `clip`
  /** Contenuto copiato, tipizzato. Le altre tre cose qui sopra restano finché l'incolla non lo usa (Task 14). */
  clipboard: null as Payload | null,
  hint: "", // avviso nella riga di stato, fino alla prossima azione
  play: null as { bar: number; tick: number } | null,
};

let listener: (docChanged: boolean) => void = () => {}, sound: (() => void) | null = null;
export const onChange = (f: typeof listener) => (listener = f);
const ring = () => { const f = sound; sound = null; f?.(); };
/** Prima il suono, poi lo schermo. */
const notify = (doc: boolean) => { ring(); listener(doc); };
/** Esegue una modifica facendo sentire la nota appena è scritta, senza aspettare che venga disegnata. */
export function sounding(hear: () => void, change: () => void) { sound = hear; change(); ring(); }
/** Fotografia del brano disegnata a schermo: si aggiorna a ogni modifica. */
export let snap: Song = snapshot(st.song, null);
const sync = () => (snap = snapshot(st.song, snap));
export const refresh = (doc = false) => { if (doc) sync(); notify(doc); };

export const track = (): Track => st.song.tracks[st.cur.track];
export const voice = (bar = st.cur.bar): Beat[] => track().bars[bar][st.cur.voice] ?? [];
export const beat = (): Beat | undefined => voice()[st.cur.beat];
export const note = (): Note | undefined => beat()?.notes.find(n => n.s === st.cur.s);
const full = (bar: number) => voiceTicks(voice(bar)) >= barTicks(st.song.bars[bar]);

/** Domanda all'utente, collegata dall'interfaccia: titolo, testo, pulsante, cosa fare se accetta. */
export let ask = (_t: string, _x: string, _ok: string, _yes: () => void) => {};
export const onAsk = (f: typeof ask) => (ask = f);

export function edit(label: string, fn: () => void) {
  const before = sync(), cur = { ...st.cur };
  fn();
  tidyLinks(st.song);
  const after = sync();
  if (after === before) return refresh();
  const locked = lockedChange(before, after);
  if (locked) {
    // una ripetizione non si cambia da sola: si torna indietro e si propone di sganciarla
    st.song = restore(before, st.song); st.cur = cur; sync(); clamp(); refresh(true);
    const at = () => blocks(st.song).filter(b => b.link === locked.link)[locked.nth], b = at(), name = nextName(st.song, locked.name);
    const orig = blocks(st.song).find(x => x.link === locked.link)!;
    ask("Questa è una ripetizione", `Le battute ${b.from + 1}–${b.to + 1} ripetono «${locked.name}» delle battute ${orig.from + 1}–${orig.to + 1}: si modificano lì, e la modifica vale per tutte le ripetizioni. Per cambiare solo questa, sganciala: diventa «${name}», una versione a sé.`, `Sgancia come «${name}» e modifica`, () => edit(label, () => { unhook(at().from, name); fn(); }));
    return;
  }
  const also = propagate(st.song, before, after, st.anchor ? [st.cur, st.anchor] : [st.cur]);
  if (also) st.hint ||= `Modificata anche in ${also.count === 1 ? "un'altra occorrenza" : `altre ${also.count} occorrenze`} di «${also.name}»`;
  tidyLinks(st.song); sync();
  st.undo.push({ song: before, cur, label });
  st.rev++;
  if (st.undo.length > 1000) st.undo.shift();
  st.redo = [];
  st.dirty = true;
  clamp();
  notify(true);
}
function swap(from: typeof st.undo, to: typeof st.undo) {
  const e = from.pop();
  if (!e) return;
  to.push({ song: sync(), cur: { ...st.cur }, label: e.label });
  st.song = restore(e.song, st.song);
  st.cur = { ...e.cur }; st.anchor = null; st.dirty = true; st.rev++;
  clamp();
  refresh(true);
}
/** Esegue un comando preparato come una sola modifica annullabile. Una revisione vecchia o un rifiuto non cambiano nulla. */
export function runPrepared(p: Prepared): OpResult {
  const stale = execute({ ...p, run: () => ({ ok: true, diagnostics: [] }) }, { rev: st.rev, song: st.song });
  if (!stale.ok) return stale;
  let res: OpResult = { ok: true, diagnostics: [] };
  edit(p.label, () => { res = p.run(st.song); });
  if (res.ok && res.caret) { Object.assign(st.cur, res.caret); clamp(); refresh(); }
  return res;
}
export const undo = () => swap(st.undo, st.redo);
export const redo = () => swap(st.redo, st.undo);

export function clamp() {
  const c = st.cur;
  c.track = Math.max(0, Math.min(c.track, st.song.tracks.length - 1));
  c.bar = Math.max(0, Math.min(c.bar, st.song.bars.length - 1));
  c.s = Math.max(0, Math.min(c.s, track().strings.length - 1));
  c.beat = Math.max(0, Math.min(c.beat, voice().length - (full(c.bar) ? 1 : 0)));
}
function ensureVoice() {
  const b = track().bars[st.cur.bar];
  while (b.length <= st.cur.voice) b.push([]);
  return b[st.cur.voice];
}
/** Beat sotto il cursore, creato se il cursore è su una posizione libera. */
export function ensureBeat(): Beat {
  const v = ensureVoice();
  if (!v[st.cur.beat]) {
    const n: Beat = { d: st.dur, notes: [] };
    if (st.dots) n.dots = st.dots;
    if (st.tup) n.tup = st.tup;
    v.push(n);
    st.cur.beat = v.length - 1;
  }
  return v[st.cur.beat];
}
export function selection(): { bar: number; beat: number; b: Beat }[] {
  if (!st.anchor) { const b = beat(); return b ? [{ bar: st.cur.bar, beat: st.cur.beat, b }] : []; }
  const p = [st.anchor, { bar: st.cur.bar, beat: st.cur.beat }].sort((a, c) => a.bar - c.bar || a.beat - c.beat);
  const out: { bar: number; beat: number; b: Beat }[] = [];
  for (let m = p[0].bar; m <= p[1].bar; m++)
    voice(m).forEach((b, i) => { if ((m > p[0].bar || i >= p[0].beat) && (m < p[1].bar || i <= p[1].beat)) out.push({ bar: m, beat: i, b }); });
  return out;
}
/** Selezione tipizzata del cursore. Livello "measure" solo se scelto con il comando strutturale, mai dedotto dalla completezza. */
export function typedSelection(scope: TrackScope = { kind: "current" }): Selection {
  const [a, z] = [st.anchor ?? st.cur, st.cur].sort((x, y) => x.bar - y.bar || x.beat - y.beat);
  const at = (bar: number, beat: number, end: boolean) => {
    const v = voice(bar), upto = end ? beat + 1 : beat;
    return { bar, tick: voiceTicks(v.slice(0, Math.max(0, Math.min(upto, v.length)))) };
  };
  // il livello strutturale vale finché la selezione è ancora quella impostata dal comando
  const sx = st.structural;
  if (sx && st.anchor && a.bar === sx.from && a.beat === 0 && z.bar === sx.to) return selectStructuralMeasure(sx.from, sx.to, scope);
  const from = at(a.bar, a.beat, false), to = at(z.bar, z.beat, true);
  if (st.anchor && (a.bar !== z.bar || a.beat !== z.beat)) return { level: "range", from, to, scope };
  return { level: note() ? "note" : "beat", from, to, scope };
}
/** Seleziona le battute strutturali `from`..`to`: sono quelle che un comando strutturale poi inserisce, duplica o elimina. */
export function selectStructural(from?: number, to?: number) {
  const [a, z] = ends();
  from ??= a.bar; to ??= z.bar;
  st.anchor = { bar: from, beat: 0 };
  Object.assign(st.cur, { bar: to, beat: Math.max(0, voice(to).length - 1) });
  st.structural = { from, to };
  st.hint = from === to ? `Battuta ${from + 1} selezionata come battuta strutturale` : `Battute ${from + 1}–${to + 1} selezionate come battute strutturali`;
  clamp(); follow(); refresh();
}
/**
 * Allarga la selezione di un passo: dal cursore alla battuta della voce, poi alla sezione, poi a tutta la traccia.
 * Il livello "battuta strutturale" non si raggiunge da qui.
 */
export function expandSelection() {
  const [a, z] = ends(), [s0, s1] = sectionAt(a.bar), last = st.song.bars.length - 1;
  const whole = a.bar === z.bar && a.beat === 0 && z.beat >= Math.max(0, voice(z.bar).length - 1) && !!st.anchor;
  if (!st.anchor || !whole && a.bar === z.bar) selectBar();
  else if (a.bar !== s0 || z.bar !== s1) selectBars(s0, s1);
  else if (a.bar !== 0 || z.bar !== last) selectBars(0, last);
  st.structural = null;
}
export function reduceSelection() {
  const [a, z] = ends(), [s0, s1] = sectionAt(a.bar);
  if (a.bar === 0 && z.bar === st.song.bars.length - 1 && (s0 !== 0 || s1 !== z.bar)) selectBars(s0, s1);
  else if (a.bar !== z.bar) selectBars(a.bar, a.bar);
  else { st.anchor = null; st.structural = null; refresh(); }
}
const selectBar = () => { if (!voice().length) return; st.anchor = { bar: st.cur.bar, beat: 0 }; st.cur.beat = voice().length - 1; refresh(); };
/** Allarga la selezione corrente ai gruppi irregolari che taglia e lo dice nella riga di stato. Rende vero se ha cambiato qualcosa. */
export function extendToGroups(): boolean {
  const r = expandAtomic(st.song, st.cur.track, typedSelection(), st.cur.voice);
  if (!r.expanded) return false;
  const index = (bar: number, tick: number, end: boolean) => {
    let t = 0, last = 0;
    voice(bar).forEach((b, i) => { if (end ? t < tick - 1 : t <= tick + 1) last = i; t += beatTicks(b); });
    return last;
  };
  st.anchor = { bar: r.sel.from.bar, beat: index(r.sel.from.bar, r.sel.from.tick, false) };
  Object.assign(st.cur, { bar: r.sel.to.bar, beat: index(r.sel.to.bar, r.sel.to.tick, true) });
  st.hint = "Selezione estesa al gruppo";
  refresh();
  return true;
}
/** Con selezione: tutte le note. Senza: la nota sotto il cursore, altrimenti tutto l'accordo. */
export function targetNotes(): Note[] {
  if (st.anchor) return selection().flatMap(x => x.b.notes);
  const n = note();
  return n ? [n] : beat()?.notes ?? [];
}
export function toggleNotes<K extends keyof Note>(label: string, key: K, value: Note[K]) {
  const all = targetNotes().every(n => n[key] === value);
  edit(label, () => targetNotes().forEach(n => { if (all) delete n[key]; else n[key] = value; }));
}
export function toggleBeats<K extends keyof Beat>(label: string, key: K, value: Beat[K]) {
  const same = (b: Beat) => JSON.stringify(b[key]) === JSON.stringify(value);
  const all = selection().length > 0 && selection().every(x => same(x.b));
  edit(label, () => {
    if (!st.anchor) ensureBeat();
    selection().forEach(x => { if (all) delete x.b[key]; else x.b[key] = value; });
  });
}

/** Corda e tasto per un'altezza: corda libera con la posizione più vicina alla mano. */
export function place(midi: number, t = track(), used: number[] = beat()?.notes.map(n => n.s) ?? [], near = note()?.f ?? beat()?.notes[0]?.f ?? 3): { s: number; f: number } | null {
  return placeMidi(midi, t, used, near);
}
export const noteName = (t: Track, midi: number) => (t.kind === "drums" ? drumName(midi) : `${pitchName(midi)}${Math.floor(midi / 12) - 1}`);
/** Aggiunge al movimento attivo una nota scelta per altezza, o la toglie se c'è già. */
export function togglePitch(midi: number) {
  st.anchor = null;
  const t = track(), old = beat()?.notes.find(n => midiOf(t, n) === midi);
  if (old) return edit("Elimina nota", () => { const b = beat()!; b.notes = b.notes.filter(n => n !== old); });
  const p = place(midi);
  if (!p) { st.hint = `${noteName(t, midi)} non è suonabile qui: nessuna corda libera la raggiunge`; return refresh(); }
  st.cur.s = p.s;
  edit("Inserisci nota", () => { const b = ensureBeat(); delete b.rest; b.notes.push(p); b.notes.sort((a, c) => c.s - a.s); });
}
/** Piano roll: inserisce a un istante della battuta, riempiendo di pause fino a lì. */
export function insertAt(bar: number, tick: number, midi: number) {
  st.anchor = null; st.cur.bar = bar;
  const v = voice(bar);
  let k = 0, i = 0;
  while (i < v.length && k + beatTicks(v[i]) <= tick) k += beatTicks(v[i++]);
  st.cur.beat = i;
  if (i < v.length) return togglePitch(midi);
  const unit = beatTicks({ d: st.dur, dots: st.dots, tup: st.tup, notes: [] }), p = place(midi, track(), [], 3);
  if (!p) { st.hint = `${noteName(track(), midi)} è fuori dall'estensione dello strumento`; return refresh(); }
  edit("Inserisci nota", () => {
    while (k + unit <= tick) { st.cur.beat = voiceAt(bar).length; ensureBeat(); k += unit; }
    st.cur.beat = voiceAt(bar).length;
    ensureBeat().notes = [p];
    st.cur.s = p.s;
  });
}
/** Piano roll: porta la nota sotto il cursore a un'altra altezza. */
export function repitch(midi: number) {
  const t = track(), b = beat(), n = note();
  if (!b || !n || midiOf(t, n) === midi) return;
  const others = b.notes.filter(x => x !== n), same = midi - t.strings[n.s] - t.capo;
  const p = !fretted(t) || (same >= 0 && same <= 24) ? { s: n.s, f: same } : place(midi, t, others.map(x => x.s), n.f);
  if (!p || others.some(x => midiOf(t, x) === midi)) { st.hint = `${noteName(t, midi)} non è disponibile in questo accordo`; return refresh(); }
  st.cur.s = p.s;
  edit("Cambia altezza", () => { Object.assign(n, p); delete n.tie; b.notes.sort((a, c) => c.s - a.s); });
}

let lastDigit = { at: 0, key: "", v: 0 };
export function typeFret(d: number) {
  if (track().kind === "keys") { st.hint = "Su una traccia di pianoforte scrivi le note dalla tastiera o dal piano roll"; return refresh(); }
  const now = Date.now(), key = JSON.stringify(st.cur), max = track().kind === "drums" ? 99 : 29;
  const two = lastDigit.v * 10 + d, join = now - lastDigit.at < 800 && lastDigit.key === key && two <= max;
  setFret(join ? two : d);
  lastDigit = { at: join ? 0 : now, key: JSON.stringify(st.cur), v: d };
}
export function setFret(f: number, s = st.cur.s) {
  st.anchor = null;
  st.cur.s = s;
  edit("Inserisci nota", () => {
    const b = ensureBeat(), n = b.notes.find(x => x.s === s);
    delete b.rest;
    if (n) { n.f = f; delete n.tie; } else b.notes.push({ s, f });
    b.notes.sort((a, c) => c.s - a.s);
  });
  if (prefs.entryStep === "next") advanceAfterEntry();
}
/** Porta il cursore al movimento seguente della stessa voce, sulla stessa corda. Non crea mai battute né movimenti. */
export function advanceAfterEntry() {
  if (st.cur.beat + 1 < voice().length) { st.cur.beat++; follow(); refresh(); }
}
export function setDuration(d: Duration) {
  st.dur = d;
  edit("Durata", () => selection().forEach(x => (x.b.d = d)));
}
export function setDots(n: number) {
  st.dots = (beat()?.dots ?? st.dots) === n ? 0 : n;
  edit("Punto", () => selection().forEach(x => { if (st.dots) x.b.dots = st.dots; else delete x.b.dots; }));
}
export function setTuplet(t?: [number, number]) {
  const now = beat() ? beat()!.tup : st.tup;
  st.tup = t && String(now) === String(t) ? undefined : t;
  edit("Gruppo irregolare", () => selection().forEach(x => { if (st.tup) x.b.tup = st.tup; else delete x.b.tup; }));
}
export function makeRest() { edit("Pausa", () => { if (!st.anchor) ensureBeat(); selection().forEach(x => { x.b.notes = []; x.b.rest = true; }); }); }
export function tie() {
  const all = targetNotes().length && targetNotes().every(n => n.tie);
  edit("Legatura di valore", () => {
    if (beat()?.notes.length) return targetNotes().forEach(n => { if (all) delete n.tie; else n.tie = true; });
    let m = st.cur.bar, i = st.cur.beat - 1;
    while (i < 0 && m > 0) { m--; i = voice(m).length - 1; }
    const prev = voice(m)[i];
    if (prev?.notes.length) { const b = ensureBeat(); delete b.rest; b.notes = prev.notes.map(n => ({ s: n.s, f: n.f, tie: true })); }
  });
}
/**
 * Tasto Elimina. Con una selezione svuota il suo tempo senza accorciare la voce. Senza, toglie la nota sulla corda del cursore
 * e non fa altro: su un movimento vuoto o su una corda senza nota non cambia nulla. Eliminare i movimenti è `deleteBeats`.
 */
export function removeNote() {
  if (st.anchor) return clearSelection();
  if (!note()) return;
  const at = { bar: st.cur.bar, voice: st.cur.voice, beat: st.cur.beat };
  edit("Elimina nota", () => { deleteNote(st.song, st.cur.track, at, st.cur.s); });
}
/** Svuota la selezione, estesa prima ai gruppi irregolari che taglia. La durata non cambia e la voce non si accorcia. */
export function clearSelection() {
  extendToGroups();
  const sel = typedSelection(), anchor = st.anchor;
  edit("Cancella selezione", () => {
    clearRange(st.song, resolveScope(st.song, sel.scope, st.cur.track), sel.from, sel.to, st.cur.voice);
    if (anchor) { const [a] = ends(); st.cur.bar = a.bar; st.cur.beat = a.beat; }
    st.anchor = null;
  });
}
/** Svuota il movimento sotto il cursore: resta il suo tempo. */
export function clearBeat() {
  if (!beat()) return;
  const at = { bar: st.cur.bar, voice: st.cur.voice, beat: st.cur.beat };
  edit("Svuota movimento", () => { opClearBeat(st.song, st.cur.track, at); });
}
/** Svuota il contenuto delle battute selezionate, nelle tracce dell'ambito. Non toglie battute. */
export function clearMeasure() {
  const [a, z] = ends(), tracks = resolveScope(st.song, { kind: "current" }, st.cur.track);
  edit(z.bar > a.bar ? "Svuota battute" : "Svuota battuta", () => { for (let m = a.bar; m <= z.bar; m++) clearMeasureContent(st.song, tracks, m); st.anchor = null; st.cur.beat = 0; });
}
function removeSelected() {
  const sel = new Set(selection().map(x => x.b)), bars = new Set(selection().map(x => x.bar));
  const first = selection()[0];
  bars.forEach(m => { const v = voice(m); v.splice(0, v.length, ...v.filter(b => !sel.has(b))); });
  if (first) { st.cur.bar = first.bar; st.cur.beat = first.beat; }
  st.anchor = null;
}
export const deleteBeats = () => edit("Elimina movimento", removeSelected);
export const insertBeat = () => edit("Inserisci movimento", () => { ensureVoice().splice(st.cur.beat, 0, { d: st.dur, notes: [] }); });
export function copy() { st.clipboard = copyPayload(st.song, typedSelection(), [st.cur.track], st.cur.voice); st.clipAll = null; st.clip = JSON.parse(JSON.stringify(selection().map(x => x.b))) as Beat[]; st.clipFrom = JSON.parse(JSON.stringify({ ...track(), bars: [] })) as Track; refresh(); }
export function cut() { copy(); deleteBeats(); }
/** Estremi della selezione; senza selezione, il movimento sotto il cursore. */
const ends = () => [st.anchor ?? st.cur, st.cur].sort((a, c) => a.bar - c.bar || a.beat - c.beat);
const tickOf = (bar: number, beat: number) => voiceTicks(voice(bar).slice(0, beat));
/** Copia tutte le tracce e tutte le voci nel tempo coperto dalla selezione. */
export function copyAll() {
  const [a, z] = ends(), whole = typedSelection().level === "measure", from = tickOf(a.bar, a.beat), to = tickOf(z.bar, z.beat + 1);
  if (!whole && a.bar === z.bar && to <= from) { st.hint = "Seleziona prima qualcosa da copiare"; return refresh(); }
  const typed = typedSelection({ kind: "all" });
  st.clipboard = copyPayload(st.song, typed, resolveScope(st.song, typed.scope, st.cur.track));
  // una selezione completa non diventa mai un blocco da sola: solo la battuta strutturale scelta lo è
  st.clipAll = takeSlice(st.song, a.bar, z.bar, typed.level === "measure", from, to);
  st.clip = [];
  const n = z.bar - a.bar + 1, m = st.song.tracks.length;
  st.hint = `Copiat${n > 1 ? "e" : "a"} ${whole ? (n > 1 ? `${n} battute` : "1 battuta") : "la selezione"} di ${m > 1 ? `tutte le ${m} tracce` : "una traccia"}`;
  refresh();
}
/** Porta i movimenti su un'altra traccia; nullo se non ha senso. L'altezza vince sulla posizione scritta. */
function adapt(beats: Beat[], from: Track, to: Track): Beat[] | null {
  if ((from.kind === "drums") !== (to.kind === "drums")) return null;
  return realizeBeats(beats, from, to);
}
function pasteAll(s: Slice) {
  edit("Incolla tutte le tracce", () => {
    const [a] = ends(), end = putSlice(st.song, s, a.bar, tickOf(a.bar, a.beat), adapt, () => addBar(st.song.bars.length));
    st.anchor = null;
    let i = voice(end.bar).length - 1;
    while (i > 0 && tickOf(end.bar, i) >= end.tick - 2) i--;
    st.cur.bar = end.bar; st.cur.beat = Math.max(0, i);
  });
}
/** Incolla senza selezione: inserisce subito dopo il cursore, nella sola battuta, senza spostare altre tracce né creare battute. */
function insertPaste(p: Payload) {
  const tracks = resolveScope(st.song, { kind: p.kind !== "section-ref" && p.parts.length > 1 ? "all" : "current" }, st.cur.track);
  const at = { bar: st.cur.bar, voice: st.cur.voice, beat: st.cur.beat }, ref = st.cur.track;
  const res = runPrepared({
    rev: st.rev, label: "Incolla", fingerprint: JSON.stringify([p, at, tracks]),
    impact: { tracks, occurrences: 1, globalEvents: false, syncAnchors: false, implicitDetach: false, discards: false, lossy: false },
    run: song => insertPayload(song, p, at, tracks, ref),
  });
  const said = [...new Set(res.diagnostics.map(d => d.message))].join(". ");
  if (said) st.hint = said;
  refresh();
}
export function paste() {
  const p = st.clipboard;
  if (!st.anchor && p && (p.kind === "fragment" || p.kind === "track-measure")) return insertPaste(p);
  if (st.clipAll) return pasteAll(st.clipAll);
  if (!st.clip.length) return;
  const from = st.clipFrom!, to = track();
  if ((from.kind === "drums") !== (to.kind === "drums")) { st.hint = "Batteria e strumenti intonati non si possono incollare l'una sull'altro"; return refresh(); }
  edit("Incolla", () => {
    if (st.anchor) removeSelected();
    let { bar, beat: i } = st.cur;
    for (const src of adapt(JSON.parse(JSON.stringify(st.clip)) as Beat[], from, to)!) {
      const size = beatTicks(src);
      // le battute piene si sovrascrivono, mai allungate
      for (;;) {
        const v = voiceAt(bar), cap = barTicks(st.song.bars[bar]), at = voiceTicks(v.slice(0, i));
        if (at + size > cap && at > 0) { if (bar + 1 >= st.song.bars.length) addBar(st.song.bars.length); bar++; i = 0; continue; }
        let freed = cap - voiceTicks(v);
        while (freed < size && i < v.length) freed += beatTicks(v.splice(i, 1)[0]);
        v.splice(i++, 0, src);
        break;
      }
    }
    st.cur.bar = bar; st.cur.beat = i - 1;
  });
}
function voiceAt(bar: number) { const b = track().bars[bar]; while (b.length <= st.cur.voice) b.push([]); return b[st.cur.voice]; }

export function addBar(at: number) {
  const src = st.song.bars[Math.min(at, st.song.bars.length) - 1] ?? st.song.bars[0];
  st.song.bars.splice(at, 0, { ts: [...src.ts] as [number, number], key: src.key });
  st.song.tracks.forEach(t => t.bars.splice(at, 0, [[]]));
}
export const insertBar = (after = false) => edit("Inserisci battuta", () => {
  const [a, z] = ends();
  st.cur.bar = after ? z.bar + 1 : a.bar; st.cur.beat = 0; st.anchor = null;
  addBar(st.cur.bar);
});
export const appendBar = () => edit("Aggiungi battuta", () => addBar(st.song.bars.length));
export function deleteBar() {
  const [a, z] = ends(), n = Math.min(z.bar - a.bar + 1, st.song.bars.length - 1);
  if (n < 1) return;
  edit(n > 1 ? "Elimina battute" : "Elimina battuta", () => {
    const gone = st.song.bars.splice(a.bar, n);
    if (a.bar === 0 && !st.song.bars[0].tempo) st.song.bars[0].tempo = gone.reduce((t, b) => b.tempo ?? t, gone[0].tempo);
    st.song.tracks.forEach(t => t.bars.splice(a.bar, n));
    st.cur.bar = a.bar;
    st.anchor = null; st.cur.beat = 0;
  });
}

/** Prima e ultima battuta della sezione che contiene `bar`. */
export function sectionAt(bar = st.cur.bar): [number, number] {
  const b = st.song.bars;
  let a = bar, z = bar;
  while (a > 0 && !b[a].section) a--;
  while (z + 1 < b.length && !b[z + 1].section) z++;
  return [a, z];
}
/** Seleziona da una battuta all'altra. Il cursore resta all'inizio: la vista non si sposta e la riproduzione parte da lì. */
export function selectBars(a: number, z: number) {
  Object.assign(st.cur, { bar: a, beat: 0 });
  st.anchor = voice(a).length || z > a ? { bar: z, beat: Math.max(0, voice(z).length - 1) } : null;
  clamp(); follow(); refresh();
}
/** Indice, nell'elenco delle sezioni, di quella che contiene `bar`. */
export const sectionIndex = (bar = st.cur.bar) => sections(snap).findIndex(x => bar >= x.from && bar <= x.to);
/** Rimonta il brano; `focus` è la posizione da selezionare alla fine. */
export function arrange(label: string, pieces: Piece[], focus: number) {
  if (!pieces.length) return;
  edit(label, () => {
    assemble(st.song, pieces);
    const b = blocks(st.song)[Math.min(focus, pieces.length - 1)];
    Object.assign(st.cur, { bar: b.from, beat: 0 }); st.anchor = null;
  });
}
export function moveSection(i: number, to: number) {
  const list: Piece[] = [...sections(snap)], [x] = list.splice(i, 1), at = to > i ? to - 1 : to;
  if (at !== i) { list.splice(at, 0, x); arrange("Sposta sezione", list, at); }
}
/** Aggiunge un'occorrenza collegata della sezione `i`, o una variazione indipendente, nella posizione `to`. */
export function addSection(i = sectionIndex(), to = i + 1, variation = false) {
  const list: Piece[] = [...sections(snap)];
  list.splice(to, 0, { ...list[i], variation });
  arrange(variation ? "Duplica come variazione" : "Duplica sezione", list, to);
}
export function removeSection(i = sectionIndex()) { const list = sections(snap).filter((_, k) => k !== i); arrange("Elimina sezione", list, Math.max(0, Math.min(i, list.length - 1))); }
function unhook(from: number, name = nextName(st.song, st.song.bars[from].section)) { const b = st.song.bars[from]; delete b.link; b.section = name; }
/** Sgancia un'occorrenza dalle altre: diventa una nuova versione, con un nome suo. */
export function detachSection(i = sectionIndex()) { const b = sections(snap)[i]; edit("Sgancia sezione", () => unhook(b.from)); }
/** Ripetizione in cui si trova il cursore, se c'è: si legge ma si modifica dall'originale. */
export const lockedHere = (bar = st.cur.bar) => isRepeat(snap, bar);
export const linkSections = () => edit("Collega sezioni uguali", () => linkTwins(st.song, snap));
/** Ritornello sulle battute selezionate, o sulla battuta del cursore. */
export function repeatSelection(times: number) {
  const a = Math.min(st.cur.bar, st.anchor?.bar ?? st.cur.bar), z = Math.max(st.cur.bar, st.anchor?.bar ?? st.cur.bar);
  edit("Ritornello", () => setRepeat(st.song.bars, a, z, times));
}
/** Trasforma le battute selezionate in una sezione. Una selezione che è già una sezione intera la rinomina. */
export function makeSection(name: string) {
  name = name.trim();
  if (!name) return;
  const a = Math.min(st.cur.bar, st.anchor?.bar ?? st.cur.bar), z = Math.max(st.cur.bar, st.anchor?.bar ?? st.cur.bar);
  const i = sections(snap).findIndex(x => x.from === a && x.to === z && x.name);
  if (i >= 0) return renameSection(name, i);
  edit("Trasforma in sezione", () => carve(st.song, a, z, name));
}
export function renameSection(name: string, i = sectionIndex()) {
  const b = sections(snap)[i];
  // il nome è della sezione: cambia in tutte le occorrenze
  if (name.trim()) edit("Rinomina sezione", () => { for (const x of sections(snap)) if (x.from === b.from || (b.link && x.link === b.link)) st.song.bars[x.from].section = name.trim(); });
}
export const duplicateTrack = () => edit("Duplica traccia", () => {
  const t = JSON.parse(JSON.stringify(track())) as Track;
  t.name += " (copia)"; t.solo = false;
  st.song.tracks.splice(++st.cur.track, 0, t);
});

export function moveBeat(dir: 1 | -1, extend = false) {
  if (extend) st.anchor ??= { bar: st.cur.bar, beat: st.cur.beat };
  else st.anchor = null;
  const c = st.cur, n = voice().length;
  if (dir > 0) {
    if (c.beat < n - 1 || (c.beat < n && !full(c.bar) && !extend)) c.beat++;
    else if (c.bar < st.song.bars.length - 1) { c.bar++; c.beat = 0; }
    else if (n && !extend) return edit("Aggiungi battuta", () => { addBar(st.song.bars.length); c.bar++; c.beat = 0; });
  } else if (c.beat > 0) c.beat--;
  else if (c.bar > 0) { c.bar--; c.beat = Math.max(0, voice().length - 1); }
  follow();
  refresh();
}
export function moveBar(dir: number) { st.anchor = null; st.cur.bar += dir; st.cur.beat = 0; clamp(); follow(); refresh(); }
export function moveString(d: number) {
  const ns = track().kind === "keys" ? [...(beat()?.notes ?? [])].sort((a, c) => c.f - a.f) : [];
  if (ns.length) st.cur.s = ns[Math.max(0, Math.min(ns.length - 1, ns.findIndex(n => n.s === st.cur.s) + d))].s; else st.cur.s += d;
  clamp(); refresh(); }
export function moveTrack(d: number) { st.cur.track += d; st.anchor = null; st.cur.beat = 0; clamp(); refresh(true); }
export function setVoice(v: number) { st.cur.voice = v; st.anchor = null; clamp(); refresh(true); }
/** La durata attiva segue il movimento su cui ci si sposta. */
export function follow() { const b = beat(); if (b) { st.dur = b.d; st.dots = b.dots ?? 0; st.tup = b.tup; } }

export function shiftPitch(d: number) {
  edit("Trasponi", () => targetNotes().forEach(n => (n.f = Math.max(0, Math.min(track().kind === "keys" ? 108 : track().kind === "drums" ? 99 : 29, n.f + d)))));
}
/** Sposta la nota su una corda vicina conservando l'altezza. */
export function shiftString(d: number) {
  if (!fretted(track())) return;
  const n = note(), b = beat(), t = track();
  if (!n || !b) return;
  const s = n.s + d, f = t.strings[n.s] + n.f - (t.strings[s] ?? 0);
  if (s < 0 || s >= t.strings.length || f < 0 || f > 29 || b.notes.some(x => x.s === s)) return;
  edit("Cambia corda", () => { n.s = s; n.f = f; st.cur.s = s; b.notes.sort((a, c) => c.s - a.s); });
}
