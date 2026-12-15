// Operazioni pure sul brano: modificano `song` sul posto e restituiscono l'esito. Chi le chiama le avvolge in `edit()`.
import { Diagnostic, OpResult } from "./engine";
import { Payload, Placed, figures, mapDestination, realize } from "./clipboard";
import { Beat, Song, barTicks, beatTicks, voiceTicks } from "./model";
import type { Pos } from "./engine";
import type { Time } from "./selection";

const EPS = 2;
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const fail = (code: string, message: string): OpResult => ({ ok: false, diagnostics: [{ code, message } as Diagnostic] });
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
  if (p.kind !== "fragment" && p.kind !== "track-measure") return fail("incompatible", "Questo contenuto non si inserisce: serve un comando strutturale");
  if (at.bar < 0 || at.bar >= song.bars.length) return fail("RANGE_INVALID", "La battuta non esiste");
  const map = mapDestination(song, p, { tracks }, tracks);
  if (!map.ok) return map;
  // ogni fetta va su una battuta che esiste già: si controlla prima di toccare qualcosa, e non nasce mai una battuta
  const cuts = [0, ...(p.bounds ?? []), Infinity];
  if (at.bar + cuts.length - 1 > song.bars.length) return fail("too-few-measures", `Il contenuto occupa ${cuts.length - 1} battute e dalla battuta ${at.bar + 1} ne restano ${song.bars.length - at.bar}: nessuna battuta viene creata, serve una battuta strutturale`);
  const refIndex = song.tracks[ref] ? ref : tracks[0];
  // si prepara tutto su copie, poi si scrive
  const diagnostics: Diagnostic[] = [];
  const plans = map.tracks.map((ti, k) => {
    const { part, diagnostics: d } = realize(p.parts[k], song.tracks[ti]);
    diagnostics.push(...d);
    return { ti, part };
  });
  let caret: Pos = { bar: at.bar, voice: at.voice, beat: at.beat + 1 };
  for (let i = 0; i + 1 < cuts.length; i++) {
    const slice = plans.map(({ ti, part }) => ({ ti, voices: part.voices.map(v => v.filter(x => x.at >= cuts[i] - EPS && x.at < cuts[i + 1] - EPS).map(x => ({ at: x.at - cuts[i], beat: x.beat }))) }));
    const c = insertSlice(song, slice, { bar: at.bar + i, voice: at.voice, beat: i ? -1 : at.beat }, refIndex);
    if (c) caret = c;
  }
  const touched = new Set(map.tracks), last = at.bar + cuts.length - 2;
  diagnostics.push(...overflow(song).filter(d => d.bar !== undefined && d.bar >= at.bar && d.bar <= last && d.track !== undefined && touched.has(d.track)));
  return { ok: true, caret, diagnostics };
}

/** Inserisce una fetta in una battuta. Restituisce dove finisce il cursore, se la traccia di riferimento ne ha una. */
function insertSlice(song: Song, slice: { ti: number; voices: Placed[][] }[], at: Pos, refIndex: number): Pos | undefined {
  const refVoice = song.tracks[refIndex].bars[at.bar][at.voice] ?? [];
  const t0 = voiceTicks(refVoice.slice(0, Math.min(refVoice.length, at.beat + 1)));
  const span = Math.max(0, ...slice.flatMap(x => x.voices.map(v => layout(v).extent)));
  let caret: Pos | undefined;
  for (const { ti, voices } of slice) {
    const cell = song.tracks[ti].bars[at.bar];
    for (let vi = 0; vi < Math.max(cell.length, voices.length); vi++) {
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
      if (ti === refIndex && vi === at.voice) caret = { bar: at.bar, voice: at.voice, beat: idx + block.length };
    }
    dropOrphanTies(song, ti, at.bar, at.bar + 1);
  }
  return caret;
}
