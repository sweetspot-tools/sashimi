// Da dove parte la riproduzione e dove torna quando si ferma. Il cursore di inserimento, la selezione e il punto di
// partenza restano distinti: partire o fermarsi non sposta mai il cursore di scrittura.
import type { Time } from "./selection";

export type Pos = Time;
export type Launch = { from: Pos; to: Pos | null };

/**
 * Con una selezione, `Space` parte dal suo inizio e prosegue; `Shift+Space` suona solo l'intervallo e si ferma alla sua fine.
 * Senza selezione parte dal punto di partenza. Una selezione dà solo i limiti di tempo: non mette mai le tracce in solo.
 */
export function resolveLaunch(sel: { start: Pos; end: Pos } | null, playCursor: Pos, mode: "continue" | "selectionOnly"): Launch {
  if (!sel) return { from: { ...playCursor }, to: null };
  return { from: { ...sel.start }, to: mode === "selectionOnly" ? { ...sel.end } : null };
}

/** Dove sta il cursore di inserimento, senza la corda: spostarsi su un'altra corda non cambia il punto in cui si suona. */
export const cursorKey = (c: { track: number; bar: number; voice: number; beat: number }) => `${c.track}:${c.bar}:${c.voice}:${c.beat}`;

export class Transport {
  /** La partenza in corso. */
  launch: Launch | null = null;
  private parked: { from: Pos; at: string } | null = null;

  begin(l: Launch) { this.launch = l; this.parked = null; }

  /** Fermandosi, la riproduzione torna dove era partita; il punto resta valido finché il cursore di inserimento non si sposta. */
  stop(at: string): Pos | null {
    const l = this.launch;
    this.launch = null;
    if (!l) return null;
    this.parked = { from: l.from, at };
    return l.from;
  }

  /** Il punto da cui parte `Space` senza selezione: quello della partenza precedente, finché il cursore non si è mosso. */
  playCursor(at: string, insertion: Pos): Pos {
    return this.parked && this.parked.at === at ? { ...this.parked.from } : insertion;
  }
}

export const transport = new Transport();
