// Percorso di riproduzione: parti insieme fino al primo punto incompatibile, parte sola fino alla sua fine.
// Adattatore per il lettore del prototipo: l'ordine delle battute viene dal compilatore.
import { Q, barTicks, type Song } from "../model";
import { blocks } from "../sections";
import { compile, type Occurrence, type PerformancePlan } from "./compile";
import type { Diagnostic } from "./diagnostics";
import { cmp, type Rat } from "./rational";
import { fromSong } from "./fromSong";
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
export interface BarOccurrence { bar: number; start: number; dur: number; spq: number }

/**
 * Battute nell'ordine in cui suonano. L'ordine viene dal compilatore sulla partitura senza note,
 * così il calcolo resta leggero a ogni modifica. Il tempo di una battuta è quello scritto
 * sulla battuta o sull'ultima prima di lei: dopo un salto di ritornello vale ancora quello scritto.
 */
export function toOccurrences(song: Song): BarOccurrence[] {
  const score = fromSong({ ...song, tracks: [] }), plan = compile(score), list = blocks(song);
  const group = score.groups[0].id, bars: number[] = [];
  for (const o of plan.occurrences) {
    if (o.groupId !== group) continue;
    const k = score.arrangement.findIndex(i => i.id === o.instancePath[0]);
    const seg = score.sections.find(d => d.id === score.arrangement[k].defId)!.segments[group];
    const bar = list[k].from + seg.measures.findIndex(m => m.id === o.measureId);
    if (bar <= list[k].to) bars.push(bar);
  }
  let t = 0;
  return bars.map(bar => {
    let bpm = 120;
    for (let j = bar; j >= 0; j--) if (song.bars[j].tempo) { bpm = song.bars[j].tempo!; break; }
    const spq = 60 / bpm, dur = (barTicks(song.bars[bar]) / Q) * spq, o = { bar, start: t, dur, spq };
    t += dur;
    return o;
  });
}
