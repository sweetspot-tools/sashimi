// Tempo derivato: secondi di ogni occorrenza, ancora e marcatore. Il tempo non entra mai nella partitura.
import type { Diagnostic } from "./diagnostics";
import type { Occurrence, PerformancePlan } from "./compile";
import { add, cmp, sub, type Rat } from "./rational";
import { resolveTempoMap, secondsFor, secondsInSegment } from "./tempo";
import type { Id, TempoEvent } from "./types";

export interface Timed<T> { t0: number; t1: number; ref: T }
export interface MarkerOccurrence { markerId: Id; clock: number; pass: number; instancePath: Id[] }
export interface Clocked {
  occurrences: Timed<Occurrence>[]; total: number; anchors: { syncId: string; clock: number }[];
  markers: MarkerOccurrence[]; diagnostics: Diagnostic[];
}

/**
 * Assegna il tempo in secondi. Oltre l'ultimo segmento concordato il tempo prosegue al valore raggiunto,
 * così una parte che non sincronizza ha comunque un tempo. Non scrive nel piano.
 */
export function withClock(plan: PerformancePlan, tempo: TempoEvent[]): Clocked {
  const map = resolveTempoMap(plan.segments, tempo, { strict: false });
  const base: number[] = [];
  map.seconds.reduce((acc, s, k) => (base[k] = acc, acc + s), 0);
  const covered = map.seconds.reduce((x, y) => x + y, 0);
  const clock = (at: Rat): number => {
    const k = plan.segments.findIndex(g => cmp(at, g.start) >= 0 && cmp(at, add(g.start, g.len)) < 0);
    if (k >= 0) return base[k] + secondsInSegment(map, k, sub(at, plan.segments[k].start));
    const last = plan.segments[plan.segments.length - 1];
    return last ? covered + secondsFor(sub(at, add(last.start, last.len)), map.endBpm) : secondsFor(at, map.endBpm);
  };
  const occurrences = plan.occurrences.map(o => ({ t0: clock(o.start), t1: clock(add(o.start, o.len)), ref: o }));
  return {
    occurrences, total: occurrences.reduce((m, o) => Math.max(m, o.t1), 0),
    anchors: plan.anchors.map(a => ({ syncId: a.syncId, clock: clock(a.start) })),
    markers: plan.markers.map(m => ({ markerId: m.markerId, clock: clock(m.start), pass: m.pass, instancePath: m.instancePath })),
    diagnostics: map.diagnostics,
  };
}
/** Tempo dell'occorrenza scelta: la passata e il percorso di istanza che l'utente sta guardando o suonando. */
export function markerTime(c: Pick<Clocked, "markers">, markerId: Id, selected: { pass: number; instancePath: Id[] }): number | null {
  const key = (p: Id[]) => p.join("/");
  return c.markers.find(m => m.markerId === markerId && m.pass === selected.pass && key(m.instancePath) === key(selected.instancePath))?.clock ?? null;
}
