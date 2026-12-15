// Operazioni pure sul brano: modificano `song` sul posto e restituiscono l'esito. Chi le chiama le avvolge in `edit()`.
import { Diagnostic, OpResult } from "./engine";
import { Part, Payload, Placed, copyPayload, figures, mapDestination, realize } from "./clipboard";
import { Beat, Song, barTicks, beatTicks, voiceTicks } from "./model";
import type { Pos } from "./engine";
import { Selection, resolveScope, selectStructuralMeasure } from "./selection";
import type { Time } from "./selection";

const EPS = 2;
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const fail = (code: string, message: string): { ok: false; diagnostics: Diagnostic[] } => ({ ok: false, diagnostics: [{ code, message } as Diagnostic] });
const empty = (b: Beat): Beat => ({ d: b.d, ...(b.dots ? { dots: b.dots } : {}), ...(b.tup ? { tup: b.tup } : {}), notes: [] });

/** Svuota [lo, hi) di una voce. Il tempo non cambia; un movimento che comincia prima si accorcia e non ricomincia dopo. */
function clearVoice(v: Beat[], lo: number, hi: number): Beat[] {
  const out: Beat[] = [];
  let t = 0;
  for (const b of v) {
    const size = beatTicks(b), end = t + size;
    if (end <= lo + EPS || t >= hi - EPS) out.push(b);
    else if (t >= lo - EPS) out.push(empty(b));
    else {
      const kept = figures(lo - t), { d: _d, dots: _o, tup: _t, ...rest } = clone(b);
      if (!kept.length) out.push(empty(b));
      else {
        kept.forEach((f, i) => out.push({ ...(i ? {} : rest), ...f, notes: rest.notes.map(n => (i ? { ...n, tie: true } : n)) }));
        out.push(...figures(end - lo).map(f => ({ ...f, notes: [] })));
      }
    }
    t = end;
  }
  return out;
}

/** Toglie la legatura alle note che non hanno più una nota da cui proseguire, anche oltre la stanghetta. */
export function dropOrphanTies(song: Song, track: number, from: number, to: number) {
  const bars = song.tracks[track].bars;
  for (let m = from; m <= Math.min(to, bars.length - 1); m++)
    bars[m].forEach((voice, vi) => {
      let prev: Beat | undefined = m > 0 ? bars[m - 1][vi]?.at(-1) : undefined;
      for (const b of voice) {
        for (const n of b.notes) if (n.tie && !prev?.notes.some(p => p.s === n.s)) delete n.tie;
        prev = b;
      }
    });
}

/**
 * Svuota l'intervallo [from, to) nelle tracce date, in tutte le voci o nella sola `voice`. Non cambia mai il numero di battute né la durata.
 * Se la richiesta non è valida non tocca il brano.
 */
export function clearRange(song: Song, tracks: number[], from: Time, to: Time, voice?: number): OpResult {
  if (!tracks.length || tracks.some(t => !song.tracks[t])) return fail("TRACK_UNKNOWN", "La traccia non esiste");
  if (from.bar < 0 || to.bar >= song.bars.length || from.bar > to.bar || (from.bar === to.bar && from.tick > to.tick)) return fail("RANGE_INVALID", "L'intervallo non è nel brano");
  for (const t of tracks) {
    const bars = song.tracks[t].bars;
    for (let m = from.bar; m <= to.bar; m++) {
      const lo = m === from.bar ? from.tick : 0, hi = m === to.bar ? to.tick : barTicks(song.bars[m]);
      if (hi > lo) bars[m] = bars[m].map((v, i) => (voice === undefined || voice === i ? clearVoice(v, lo, hi) : v));
    }
    dropOrphanTies(song, t, from.bar, to.bar + 1);
  }
  return { ok: true, diagnostics: [] };
}

const at = (song: Song, track: number, p: Pos): Beat | undefined => song.tracks[track]?.bars[p.bar]?.[p.voice]?.[p.beat];

/** Toglie la nota sulla corda `s`. Il movimento resta, anche se resta senza note. Senza quella nota non cambia nulla. */
export function deleteNote(song: Song, track: number, p: Pos, s: number): OpResult {
  const b = at(song, track, p);
  if (!b) return fail("BEAT_UNKNOWN", "Qui non c'è nessun movimento");
  if (!b.notes.some(n => n.s === s)) return fail("NOTE_ABSENT", "Sulla corda non c'è nessuna nota");
  b.notes = b.notes.filter(n => n.s !== s);
  dropOrphanTies(song, track, p.bar, p.bar + 1);
  return { ok: true, diagnostics: [] };
}

/** Svuota un movimento: la durata resta, la pausa scritta no. */
export function clearBeat(song: Song, track: number, p: Pos): OpResult {
  const b = at(song, track, p);
  if (!b) return fail("BEAT_UNKNOWN", "Qui non c'è nessun movimento");
  song.tracks[track].bars[p.bar][p.voice][p.beat] = empty(b);
  dropOrphanTies(song, track, p.bar, p.bar + 1);
  return { ok: true, diagnostics: [] };
}

/** Svuota il contenuto di una battuta nelle tracce date. La battuta strutturale resta: non cambia mai il numero di battute. */
export function clearMeasureContent(song: Song, tracks: number[], bar: number): OpResult {
  if (!tracks.length || tracks.some(t => !song.tracks[t])) return fail("TRACK_UNKNOWN", "La traccia non esiste");
  if (bar < 0 || bar >= song.bars.length) return fail("RANGE_INVALID", "La battuta non è nel brano");
  for (const t of tracks) { song.tracks[t].bars[bar] = [[]]; dropOrphanTies(song, t, bar, bar + 1); }
  return { ok: true, diagnostics: [] };
}

/** Le battute in cui una voce ha più tempo di quello nominale: il resto resta nella battuta e si segnala, mai si sposta. */
export function overflow(song: Song): Diagnostic[] {
  const out: Diagnostic[] = [];
  song.tracks.forEach((t, track) => t.bars.forEach((cell, bar) => {
    const cap = song.bars[bar] ? barTicks(song.bars[bar]) : 0;
    if (cell.some(v => voiceTicks(v) > cap + EPS)) out.push({ code: "overflow", bar, track, message: `La battuta ${bar + 1} contiene tempo oltre la sua durata: resta nella battuta` });
  }));
  return out;
}

const empties = (t: number): Beat[] => figures(t).map(f => ({ ...f, notes: [] }));
/** I movimenti di una voce copiata, con il tempo vuoto tra l'uno e l'altro, e fin dove arrivano. */
function layout(placed: Placed[]): { beats: Beat[]; extent: number } {
  const beats: Beat[] = [];
  let at = 0;
  for (const x of placed) {
    if (x.at > at + EPS) beats.push(...empties(x.at - at));
    beats.push(x.beat);
    at = x.at + beatTicks(x.beat);
  }
  return { beats, extent: at };
}
/** Il tempo che l'inserimento occupa: il massimo, su tutte le tracce e le voci copiate. Tutte le destinazioni scorrono di tanto. */
export function payloadSpan(p: Payload): number {
  if (p.kind === "section-ref") return 0;
  return Math.max(0, ...p.parts.flatMap(part => part.voices.map(v => layout(v).extent)));
}

/** Quanti movimenti iniziano prima di `t`: il punto in cui si inserisce senza spezzare nessun movimento. */
const indexAt = (v: Beat[], t: number): number => { let at = 0, i = 0; for (const b of v) { if (at >= t - EPS) break; at += beatTicks(b); i++; } return i; };

/**
 * Inserisce il contenuto subito dopo il cursore, nella sola battuta di `at` e nelle tracce date. Ciò che segue scorre in avanti
 * di quanto è inserito; nulla passa alla battuta successiva e nessuna battuta nasce. Il tempo in eccesso resta e si segnala.
 * Le altre tracce dell'ambito si allineano sul tempo della traccia di riferimento (`ref`, di norma la prima).
 */
export function insertPayload(song: Song, p: Payload, at: Pos, tracks: number[], ref = tracks[0]): OpResult {
  const prep = prepare(song, p, at.bar, tracks);
  if (!prep.ok) return prep;
  const refIndex = song.tracks[ref] ? ref : tracks[0];
  const refVoice = song.tracks[refIndex].bars[at.bar][at.voice] ?? [];
  const t0 = voiceTicks(refVoice.slice(0, Math.min(refVoice.length, at.beat + 1)));
  const caret = place(song, prep, at.bar, t0, at.voice, refIndex, () => 0) ?? { bar: at.bar, voice: at.voice, beat: at.beat + 1 };
  return { ok: true, caret, diagnostics: [...prep.diagnostics, ...overflowIn(song, at.bar, at.bar + prep.cuts.length - 2, tracks)] };
}

/** Tutto ciò che si può controllare prima di toccare il brano: il tipo, la mappatura, le battute che servono. */
interface Prepared_ { ok: true; cuts: number[]; plans: { ti: number; part: Part }[]; diagnostics: Diagnostic[]; tracks: number[] }
function prepare(song: Song, p: Payload, bar: number, tracks: number[]): Prepared_ | { ok: false; diagnostics: Diagnostic[] } {
  if (p.kind !== "fragment" && p.kind !== "track-measure") return fail("incompatible", "Questo contenuto non si inserisce: serve un comando strutturale");
  if (bar < 0 || bar >= song.bars.length) return fail("RANGE_INVALID", "La battuta non esiste");
  const map = mapDestination(song, p, { tracks }, tracks);
  if (!map.ok) return map;
  // ogni fetta va su una battuta che esiste già: non nasce mai una battuta
  const cuts = [0, ...(p.bounds ?? []), Infinity];
  if (bar + cuts.length - 1 > song.bars.length) return fail("too-few-measures", `Il contenuto occupa ${cuts.length - 1} battute e dalla battuta ${bar + 1} ne restano ${song.bars.length - bar}: nessuna battuta viene creata, serve una battuta strutturale`);
  const diagnostics: Diagnostic[] = [];
  const plans = map.tracks.map((ti, k) => {
    const { part, diagnostics: d } = realize(p.parts[k], song.tracks[ti]);
    diagnostics.push(...d);
    return { ti, part };
  });
  return { ok: true, cuts, plans, diagnostics, tracks: map.tracks };
}
const overflowIn = (song: Song, from: number, to: number, tracks: number[]): Diagnostic[] =>
  overflow(song).filter(d => d.bar !== undefined && d.bar >= from && d.bar <= to && d.track !== undefined && tracks.includes(d.track));

/**
 * Scrive le fette sulle battute a partire da `bar`, la prima a `t0`, le altre a inizio battuta.
 * `room(i)` è il tempo già svuotato che segue la fetta `i`: la fetta lo occupa prima di spostare altro. Restituisce il cursore finale.
 */
function place(song: Song, prep: Prepared_, bar: number, t0: number, voice: number, refIndex: number, room: (i: number) => number, only?: number): Pos | undefined {
  let caret: Pos | undefined;
  for (let i = 0; i + 1 < prep.cuts.length; i++) {
    const lo = prep.cuts[i], hi = prep.cuts[i + 1];
    const slice = prep.plans.map(({ ti, part }) => ({ ti, voices: part.voices.map(v => v.filter(x => x.at >= lo - EPS && x.at < hi - EPS).map(x => ({ at: x.at - lo, beat: x.beat }))) }));
    const c = insertSlice(song, slice, bar + i, i ? 0 : t0, voice, refIndex, room(i), only);
    if (c) caret = c;
  }
  return caret;
}

/** Toglie `t` tick di tempo vuoto a partire dal movimento `i`. */
function consumeEmpty(v: Beat[], i: number, t: number) {
  let left = t;
  while (left > EPS && i < v.length && !v[i].notes.length) {
    const size = beatTicks(v[i]);
    if (size <= left + EPS) { v.splice(i, 1); left -= size; }
    else { v.splice(i, 1, ...empties(size - left)); left = 0; }
  }
}

/** Inserisce una fetta in una battuta, a `t0`. Restituisce dove finisce il cursore, se la traccia di riferimento ne ha uno. */
function insertSlice(song: Song, slice: { ti: number; voices: Placed[][] }[], bar: number, t0: number, caretVoice: number, refIndex: number, room: number, only?: number): Pos | undefined {
  const span = Math.max(0, ...slice.flatMap(x => x.voices.map(v => layout(v).extent)));
  let caret: Pos | undefined;
  for (const { ti, voices } of slice) {
    const cell = song.tracks[ti].bars[bar];
    for (let vi = 0; vi < Math.max(cell.length, voices.length); vi++) {
      if (only !== undefined && vi !== only) continue;
      while (cell.length <= vi) cell.push([]);
      const v = cell[vi], placed = voices[vi] ?? [];
      const later = voiceTicks(v) > t0 + EPS;
      // senza contenuto da spostare non si riempie nulla: il tempo vuoto in coda non serve e farebbe solo eccesso
      if (!placed.length && !later) continue;
      const gap = t0 - voiceTicks(v);
      if (gap > EPS) v.push(...empties(gap));
      const { beats, extent } = layout(placed);
      const block = [...beats, ...(later && span - extent > EPS ? empties(span - extent) : [])];
      const idx = indexAt(v, t0);
      v.splice(idx, 0, ...block);
      if (room > EPS) consumeEmpty(v, idx + block.length, Math.min(span, room));
      if (ti === refIndex && vi === caretVoice) caret = { bar, voice: caretVoice, beat: idx + block.length };
    }
    dropOrphanTies(song, ti, bar, bar + 1);
  }
  return caret;
}

/**
 * Incolla su una selezione di contenuto: prima svuota esattamente la selezione, poi mette il contenuto al suo inizio.
 * Se è più corto resta tempo vuoto, senza pause inventate. Se è più lungo l'eccesso resta nella battuta e si segnala.
 * Non cancella battute né sezioni. Un blocco strutturale non entra in una selezione di contenuto.
 * `current` è la traccia del cursore per l'ambito; `voice` limita la sostituzione a una voce.
 */
export function replaceWithPayload(song: Song, p: Payload, sel: Selection, opts: { current?: number; voice?: number } = {}): OpResult {
  const tracks = resolveScope(song, sel.scope, opts.current ?? 0);
  const prep = prepare(song, p, sel.from.bar, tracks);
  if (!prep.ok) return prep;
  const span = prep.cuts.length - 1, chosen = sel.to.bar - sel.from.bar + 1;
  if (span > chosen) return { ok: false, diagnostics: [{ code: "too-few-measures", message: `Il contenuto occupa ${span} battute e la selezione ne copre ${chosen}: seleziona più battute, così non si scrive fuori dalla selezione` }] };
  const cleared = clearRange(song, tracks, sel.from, sel.to, opts.voice);
  if (!cleared.ok) return cleared;
  // quanto tempo svuotato segue la fetta `i`, battuta per battuta
  const room = (i: number) => {
    const b = sel.from.bar + i;
    if (b > sel.to.bar) return 0;
    const hi = b === sel.to.bar ? sel.to.tick : barTicks(song.bars[b]);
    return hi - (i ? 0 : sel.from.tick);
  };
  const ref = tracks[0];
  const voice = opts.voice ?? 0;
  const caret = place(song, prep, sel.from.bar, sel.from.tick, voice, ref, room, opts.voice) ?? { bar: sel.from.bar, voice, beat: 0 };
  return { ok: true, caret, diagnostics: [...prep.diagnostics, ...overflowIn(song, sel.from.bar, sel.from.bar + prep.cuts.length - 2, tracks)] };
}

/** Le costruzioni di flusso: da un inizio di ripetizione (o dall'inizio della sezione) alla chiusura, con i finali che la seguono subito. */
function constructs(song: Song): { from: number; to: number }[] {
  const bars = song.bars, out: { from: number; to: number }[] = [];
  bars.forEach((b, i) => {
    if (!b.repeatEnd) return;
    let from = i;
    while (from > 0 && !bars[from].repeatStart && !bars[from].section) from--;
    let to = i;
    while (bars[to + 1]?.ending) to++;
    out.push({ from, to });
  });
  return out;
}

/**
 * Allarga le battute da `from` a `to` finché contengono per intero ogni ripetizione e ogni finale che toccano.
 * Chi copia o cancella deve mostrare l'allargamento prima di eseguire.
 */
export function expandConstruct(song: Song, from: number, to: number): { from: number; to: number; expanded: boolean } {
  const all = constructs(song);
  let a = from, z = to, again = true;
  while (again) {
    again = false;
    for (const c of all) {
      if (c.from > z || c.to < a || (a <= c.from && z >= c.to)) continue;
      a = Math.min(a, c.from); z = Math.max(z, c.to); again = true;
    }
  }
  return { from: a, to: z, expanded: a !== from || z !== to };
}

/** Vero se una sezione del brano comincia dopo la prima battuta scelta: un blocco di battute non può attraversare il confine. */
export function crossesSection(song: Song, from: number, to: number): boolean {
  for (let i = from + 1; i <= Math.min(to, song.bars.length - 1); i++) if (song.bars[i].section) return true;
  return false;
}

/** Le voci di una traccia, battuta per battuta, a partire dai movimenti copiati con i loro scostamenti. */
function cellsOf(part: Part | undefined, bars: { ts: [number, number] }[]): Beat[][][] {
  let base = 0;
  return bars.map(b => {
    const size = barTicks(b as never), voices = (part?.voices ?? []).map(v => layout(v.filter(x => x.at >= base - EPS && x.at < base + size - EPS).map(x => ({ at: x.at - base, beat: x.beat }))).beats);
    base += size;
    return voices.length ? voices : [[]];
  });
}

/**
 * Inserisce un blocco di battute strutturali dopo la battuta `after`. Le battute successive scorrono in ogni traccia del gruppo:
 * ogni traccia riceve la struttura e il suo contenuto. Un blocco con una sola traccia entra in `current`, le altre ricevono battute vuote.
 */
export function insertBlock(song: Song, p: Payload, after: number, opts: { current?: number } = {}): OpResult {
  if (p.kind !== "block") return fail("incompatible", "Solo un blocco di battute strutturali si inserisce come battute");
  if (after < 0 || after >= song.bars.length) return fail("RANGE_INVALID", "La battuta di riferimento non è nel brano");
  const all = song.tracks.map((_, i) => i);
  const targets = p.parts.length === 0 ? [] : p.parts.length === all.length ? all : p.parts.length === 1 ? [opts.current ?? 0] : null;
  if (!targets) return fail("track-count-mismatch", `Il blocco ha ${p.parts.length} tracce e il brano ${all.length}: serve una mappatura esplicita`);
  const map = mapDestination(song, p, { tracks: targets }, targets);
  if (!map.ok) return map;
  const diagnostics: Diagnostic[] = [...(p.diagnostics ?? [])];
  const parts = new Map<number, Part>();
  map.tracks.forEach((ti, k) => { const { part, diagnostics: d } = realize(p.parts[k], song.tracks[ti]); diagnostics.push(...d); parts.set(ti, part); });
  // tutto è pronto: da qui si scrive
  const at = after + 1, n = p.bars.length;
  song.bars.splice(at, 0, ...clone(p.bars));
  song.tracks.forEach((t, ti) => { t.bars.splice(at, 0, ...cellsOf(parts.get(ti), p.bars)); dropOrphanTies(song, ti, at, at + n); });
  return { ok: true, caret: { bar: at, voice: 0, beat: 0 }, diagnostics: [...diagnostics, ...overflow(song).filter(d => d.bar !== undefined && d.bar >= at && d.bar < at + n)] };
}

/** Duplica le battute strutturali da `from` a `to` subito dopo `to`. Allarga alle costruzioni di flusso e non attraversa mai una sezione. */
export function duplicateBlock(song: Song, from: number, to: number): OpResult {
  if (from < 0 || to >= song.bars.length || from > to) return fail("RANGE_INVALID", "Le battute non sono nel brano");
  const x = expandConstruct(song, from, to);
  if (crossesSection(song, x.from, x.to)) return fail("crosses-section", "Un blocco di battute non attraversa il confine di una sezione: per più sezioni servono i comandi di sezione");
  const p = copyPayload(song, selectStructuralMeasure(x.from, x.to, { kind: "all" }), song.tracks.map((_, i) => i));
  const r = insertBlock(song, p, x.to);
  if (!r.ok || !x.expanded) return r;
  return { ...r, diagnostics: [{ code: "construct-expanded", message: `Una ripetizione si copia intera: battute ${x.from + 1}–${x.to + 1}` }, ...r.diagnostics] };
}
