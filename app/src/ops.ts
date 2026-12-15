// Operazioni pure sul brano: modificano `song` sul posto e restituiscono l'esito. Chi le chiama le avvolge in `edit()`.
import { Diagnostic, OpResult } from "./engine";
import { figures } from "./clipboard";
import { Beat, Song, barTicks, beatTicks } from "./model";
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
function dropOrphanTies(song: Song, track: number, from: number, to: number) {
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
 * Svuota l'intervallo [from, to) nelle tracce date, in tutte le voci. Non cambia mai il numero di battute né la durata.
 * Se la richiesta non è valida non tocca il brano.
 */
export function clearRange(song: Song, tracks: number[], from: Time, to: Time): OpResult {
  if (!tracks.length || tracks.some(t => !song.tracks[t])) return fail("TRACK_UNKNOWN", "La traccia non esiste");
  if (from.bar < 0 || to.bar >= song.bars.length || from.bar > to.bar || (from.bar === to.bar && from.tick > to.tick)) return fail("RANGE_INVALID", "L'intervallo non è nel brano");
  for (const t of tracks) {
    const bars = song.tracks[t].bars;
    for (let m = from.bar; m <= to.bar; m++) {
      const lo = m === from.bar ? from.tick : 0, hi = m === to.bar ? to.tick : barTicks(song.bars[m]);
      if (hi > lo) bars[m] = bars[m].map(v => clearVoice(v, lo, hi));
    }
    dropOrphanTies(song, t, from.bar, to.bar + 1);
  }
  return { ok: true, diagnostics: [] };
}
