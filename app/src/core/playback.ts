// Percorso di riproduzione: parti insieme fino al primo punto incompatibile, parte sola fino alla sua fine.
// Adattatore per il lettore del prototipo: l'ordine delle battute viene dal compilatore.
import { Q, type Song } from "../model";
import { timeline } from "../perfplan";
import { type Occurrence, type PerformancePlan } from "./compile";
import type { Diagnostic } from "./diagnostics";
import { cmp, rat, type Rat } from "./rational";
import { secondsFor } from "./tempo";
import type { Id } from "./types";

export interface PlayRange { occurrences: Occurrence[]; stoppedAt: Rat | null; diagnostic: Diagnostic | null }

/**
 * Insieme: le occorrenze che cominciano prima del limite combinato, con la diagnosi di sincronia che lo causa.
 * Da sola: tutte le occorrenze del gruppo, fino alla sua fine, senza limite.
 */
export function playbackRange(plan: PerformancePlan, mode: "combined" | { solo: Id }): PlayRange {
  if (mode !== "combined") return { occurrences: plan.occurrences.filter(o => o.groupId === mode.solo), stoppedAt: null, diagnostic: null };
  const limit = plan.combinedLimit;
  if (!limit) return { occurrences: plan.occurrences, stoppedAt: null, diagnostic: null };
  return {
    occurrences: plan.occurrences.filter(o => cmp(o.start, limit) < 0), stoppedAt: limit,
    diagnostic: plan.diagnostics.find(d => d.code === "SYNC_MISMATCH") ?? null,
  };
}

/** Stessa forma di `audio.ts:Occurrence`: battuta scritta, inizio e durata in secondi, secondi per semiminima. */
export interface BarOccurrence {
  bar: number; start: number; dur: number; spq: number; /** Il giro del ritornello in cui suona, da 1. */ pass: number;
  /** Solo in una battuta con rampa: tempo alla fine in semiminime al minuto (`spq` resta quello dell'inizio) e durata in unità `Q`. */
  bpmEnd?: number; rampTicks?: number;
}

/** Secondi dall'inizio della battuta fino a `tick`: costanti dentro una battuta senza rampa, in forma chiusa dentro una rampa. */
export function tickSeconds(o: BarOccurrence, tick: number): number {
  if (o.bpmEnd === undefined) return (tick / Q) * o.spq;
  const bpm = 60 / o.spq;
  return secondsFor(rat(Math.round(tick), 4 * Q), bpm, bpm + ((o.bpmEnd - bpm) * tick) / o.rampTicks!);
}

/**
 * Battute nell'ordine in cui suonano, con tempi in secondi. Il prototipo ha una sola griglia di battute: un ritornello può
 * cominciare in una sezione e finire in un'altra, quindi il flusso si espande su tutta la canzone (`perfplan.ts:timeline`).
 * Il tempo di una battuta è quello scritto sulla battuta o sull'ultima prima di lei: dopo un salto
 * di ritornello vale ancora quello scritto.
 */
export function toOccurrences(song: Song): BarOccurrence[] {
  let t = 0;
  return timeline(song).occurrences.map(({ bar, pass, len, bpm, rampTo }) => {
    const spq = 60 / bpm, o: BarOccurrence = { bar, start: t, dur: 0, spq, pass, ...(rampTo !== undefined ? { bpmEnd: rampTo, rampTicks: len } : {}) };
    o.dur = rampTo === undefined ? (len / Q) * spq : tickSeconds(o, len);
    t += o.dur;
    return o;
  });
}
