// Selezione tipizzata: il livello musicale, l'estensione nel tempo e l'ambito di tracce sono cose separate.
// Una selezione che per caso riempie una battuta resta un intervallo: solo `selectStructuralMeasure` dà il livello "measure".
import type { Song } from "./model";

export type Level = "note" | "beat" | "voice" | "track-measure" | "range" | "measure" | "section" | "track" | "group" | "score";
/** Posizione in tick dall'inizio della battuta. */
export interface Time { bar: number; tick: number }
export type TrackScope = { kind: "current" } | { kind: "tracks"; tracks: number[] } | { kind: "group" } | { kind: "all" };
export interface Selection { level: Level; from: Time; to: Time; scope: TrackScope }

/** Tracce interessate. Nel prototipo c'è un solo gruppo di struttura: "group" e "all" coincidono. */
export function resolveScope(song: Song, scope: TrackScope, current: number): number[] {
  switch (scope.kind) {
    case "current": return [current];
    case "tracks": return [...scope.tracks];
    default: return song.tracks.map((_, i) => i);
  }
}

/** Scala di allargamento. "range" e "measure" ne restano fuori: non si raggiungono allargando una selezione. */
const LADDER: Level[] = ["note", "beat", "voice", "track-measure", "section", "track", "group", "score"];
/**
 * Passo successivo di allargamento. Cambia il livello e non l'estensione nel tempo: chi la applica ricalcola gli estremi.
 * Non produce mai "measure": una completezza non promuove la selezione da sola.
 */
export function escalate(sel: Selection): Selection {
  if (sel.level === "range" || sel.level === "measure") return { ...sel, level: "section" };
  const i = LADDER.indexOf(sel.level);
  return { ...sel, level: LADDER[Math.min(i + 1, LADDER.length - 1)] };
}
export function reduce(sel: Selection): Selection {
  if (sel.level === "range") return { ...sel, level: "beat" };
  if (sel.level === "measure") return { ...sel, level: "track-measure" };
  const i = LADDER.indexOf(sel.level);
  return { ...sel, level: LADDER[Math.max(i - 1, 0)] };
}

/** Le battute strutturali da `from` a `to`, per tutte le tracce dell'ambito: l'unico modo di avere il livello "measure". */
export function selectStructuralMeasure(from: number, to: number, scope: TrackScope): Selection {
  return { level: "measure", from: { bar: from, tick: 0 }, to: { bar: to, tick: 0 }, scope };
}
