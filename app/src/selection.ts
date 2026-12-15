// Selezione tipizzata: il livello musicale, l'estensione nel tempo e l'ambito di tracce sono cose separate.
// Una selezione che per caso riempie una battuta resta un intervallo: solo `selectStructuralMeasure` dà il livello "measure".
import { Beat, Song, beatTicks } from "./model";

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
export function selectStructuralMeasure(from: number, to: number, scope: TrackScope, endTick = 0): Selection {
  return { level: "measure", from: { bar: from, tick: 0 }, to: { bar: to, tick: endTick }, scope };
}

/** Gruppi irregolari di una voce: movimenti consecutivi con lo stesso rapporto, a blocchi di `tup[0]`. Intervalli in tick. */
export function tupletGroups(voice: Beat[]): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  let t = 0, run: { key: string; count: number; need: number; from: number } | null = null;
  for (const b of voice) {
    const size = beatTicks(b), key = b.tup ? JSON.stringify(b.tup) : "";
    if (!b.tup) { run = null; t += size; continue; }
    if (!run || run.key !== key || run.count === run.need) run = { key, count: 0, need: b.tup[0], from: t };
    run.count++;
    if (run.count === run.need) out.push({ from: run.from, to: t + size });
    t += size;
  }
  return out;
}

/**
 * Allarga una selezione parziale ai gruppi irregolari che taglia: un gruppo non si spezza.
 * `expanded` dice se è cambiato qualcosa, così l'interfaccia può mostrarlo prima di eseguire.
 */
export function expandAtomic(song: Song, track: number, sel: Selection, voice = 0): { sel: Selection; expanded: boolean } {
  const groups = (bar: number) => tupletGroups(song.tracks[track]?.bars[bar]?.[voice] ?? []);
  const from = { ...sel.from }, to = { ...sel.to };
  const a = groups(from.bar).find(g => g.from < from.tick && from.tick < g.to);
  if (a) from.tick = a.from;
  const z = groups(to.bar).find(g => g.from < to.tick && to.tick < g.to);
  if (z) to.tick = z.to;
  const expanded = from.tick !== sel.from.tick || to.tick !== sel.to.tick;
  return { sel: expanded ? { ...sel, from, to } : sel, expanded };
}
