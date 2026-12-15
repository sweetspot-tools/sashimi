// Operazioni pure sul brano: modificano `song` sul posto e restituiscono l'esito. Chi le chiama le avvolge in `edit()`.
import { Diagnostic, OpResult } from "./engine";
import { figures } from "./clipboard";
import { Beat, Song, barTicks, beatTicks } from "./model";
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
