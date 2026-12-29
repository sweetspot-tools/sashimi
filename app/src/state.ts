import { OpResult, Prepared, execute } from "./engine";
import { clearBeat as opClearBeat, clearMeasureContent, clearRange, crossesSection, deleteNote, dropOrphanTies, duplicateBlock, expandConstruct, insertBlock, insertPayload, replaceWithPayload } from "./ops";
import { Selection, TrackScope, expandAtomic, resolveScope, selectStructuralMeasure } from "./selection";
import { Payload, copyPayload } from "./clipboard";
import { Piece, apartResize, assemble, blocks, carve, frozenViolation, isFrozen, setFrozen, linkTwins, nextName, propagate, sections, tidyLinks } from "./sections";
import { restore, same as sameValue, snapshot } from "./snapshot";
import type { SourceProfile } from "./score";
import { isDirty } from "./save";
import type { Experiments, RevisionRecord } from "./experiments/types";
import { workingView } from "./experiments/view";
import { route } from "./experiments/route";
import { summary } from "./experiments/scope";
import { revalidate } from "./opaque";
import type { Category } from "./loss";
import { realize } from "./fretting";
import { Beat, Duration, Note, Song, Track, barTicks, ensureIds, eachIdentified, unidentified, beatTicks, demoSong, drumName, fretted, midiOf, pitchName, setRepeat, voiceTicks } from "./model";
import { type Prefs, normalizePrefs } from "./workspace";
import { type ViewMode, isReadOnly } from "./performance";
import { t } from "./i18n";
import { ConfirmOptions, applyConfirm, confirmChord as writeChord, previewConfirm } from "./harmony/confirm";
import type { Chord } from "./harmony/chords";
import { migrateDockedGuide } from "./harmony/geometry";
import { alternatives, toggleFret } from "./harmony/insert";
import type { TonalProposal } from "./harmony/segment";

/** Ciò che il file aperto contiene e Sashimi non riproduce esattamente. */
/** Quanto l'adattatore è sicuro di ciò che ha fatto di una parte del file: esatto, interpretato, approssimato, sconosciuto, danneggiato, dedotto. */
export type Certainty = "exact" | "interpreted" | "approximated" | "unknown" | "damaged" | "inferred";
export interface Issue { level: "approx" | "missing" | Category; what: string; count: number; at: [number, number][]; certainty?: Certainty }
/** Da dove viene un documento esterno: chi l'ha letto, da quali byte e su quali prove. Un file nativo non ne ha. */
export interface Provenance { adapterId: string; adapterVersion: string; family: string; version: string; fingerprint: string; evidence: string[]; schema: number }
export interface Cursor { track: number; bar: number; voice: number; beat: number; s: number }
function storedPrefs(): unknown {
  try { return JSON.parse(localStorage.getItem("sashimi.prefs") ?? "{}"); } catch { return {}; /* preferenze illeggibili: valori iniziali */ }
}
/** Un solo oggetto, letto e scritto da chi serve; ciò che si legge dal disco passa prima da `normalizePrefs`. */
export const prefs: Prefs = normalizePrefs(storedPrefs());
/** Chi aveva il manico o la tastiera agganciati in basso li ritrova fluttuanti e aperti. */
migrateDockedGuide(prefs);
export const savePrefs = () => localStorage.setItem("sashimi.prefs", JSON.stringify(prefs));

/** Le battute di conteggio iniziale di ogni brano, per titolo: stanno su questa macchina, mai nel documento. */
export const MAX_PRECOUNT = 8;
const precounts: Record<string, number> = (() => {
  try {
    const raw = JSON.parse(localStorage.getItem("sashimi.precount") ?? "{}") as Record<string, unknown>, out: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw)) if (typeof v === "number" && Number.isInteger(v) && v > 0 && v <= MAX_PRECOUNT) out[k] = v;
    return out;
  } catch { return {}; /* illeggibile: nessun conteggio */ }
})();
/** Quanta umanizzazione si sente in riproduzione, da 0 a 100: sta su questa macchina, mai nel documento. */
let humanizePct = (() => {
  try { const v = Number(JSON.parse(localStorage.getItem("sashimi.humanize") ?? "0")); return Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : 0; } catch { return 0; /* illeggibile: nessuna */ }
})();
export const humanizeAmount = () => humanizePct;
export function setHumanize(pct: number) {
  humanizePct = Math.max(0, Math.min(100, Math.round(Number.isFinite(pct) ? pct : 0)));
  try { localStorage.setItem("sashimi.humanize", JSON.stringify(humanizePct)); } catch { /* nessuna memoria locale: vale per questa sessione */ }
}
export const precountOf = (title: string) => (Object.hasOwn(precounts, title) ? precounts[title] : 0);
export function setPrecount(title: string, bars: number) {
  const n = Math.max(0, Math.min(MAX_PRECOUNT, Math.round(Number.isFinite(bars) ? bars : 0)));
  if (n) precounts[title] = n; else delete precounts[title];
  try { localStorage.setItem("sashimi.precount", JSON.stringify(precounts)); } catch { /* nessuna memoria locale: vale per questa sessione */ }
}

/** Le battute strutturali scelte e la selezione esatta che le mostra: se la selezione cambia, il livello strutturale decade. */
export interface Structural { from: number; to: number; anchor: { bar: number; beat: number }; at: { bar: number; beat: number } }
/** Un passo annullabile: il brano di prima, dov'era il cursore e quale selezione c'era. */
/** `original` e `exp` sono il documento com'era: con esperimenti attivi `song` è la vista di lavoro, l'Originale è `original`. */
export interface Entry { song: Song; cur: Cursor; anchor: { bar: number; beat: number } | null; structural: Structural | null; label: string; original: Song; exp: Experiments; history: RevisionRecord[] }
export const st = {
  song: demoSong(),
  cur: { track: 0, bar: 0, voice: 0, beat: 0, s: 5 } as Cursor,
  anchor: null as { bar: number; beat: number } | null,
  /** Battute strutturali scelte con il comando apposito: l'intervallo `anchor`..`cur` le mostra, questo ne dice il livello. */
  structural: null as Structural | null,
  /** Dove ha lasciato il cursore l'ultima incollatura: una seconda incollatura prosegue subito dopo la prima. */
  gap: null as { bar: number; voice: number; track: number; beat: number; last: number; rev: number } | null,
  /** La prossima modifica vale solo per l'occorrenza sotto il cursore: tutta, o solo la traccia corrente. */
  only: null as "full" | "tracks" | null,
  dur: 8 as Duration, dots: 0, tup: undefined as [number, number] | undefined,
  /** Fotografia del brano com'era all'ultimo salvataggio (o all'apertura): il confronto per "modifiche non salvate". */
  saved: null as Song | null,
  get dirty(): boolean { return isDirty(ex.original, this.saved) || expChanged(); },
  /** Revisione del documento: cresce a ogni modifica, annullamento e ripristino. */
  rev: 0,
  file: null as { name: string; format: string; issues: Issue[]; source: SourceProfile | null; provenance?: Provenance } | null,
  undo: [] as Entry[],
  redo: [] as Entry[],
  /** Contenuto copiato, tipizzato: lo decide la selezione al momento della copia. */
  clipboard: null as Payload | null,
  hint: "", // avviso nella riga di stato, fino alla prossima azione
  play: null as { bar: number; tick: number } | null,
  /** Quante battute fisse per sistema; 0 è automatico. Temporaneo: non si salva e si azzera quando si apre un altro documento. */
  perSystem: 0,
  /** Come si guarda il brano: com'è scritto, o espanso come suona. Nel secondo caso il contenuto non si modifica. Temporaneo. */
  mode: "written" as ViewMode,
  /** La battuta suonata scelta nel multitraccia di esecuzione (indice della cella), se ce n'è una. */
  perfCell: null as number | null,
};

let listener: (docChanged: boolean) => void = () => { }, sound: (() => void) | null = null;
export const onChange = (f: typeof listener) => (listener = f);
const ring = () => { const f = sound; sound = null; f?.(); };
/** Prima il suono, poi lo schermo. */
const notify = (doc: boolean) => { ring(); listener(doc); };
/** Esegue una modifica facendo sentire la nota appena è scritta, senza aspettare che venga disegnata. */
export function sounding(hear: () => void, change: () => void) { sound = hear; change(); ring(); }
/** Fotografia del brano disegnata a schermo: si aggiorna a ogni modifica. */
export let snap: Song = snapshot(st.song, null);
st.saved = snap;
/**
 * Esperimenti del documento. `original` è ciò che si salva e si esporta; `exp` sono i gruppi; `st.song` resta la vista di lavoro,
 * quindi disegno, cursore e riproduzione non cambiano. Senza alternative attive la vista è l'Originale e `original` è `snap`.
 */
export const ex: { original: Song; exp: Experiments; history: RevisionRecord[] } = { original: snap, exp: { groups: [] }, history: [] };
const anyActive = () => ex.exp.groups.some(g => g.active !== "original");
/** Lo stesso brano con i commenti dati. */
const withComments = (s: Song, c: Song["comments"]): Song => { if (s.comments === c) return s; const { comments: _c, ...rest } = s; return c ? { ...rest, comments: c } : rest; };
const sync = () => {
  if (unidentified(st.song)) ensureIds(st.song); // ogni stato fotografato ha le sue identità: lo stato salvato e quello a cui si torna con l'annulla coincidono
  snap = snapshot(st.song, snap);
  // i commenti sono dell'Originale: con un'alternativa attiva la vista è un'altra, ma una discussione non appartiene a lei
  if (!anyActive()) ex.original = snap; else if (!sameValue(ex.original.comments, snap.comments)) ex.original = withComments(ex.original, snap.comments);
  return snap;
};
/** I gruppi dell'ultimo salvataggio: cambiare solo quale alternativa è attiva non rende il documento da salvare. */
let savedExp: Experiments = ex.exp;
const groupsKey = new WeakMap<Experiments, string>();
const keyOf = (e: Experiments) => { let k = groupsKey.get(e); if (k === undefined) { k = JSON.stringify(e.groups.map(g => ({ ...g, active: null }))); groupsKey.set(e, k); } return k; };
const expChanged = () => ex.exp !== savedExp && !(ex.exp.groups.length === 0 && savedExp.groups.length === 0) && keyOf(ex.exp) !== keyOf(savedExp);
/** Segna come salvato lo stato dato, di norma l'Originale appena fotografato. */
/** `withExp` falso: il file non può ancora contenere gli esperimenti (Spec 003), quindi non si segnano come salvati. */
export const markSaved = (s: Song = ex.original, withExp = true) => { st.saved = s; if (withExp) savedExp = ex.exp; };
/**
 * Muto, solo, visibile, volume e panning non sono modifiche del brano: valgono per ogni alternativa. Con un'alternativa attiva
 * st.song è la vista di lavoro, quindi il valore va anche nell'Originale, altrimenti la vista e l'Originale divergono e ogni modifica successiva viene rifiutata.
 */
export function setTrackFlag<K extends "mute" | "solo" | "visible" | "volume" | "pan">(index: number, key: K, value: Track[K], redraw = true): void {
  const t = st.song.tracks[index];
  if (!t) return;
  t[key] = value;
  if (anyActive()) ex.original = { ...ex.original, tracks: ex.original.tracks.map((x, i) => (i === index ? { ...x, [key]: value } : x)) };
  if (redraw) refresh(true); // un cursore che si trascina non ridisegna: perderebbe il fuoco
}
/** L'Originale com'è adesso, comprese le modifiche appena fatte al brano che non sono ancora passate dalla fotografia. */
export const originalNow = (): Song => { sync(); return ex.original; };
/** Un documento nuovo o appena aperto non ha esperimenti: li toglie, prima del refresh che fotografa il brano. */
export const resetExperiments = () => { ex.exp = { groups: [] }; ex.history = []; savedExp = ex.exp; ex.original = snap; };
/** Il documento non ha un punto salvato: ogni stato è diverso da ciò che c'è su disco (nessuno). */
export const markUnsaved = () => { st.saved = { title: "", artist: "", bars: [], tracks: [] }; };
export const refresh = (doc = false) => { if (doc) sync(); if (!st.anchor) st.structural = null; notify(doc); };

export const track = (): Track => st.song.tracks[st.cur.track];
export const voice = (bar = st.cur.bar): Beat[] => track().bars[bar][st.cur.voice] ?? [];
export const beat = (): Beat | undefined => voice()[st.cur.beat];
export const note = (): Note | undefined => beat()?.notes.find(n => n.s === st.cur.s);
const full = (bar: number) => voiceTicks(voice(bar)) >= barTicks(st.song.bars[bar]);

/** Domanda all'utente, collegata dall'interfaccia: titolo, testo, pulsante, cosa fare se accetta. */
export let ask = (_t: string, _x: string, _ok: string, _yes: () => void) => { };
export const onAsk = (f: typeof ask) => (ask = f);

/**
 * Tutto ciò che appartiene a un documento aperto, preso così com'è (nessuna copia): il documento che si lascia da parte e quello che si riprende.
 * `play` e `hint` non ne fanno parte: la riproduzione si ferma a ogni cambio e l'avviso vale per chi sta guardando.
 */
export interface DocSlice {
  song: Song; cur: Cursor; anchor: { bar: number; beat: number } | null; structural: Structural | null; gap: typeof st.gap; only: typeof st.only;
  saved: Song | null; rev: number; file: typeof st.file; undo: Entry[]; redo: Entry[]; perSystem: number; mode: ViewMode; perfCell: number | null;
  snap: Song; original: Song; exp: Experiments; expHistory: RevisionRecord[]; savedExp: Experiments;
}
export const takeDoc = (): DocSlice => ({
  song: st.song, cur: st.cur, anchor: st.anchor, structural: st.structural, gap: st.gap, only: st.only, saved: st.saved, rev: st.rev, file: st.file,
  undo: st.undo, redo: st.redo, perSystem: st.perSystem, mode: st.mode, perfCell: st.perfCell, snap, original: ex.original, exp: ex.exp, expHistory: ex.history, savedExp,
});
/** Mette al posto del documento di adesso quello dato. Non scrive nulla e non ridisegna: chi chiama ridisegna. */
export function putDoc(d: DocSlice): void {
  Object.assign(st, { song: d.song, cur: d.cur, anchor: d.anchor, structural: d.structural, gap: d.gap, only: d.only, saved: d.saved, rev: d.rev, file: d.file, undo: d.undo, redo: d.redo, perSystem: d.perSystem, mode: d.mode, perfCell: d.perfCell, play: null });
  snap = d.snap; ex.original = d.original; ex.exp = d.exp; ex.history = d.expHistory; savedExp = d.savedExp;
}
/** Un documento appena nato, mostrato finché chi lo crea non gli dà il suo contenuto: senza passi, senza esperimenti, nessun punto salvato. */
export function blankDoc(song: Song): DocSlice {
  const s = snapshot(song, null), exp: Experiments = { groups: [] };
  return { song, cur: { track: 0, bar: 0, voice: 0, beat: 0, s: 5 }, anchor: null, structural: null, gap: null, only: null, saved: s, rev: 0, file: null, undo: [], redo: [], perSystem: 0, mode: "written", perfCell: null, snap: s, original: s, exp, expHistory: [], savedExp: exp };
}

/** Il motivo per cui l'ultima modifica è stata rifiutata, se lo è stata: lo legge chi deve dire se è riuscita. */
let rejected: string | null = null;
/** Vero mentre si ripete una modifica dopo che l'utente ha accettato di estendere l'esperimento. */
let expanding = false;
export function edit(label: string, fn: () => void): void {
  rejected = null;
  if (isReadOnly(st.mode)) { st.hint = t("perf.readOnly"); return refresh(); }
  if (st.only) { const mode = st.only; st.only = null; return editOnlyHere(label, fn, mode); }
  const before = sync(), cur = { ...st.cur }, anchor = st.anchor && { ...st.anchor }, structural = st.structural && { ...st.structural }, was = { original: ex.original, exp: ex.exp, history: ex.history };
  const there = new Set<object>();
  eachIdentified(st.song, x => there.add(x));
  fn();
  tidyLinks(st.song);
  ensureIds(st.song, there); // una copia non ruba l'identità dell'originale
  const after = sync();
  if (after === before) return refresh();
  const frozen = frozenViolation(before, after);
  if (frozen) {
    // una definizione bloccata non cambia, da nessuna occorrenza: si torna indietro prima di ogni altra regola e si indica come sbloccarla
    st.song = restore(before, st.song); st.cur = cur; sync(); clamp(); refresh(true);
    st.hint = rejected = frozenHint(frozen.name);
    return refresh();
  }
  const split = apartResize(after);
  if (split) {
    st.song = restore(before, st.song); st.cur = cur; sync(); clamp(); refresh(true);
    st.hint = rejected = `«${split}» ha una traccia sganciata in un'occorrenza: la struttura non si cambia. Sgancia tutta l'occorrenza`;
    return refresh();
  }
  const also = propagate(st.song, before, after, st.anchor ? [st.cur, st.anchor] : [st.cur]);
  if (also) st.hint ||= `Modificata anche in ${also.count === 1 ? "un'altra occorrenza" : `altre ${also.count} occorrenze`} di «${also.name}»`;
  tidyLinks(st.song);
  revalidate(st.song); sync();
  if (anyActive()) {
    // la modifica è fatta sulla vista di lavoro: ciò che cade in un ambito attivo è dell'alternativa, il resto dell'Originale
    const routed = route(ex.original, ex.exp, before, snap, expanding ? () => true : undefined);
    if ("error" in routed || "needs" in routed) {
      st.song = restore(before, st.song); st.cur = cur; st.anchor = anchor; st.structural = structural; sync(); clamp(); refresh(true);
      if ("error" in routed) { st.hint = rejected = routed.error; return refresh(); }
      const g = ex.exp.groups.find(x => x.id === routed.groupId)!, where = summary(before, routed.scope);
      rejected = "La modifica aspetta la conferma: l'esperimento va esteso"; // chi chiama non deve crederla riuscita
      return ask("Estendi l'esperimento", `La modifica cambia la durata o la sincronia: l'esperimento «${g.name}» va esteso a ${where.text}. Annullando, nulla cambia.`, "Estendi e applica", () => {
        expanding = true;
        try { edit(label, fn); } finally { expanding = false; }
      });
    }
    ex.original = routed.original === ex.original ? ex.original : snapshot(routed.original, ex.original);
    ex.exp = routed.exp;
    snap = snapshot(workingView(ex.original, ex.exp), snap);
    st.song = restore(snap, st.song);
  }
  st.undo.push({ song: before, cur, anchor, structural, label, ...was });
  st.rev++;
  if (st.undo.length > 1000) st.undo.shift();
  st.redo = [];
  clamp();
  notify(true);
}

/** La vista di lavoro calcolata da `ex`, la stessa referenza finché Originale e gruppi non cambiano. */
let cached: { o: Song; e: Experiments; v: Song } | null = null;
export function workingSong(): Song {
  if (cached && cached.o === ex.original && cached.e === ex.exp) return cached.v;
  const v = workingView(ex.original, ex.exp);
  cached = { o: ex.original, e: ex.exp, v };
  return v;
}
/**
 * Una modifica agli esperimenti (creare, attivare, togliere, consolidare) come un solo passo annullabile.
 * `fn` riceve Originale e gruppi e restituisce i nuovi; se lancia, o se la combinazione non è compatibile, non cambia nulla.
 */
export function runExperiment(label: string, fn: (o: Song, e: Experiments) => { original: Song; exp: Experiments; revision?: RevisionRecord }): boolean {
  rejected = null;
  ensureIds(st.song); // un brano nuovo o con battute aggiunte non ha ancora identità: ogni modifica agli esperimenti cita le battute per id
  const before = sync(), cur = { ...st.cur }, anchor = st.anchor && { ...st.anchor }, structural = st.structural && { ...st.structural }, was = { original: ex.original, exp: ex.exp, history: ex.history };
  let original: Song, exp: Experiments, working: Song, revision: RevisionRecord | undefined;
  try {
    const next = fn(was.original, was.exp);
    exp = next.exp; revision = next.revision;
    original = next.original === was.original ? was.original : snapshot(next.original, was.original);
    working = workingView(original, exp);
  } catch (e) {
    st.hint = rejected = e instanceof Error ? e.message : "Operazione sugli esperimenti non riuscita";
    refresh();
    return false;
  }
  if (original === was.original && exp === was.exp) return true;
  ex.original = original; ex.exp = exp;
  if (revision) ex.history = [...ex.history, revision];
  snap = anyActive() ? snapshot(working, snap) : original; // senza attive la vista è l'Originale: `original` è già una fotografia
  st.song = restore(snap, st.song);
  if (!anyActive()) ex.original = snap;
  st.undo.push({ song: before, cur, anchor, structural, label, ...was });
  st.rev++;
  if (st.undo.length > 1000) st.undo.shift();
  st.redo = [];
  clamp();
  notify(true);
  return true;
}
function swap(from: typeof st.undo, to: typeof st.undo) {
  if (isReadOnly(st.mode)) { st.hint = t("perf.readOnly"); return refresh(); }
  const e = from.pop();
  if (!e) return;
  const now = sync();
  to.push({ song: now, cur: { ...st.cur }, anchor: st.anchor && { ...st.anchor }, structural: st.structural && { ...st.structural }, label: e.label, original: ex.original, exp: ex.exp, history: ex.history });
  // annullare una modifica musicale non toglie né rimette i commenti: quelli di adesso restano
  ex.original = e.original; ex.exp = e.exp; ex.history = e.history;
  st.song = restore(e.song, st.song);
  if (now.comments) st.song.comments = structuredClone(now.comments); else delete st.song.comments;
  st.cur = { ...e.cur }; st.anchor = e.anchor && { ...e.anchor }; st.structural = e.structural && { ...e.structural }; st.rev++;
  clamp();
  refresh(true);
}
/** Esegue un comando preparato come una sola modifica annullabile. Una revisione vecchia o un rifiuto non cambiano nulla. */
export function runPrepared(p: Prepared): OpResult {
  const stale = execute({ ...p, run: () => ({ ok: true, diagnostics: [] }) }, { rev: st.rev, song: st.song });
  if (!stale.ok) return stale;
  let res: OpResult = { ok: true, diagnostics: [] };
  rejected = null;
  edit(p.label, () => { res = p.run(st.song); });
  if (res.ok && rejected) return { ok: false, diagnostics: [{ code: "frozen", message: rejected }] } as OpResult;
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
const same = (x: { bar: number; beat: number }, y: { bar: number; beat: number }) => x.bar === y.bar && x.beat === y.beat;
/** Selezione tipizzata del cursore. Livello "measure" solo se scelto con il comando strutturale, mai dedotto dalla completezza. */
export function typedSelection(scope: TrackScope = { kind: "current" }): Selection {
  const [a, z] = [st.anchor ?? st.cur, st.cur].sort((x, y) => x.bar - y.bar || x.beat - y.beat);
  const at = (bar: number, beat: number, end: boolean) => {
    const v = voice(bar), upto = end ? beat + 1 : beat;
    return { bar, tick: voiceTicks(v.slice(0, Math.max(0, Math.min(upto, v.length)))) };
  };
  // il livello strutturale vale finché la selezione è ancora quella impostata dal comando
  const sx = st.structural;
  if (sx && st.anchor && same(st.anchor, sx.anchor) && same(st.cur, sx.at)) return selectStructuralMeasure(sx.from, sx.to, scope, barTicks(st.song.bars[sx.to]));
  if (sx) st.structural = null;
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
  clamp();
  st.structural = { from, to, anchor: { ...st.anchor }, at: { bar: st.cur.bar, beat: st.cur.beat } };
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
  const r = realize(t, midi, used, near);
  return "error" in r ? null : r;
}
export const noteName = (t: Track, midi: number) => (t.kind === "drums" ? drumName(midi) : `${pitchName(midi)}${Math.floor(midi / 12) - 1}`);
/**
 * Conferma una proposta tonale come un solo passo annullabile: armatura, scala e grafia insieme, alla battuta proposta e non al cursore.
 * Rifiutata (blocco, grafia impossibile, battuta che non c'è) non cambia nulla, non aggiunge cronologia e dice perché nel suggerimento.
 */
export function confirmTonal(p: TonalProposal, o: ConfirmOptions): { ok: boolean; diagnostics: string[] } {
  const pv = previewConfirm(st.song, p, o);
  if (pv.diagnostics.length) { st.hint = pv.diagnostics[0]; refresh(); return { ok: false, diagnostics: pv.diagnostics }; }
  if (!pv.key && !pv.scale) return { ok: true, diagnostics: [] };
  edit("Conferma tonalità", () => applyConfirm(st.song, p, o));
  return rejected ? { ok: false, diagnostics: [rejected] } : { ok: true, diagnostics: [] };
}

/** Scrive come sigla ordinaria un accordo dedotto, dove l'utente lo sceglie (di default sul movimento del cursore): un passo annullabile. */
export function confirmChord(c: Chord, at: { bar: number; beat: number; track?: number; voice?: number } = { bar: st.cur.bar, beat: st.cur.beat, track: st.cur.track, voice: st.cur.voice }): boolean {
  if (!st.song.tracks[at.track ?? 0]?.bars[at.bar]?.[at.voice ?? 0]?.[at.beat]) { st.hint = `Non c'è un movimento alla battuta ${at.bar + 1}`; refresh(); return false; }
  edit("Accordo", () => writeChord(st.song, at, c));
  return !rejected;
}

/**
 * Una modifica come un solo passo annullabile, con l'esito. Rifiutata (sezione bloccata, struttura, esperimento da estendere) non cambia nulla e dice perché:
 * chi chiama non deve crederla riuscita.
 */
export function editReported(label: string, fn: (song: Song) => void): { ok: boolean; why?: string } {
  rejected = null;
  if (isReadOnly(st.mode)) return { ok: false, why: t("perf.readOnly") }; // `edit` si ferma qui senza dire di no
  edit(label, () => fn(st.song));
  return rejected ? { ok: false, why: rejected } : { ok: true };
}

/** Aggiunge al movimento attivo una nota scelta per altezza, o la toglie se c'è già. */
export function togglePitch(midi: number, pick?: { s: number; f: number }) {
  st.anchor = null;
  const t = track(), old = beat()?.notes.find(n => midiOf(t, n) === midi);
  if (old) return edit("Elimina nota", () => { const b = beat()!; b.notes = b.notes.filter(n => n !== old); });
  // una posizione scelta dall'utente vale solo se è tra quelle che danno l'altezza
  const p = pick ? fingerings(midi).find(x => x.s === pick.s && x.f === pick.f) ?? null : place(midi);
  if (!p) { st.hint = pick ? `${noteName(t, midi)} non si suona così: scegli una delle posizioni elencate` : `${noteName(t, midi)} non è suonabile qui: nessuna corda libera la raggiunge`; return refresh(); }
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
/**
 * Scrive un tasto sulla corda. Dalla tastiera del computer sostituisce e può far avanzare il cursore; dal pannello (`fromPanel`) il tasto
 * già attivo toglie la nota e il cursore non si muove mai: la scrittura è sul movimento dove il cursore sta.
 */
export function setFret(f: number, s = st.cur.s, fromPanel = false) {
  st.anchor = null;
  st.cur.s = s;
  edit("Inserisci nota", () => {
    const b = ensureBeat();
    delete b.rest;
    b.notes = toggleFret(b.notes, s, f, fromPanel).notes;
  });
  if (!fromPanel && prefs.entryStep === "next") advanceAfterEntry();
}
/** Le posizioni di corda e tasto che danno un'altezza sul movimento attivo, escluse le corde che già suonano, la più vicina alla mano per prima. */
export function fingerings(midi: number): { s: number; f: number }[] {
  return alternatives(track(), midi, beat()?.notes.map(n => n.s) ?? [], note()?.f ?? beat()?.notes[0]?.f ?? 3);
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
  const b = beat();
  if (!b?.notes.length) { st.hint = `Nessuna nota da cancellare qui (voce ${st.cur.voice + 1}): le voci si cambiano in basso`; return refresh(); }
  // è voluto che Canc su una corda senza note non faccia niente (lo dice il test): si avvisa soltanto
  if (!note()) { st.hint = `Su questa corda non c'è nessuna nota: scegli la corda della nota (Maiusc+Canc svuota tutto il movimento)`; return refresh(); }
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
  // una legatura non può restare senza la nota da cui parte: la battuta dopo l'ultima toccata si controlla anch'essa
  const last = Math.max(-1, ...bars);
  if (last >= 0) dropOrphanTies(st.song, st.cur.track, Math.min(...bars), Math.min(last + 1, st.song.bars.length - 1));
  if (first) { st.cur.bar = first.bar; st.cur.beat = first.beat; }
  st.anchor = null;
}
export function deleteBeats() { extendToGroups(); edit("Elimina movimento", removeSelected); }
export const insertBeat = () => edit("Inserisci movimento", () => { ensureVoice().splice(st.cur.beat, 0, { d: st.dur, notes: [] }); });
export function copy() {
  if (st.anchor && typedSelection().level === "measure") return copyAll();
  st.clipboard = copyPayload(st.song, typedSelection(), [st.cur.track], st.cur.voice); refresh();
}
export function cut() { copy(); deleteBeats(); }
/** Estremi della selezione; senza selezione, il movimento sotto il cursore. */
const ends = () => [st.anchor ?? st.cur, st.cur].sort((a, c) => a.bar - c.bar || a.beat - c.beat);
const tickOf = (bar: number, beat: number) => voiceTicks(voice(bar).slice(0, beat));
/** Copia tutte le tracce e tutte le voci nel tempo coperto dalla selezione. */
export function copyAll() {
  const [a, z] = ends(), whole = typedSelection().level === "measure", from = tickOf(a.bar, a.beat), to = tickOf(z.bar, z.beat + 1);
  if (!whole && a.bar === z.bar && to <= from) { st.hint = "Seleziona prima qualcosa da copiare"; return refresh(); }
  let typed = typedSelection({ kind: "all" }), grown = "";
  if (whole) {
    // un blocco non attraversa una sezione; una ripetizione si copia intera, e l'allargamento si mostra prima
    const x = expandConstruct(st.song, a.bar, z.bar);
    if (crossesSection(st.song, x.from, x.to)) { st.hint = "Un blocco di battute non attraversa il confine di una sezione: per più sezioni servono i comandi di sezione"; return refresh(); }
    if (x.expanded) { selectStructural(x.from, x.to); typed = typedSelection({ kind: "all" }); grown = `Una ripetizione si copia intera: battute ${x.from + 1}–${x.to + 1}. `; }
  }
  st.clipboard = copyPayload(st.song, typed, resolveScope(st.song, typed.scope, st.cur.track));
  const [b, y] = ends(), n = y.bar - b.bar + 1, m = st.song.tracks.length;
  st.hint = `${grown}Copiat${n > 1 ? "e" : "a"} ${whole ? (n > 1 ? `${n} battute` : "1 battuta") : "la selezione"} di ${m > 1 ? `tutte le ${m} tracce` : "una traccia"}`;
  refresh();
}
/** Gli ambiti del contenuto: più parti vanno su tutte le tracce, una sola sulla traccia del cursore. */
const pasteScope = (p: Payload): TrackScope => ({ kind: p.kind !== "section-ref" && p.parts.length > 1 ? "all" : "current" });
function report(res: OpResult) {
  const said = [...new Set(res.diagnostics.map(d => d.message))].join(". ");
  if (said) st.hint = said;
  refresh();
}
/** Incolla senza selezione: inserisce subito dopo il cursore, nella sola battuta, senza spostare altre tracce né creare battute. */
function insertPaste(p: Payload) {
  const tracks = resolveScope(st.song, pasteScope(p), st.cur.track);
  const at = { bar: st.cur.bar, voice: st.cur.voice, beat: st.cur.beat }, ref = st.cur.track;
  // subito dopo un'incollatura il cursore sta sul movimento che seguiva: una seconda incollatura va dopo la prima, non dopo di lui
  const g = st.gap;
  if (g && g.rev === st.rev && g.bar === at.bar && g.voice === at.voice && g.track === st.cur.track && g.beat === at.beat) at.beat = g.last;
  const res = runPrepared({
    rev: st.rev, label: "Incolla", fingerprint: JSON.stringify([p, at, tracks]),
    impact: { tracks, occurrences: 1, globalEvents: false, syncAnchors: false, implicitDetach: false, discards: false, lossy: false },
    run: song => insertPayload(song, p, at, tracks, ref),
  });
  st.gap = res.ok && res.caret ? { bar: st.cur.bar, voice: st.cur.voice, track: st.cur.track, beat: st.cur.beat, last: res.caret.beat - 1, rev: st.rev } : null;
  report(res);
}
/** Incolla su una selezione: svuota esattamente ciò che è selezionato e mette il contenuto al suo inizio. */
function replacePaste(p: Payload) {
  extendToGroups();
  const [a, z] = ends(), scope = pasteScope(p), sel = typedSelection(scope), tracks = resolveScope(st.song, scope, st.cur.track);
  const voice = p.kind !== "section-ref" && p.parts.length > 1 ? undefined : st.cur.voice;
  // estremi in tick presi prima di toccare il brano: il comando lavora su ciò che l'utente vedeva
  const res = runPrepared({
    rev: st.rev, label: "Incolla sulla selezione", fingerprint: JSON.stringify([p, sel, tracks, a, z]),
    impact: { tracks, occurrences: 1, globalEvents: false, syncAnchors: false, implicitDetach: false, discards: true, lossy: false },
    run: song => replaceWithPayload(song, p, sel, { current: st.cur.track, voice }),
  });
  if (res.ok) st.anchor = null;
  report(res);
}
/** Incolla un blocco di battute strutturali dopo l'ultima battuta selezionata, in ogni traccia del gruppo. */
export function pasteBlock() {
  const p = st.clipboard;
  if (!p || p.kind !== "block") { st.hint = "Non c'è un blocco di battute strutturali da incollare"; return refresh(); }
  const after = ends()[1].bar, tracks = st.song.tracks.map((_, i) => i), current = st.cur.track;
  runBlock("Incolla battute", after, p.bars.length, song => insertBlock(song, p, after, { current }), tracks);
}
/** Duplica le battute strutturali selezionate subito dopo di esse. */
export function duplicateMeasures() {
  const [a, z] = ends(), x = expandConstruct(st.song, a.bar, z.bar);
  runBlock(x.to > x.from ? "Duplica battute" : "Duplica battuta", x.to, x.to - x.from + 1, song => duplicateBlock(song, a.bar, z.bar), st.song.tracks.map((_, i) => i));
}
function runBlock(label: string, after: number, count: number, run: (song: Song) => OpResult, tracks: number[]) {
  // i tempi e le sezioni dopo il punto scorrono con le battute: si dice, non si chiede
  const later = st.song.bars.slice(after + 1).some(b => b.tempo || b.section);
  const res = runPrepared({
    rev: st.rev, label, fingerprint: JSON.stringify([label, after, count, tracks]),
    impact: { tracks, occurrences: 1, globalEvents: later, syncAnchors: false, implicitDetach: false, discards: false, lossy: false },
    run,
  });
  if (res.ok) { st.anchor = null; st.structural = null; st.hint = `${count === 1 ? "Inserita 1 battuta" : `Inserite ${count} battute`}${later ? ": le successive scorrono con i loro tempi e sezioni" : ""}`; }
  report(res);
}
export function paste() {
  const p = st.clipboard;
  if (!p) return;
  if (p.kind === "section-ref") { st.hint = "Una sezione si incolla con i comandi di sezione"; return refresh(); }
  if (p.kind === "block") {
    if (st.anchor && typedSelection().level !== "measure") { st.hint = "Le battute strutturali non si incollano su una selezione di contenuto: seleziona una battuta strutturale o togli la selezione"; return refresh(); }
    return pasteBlock();
  }
  return st.anchor ? replacePaste(p) : insertPaste(p);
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
  const [s0, s1] = ends(), x = expandConstruct(st.song, s0.bar, s1.bar), a = { ...s0, bar: x.from }, n = Math.min(x.to - x.from + 1, st.song.bars.length - 1);
  if (n < 1) return;
  // l'allargamento si dice prima di eseguire, e si annulla con una sola mossa
  if (x.expanded) st.hint = `Una ripetizione si cancella intera: battute ${x.from + 1}–${x.to + 1}`;
  edit(n > 1 ? "Elimina battute" : "Elimina battuta", () => {
    const gone = st.song.bars.splice(a.bar, n);
    if (a.bar === 0 && !st.song.bars[0].tempo) st.song.bars[0].tempo = gone.reduce((t, b) => b.tempo ?? t, gone[0].tempo);
    st.song.tracks.forEach(t => t.bars.splice(a.bar, n));
    st.song.tracks.forEach((_, ti) => dropOrphanTies(st.song, ti, Math.max(0, a.bar - 1), Math.min(a.bar, st.song.bars.length - 1)));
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
/** Blocca la definizione della sezione `i`, con tutte le sue occorrenze collegate. */
export const freezeSection = (i = sectionIndex()) => { const b = sections(snap)[i]; if (b) edit("Blocca sezione", () => { setFrozen(st.song, b.from, true); }); };
/** Sblocca la definizione della sezione `i`, anche da un'occorrenza diversa da quella bloccata per prima. */
export const unfreezeSection = (i = sectionIndex()) => { const b = sections(snap)[i]; if (b) edit("Sblocca sezione", () => { setFrozen(st.song, b.from, false); }); };
/** Scambia di posto due occorrenze. Ogni sezione tiene la velocità d'ingresso che aveva; due occorrenze uguali non cambiano nulla. */
export function swapSections(i: number, j: number) {
  const list: Piece[] = [...sections(snap)];
  if (i === j || !list[i] || !list[j]) return;
  // due occorrenze della stessa sezione collegata hanno la stessa musica: scambiarle cambia qualcosa solo se la velocità d'ingresso è diversa
  const speed = (bar: number) => { for (let k = bar; k >= 0; k--) { const t = st.song.bars[k].tempo; if (t) return t; } return 120; };
  if (list[i].link && list[i].link === list[j].link && speed(list[i].from) === speed(list[j].from)) return;
  [list[i], list[j]] = [list[j], list[i]];
  arrange("Scambia sezioni", list, j);
}
/** Aggiunge un'occorrenza collegata della sezione `i`, o una variazione indipendente, nella posizione `to`. */
export function addSection(i = sectionIndex(), to = i + 1, variation = false) {
  const list: Piece[] = [...sections(snap)];
  list.splice(to, 0, { ...list[i], variation });
  arrange(variation ? "Duplica come variazione" : "Duplica sezione", list, to);
}
export function removeSection(i = sectionIndex()) { const list = sections(snap).filter((_, k) => k !== i); arrange("Elimina sezione", list, Math.max(0, Math.min(i, list.length - 1))); }
const frozenHint = (name?: string) => `${name ? `«${name}»` : "La sezione"} è bloccata: Sblocca la sezione per modificarla`;
function unhook(from: number, name = nextName(st.song, st.song.bars[from].section)) { const b = st.song.bars[from]; delete b.link; delete b.frozen; b.section = name; }
/** Segna le tracce che l'occorrenza che comincia a `from` tiene a parte. */
function markApart(song: Song, from: number, ids: string[]) { ids = ids.filter(Boolean); if (!ids.length) return; const b = song.bars[from]; b.apart = [...new Set([...(b.apart ?? []), ...ids])]; }
/**
 * Esegue `fn` solo per l'occorrenza sotto il cursore. "full" la sgancia dalle altre e le dà un nome suo; "tracks" la lascia collegata
 * e tiene a parte la traccia corrente. Tutto in un solo passo annullabile; se `fn` fallisce il brano resta com'era.
 * In una sezione bloccata si rifiuta senza toccare nulla. In una sezione non collegata è una modifica come le altre.
 */
export function editOnlyHere(label: string, fn: () => void, mode: "full" | "tracks" = "full"): void {
  const bar = st.cur.bar, b = blocks(st.song).find(x => bar >= x.from && bar <= x.to);
  if (!b?.link) return edit(label, fn);
  if (isFrozen(st.song, bar)) { st.hint = rejected = frozenHint(b.name); return refresh(); }
  ensureIds(st.song);
  const before = sync(), ids = [track().id];
  try { edit(label, () => { if (mode === "full") unhook(b.from); else markApart(st.song, b.from, ids); fn(); }); }
  catch { sync(); st.song = restore(before, st.song); clamp(); refresh(true); st.hint = "Modifica non riuscita: il brano è rimasto com'era"; refresh(); }
}
/** Tiene a parte, per l'occorrenza che contiene `bar`, le tracce date: la struttura resta collegata, il loro contenuto non segue più. */
export function detachTracks(bar: number, tracks: number[]) {
  const b = blocks(st.song).find(x => bar >= x.from && bar <= x.to);
  if (!b?.link) { st.hint = "Questa sezione non è collegata: non c'è nulla da sganciare"; return refresh(); }
  if (isFrozen(st.song, bar)) { st.hint = rejected = frozenHint(b.name); return refresh(); }
  ensureIds(st.song);
  const ids = tracks.map(i => st.song.tracks[i]?.id).filter(Boolean) as string[];
  edit("Sgancia tracce da questa occorrenza", () => markApart(st.song, b.from, ids));
}
/** Prepara la prossima modifica perché valga solo per l'occorrenza sotto il cursore; un secondo comando uguale la disarma. */
export function armEditHere(mode: "full" | "tracks") {
  st.only = st.only === mode ? null : mode;
  st.hint = st.only ? (mode === "full" ? "La prossima modifica varrà solo per questa occorrenza, che si sgancia" : "La prossima modifica varrà solo per questa occorrenza e questa traccia") : "Le modifiche valgono di nuovo per tutte le occorrenze";
  refresh();
}
/** Sgancia un'occorrenza dalle altre: diventa una nuova versione, con un nome suo. */
export function detachSection(i = sectionIndex()) { const b = sections(snap)[i]; edit("Sgancia sezione", () => unhook(b.from)); }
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
  t.name += " (copia)"; t.solo = false; t.id = Math.random().toString(36).slice(2, 10);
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
  clamp(); refresh();
}
export function moveTrack(d: number) { st.cur.track += d; st.anchor = null; st.cur.beat = 0; clamp(); refresh(true); }
export function setVoice(v: number) { st.cur.voice = v; st.anchor = null; clamp(); refresh(true); }
/** Porta il cursore su una battuta di una traccia, senza selezione. Fuori dai limiti si ferma all'ultima. */
export function goTo(track: number, bar: number) {
  Object.assign(st.cur, { track, bar, beat: 0 });
  st.anchor = null;
  clamp(); follow(); refresh(true);
}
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
