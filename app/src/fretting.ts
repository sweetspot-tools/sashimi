// Il modo in cui un'altezza trova corda e tasto, in un posto solo e senza stato: l'editor e l'assistente lo usano allo stesso modo.
import { Track, fretted, placeMidi } from "./model";

/** Vincoli che l'autore ha voluto: una corda, un tasto, o tutti e due. */
export interface Fixed { s?: number; f?: number }
export type Realized = { s: number; f: number } | { error: "unreachable" | "string-taken" | "constraint-impossible" };

const MAX_FRET = 24;

/**
 * Trova corda e tasto per un'altezza MIDI. Senza vincoli vale la scelta ordinaria dell'editor (la corda libera più vicina a `near`).
 * Con una corda o un tasto fissati si rispetta quello, e se non dà l'altezza chiesta è un errore: non si cambia mai la nota.
 * Tastiera e batteria non hanno corde vere: il numero scritto è l'altezza.
 */
export function realize(t: Track, midi: number, used: number[], near: number, fixed: Fixed = {}): Realized {
  if (!fretted(t)) {
    if (fixed.f !== undefined && fixed.f !== midi) return { error: "constraint-impossible" };
    if (fixed.s !== undefined) {
      if (fixed.s < 0 || fixed.s >= t.strings.length) return { error: "constraint-impossible" };
      if (used.includes(fixed.s)) return { error: "string-taken" };
      return { s: fixed.s, f: midi };
    }
    return placeMidi(midi, t, used, near) ?? { error: "string-taken" };
  }
  const at = (s: number) => midi - t.strings[s] - t.capo;
  if (fixed.s !== undefined) {
    if (!Number.isInteger(fixed.s) || fixed.s < 0 || fixed.s >= t.strings.length) return { error: "constraint-impossible" };
    const f = at(fixed.s);
    if (f < 0 || f > MAX_FRET || (fixed.f !== undefined && fixed.f !== f)) return { error: "constraint-impossible" };
    return used.includes(fixed.s) ? { error: "string-taken" } : { s: fixed.s, f };
  }
  if (fixed.f !== undefined) {
    const hits = t.strings.map((_, s) => s).filter(s => at(s) === fixed.f);
    if (!hits.length) return { error: "constraint-impossible" };
    const free = hits.find(s => !used.includes(s));
    return free === undefined ? { error: "string-taken" } : { s: free, f: fixed.f };
  }
  const placed = placeMidi(midi, t, used, near);
  if (placed) return placed;
  const reachable = t.strings.some((_, s) => at(s) >= 0 && at(s) <= MAX_FRET);
  return { error: reachable ? "string-taken" : "unreachable" };
}
