// Percorso di riproduzione: parti insieme fino al primo punto incompatibile, parte sola fino alla sua fine.
// Adattatore per il lettore del prototipo: l'ordine delle battute viene dal compilatore.
import { Q, barTicks, type Song } from "../model";
import { type Occurrence, type PerformancePlan } from "./compile";
import { expandFlow } from "./flow";
import type { Diagnostic } from "./diagnostics";
import { cmp, type Rat } from "./rational";
import type { Id, Measure } from "./types";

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
export interface BarOccurrence { bar: number; start: number; dur: number; spq: number; /** Il giro del ritornello in cui suona, da 1. */ pass: number }

/**
 * Battute nell'ordine in cui suonano. Il prototipo ha una sola griglia di battute: un ritornello può
 * cominciare in una sezione e finire in un'altra, quindi il flusso si espande su tutta la canzone.
 * Il tempo di una battuta è quello scritto sulla battuta o sull'ultima prima di lei: dopo un salto
 * di ritornello vale ancora quello scritto.
 */
export function toOccurrences(song: Song): BarOccurrence[] {
  const measures: Measure[] = song.bars.map((b, i) => ({
    id: `bar${i}` as Id, ts: [...b.ts], kind: "ordinary",
    ...(b.repeatStart ? { repeatStart: true } : {}), ...(b.repeatEnd ? { repeatEnd: b.repeatEnd } : {}), ...(b.ending ? { ending: [...b.ending] } : {}),
  }));
  let t = 0;
  return expandFlow(measures).order.map(({ index: bar, pass }) => {
    let bpm = 120;
    for (let j = bar; j >= 0; j--) if (song.bars[j].tempo) { bpm = song.bars[j].tempo!; break; }
    const spq = 60 / bpm, dur = (barTicks(song.bars[bar]) / Q) * spq, o = { bar, start: t, dur, spq, pass };
    t += dur;
    return o;
  });
}
