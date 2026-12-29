// Che cosa si manda all'assistente e che cosa può modificare: due scelte indipendenti, entrambe viste dall'utente prima di Invia.
import { Song, Track } from "../model";

export type TimeChoice = "selection" | "measure" | "section" | "song";
export interface BarRange { from: number; to: number } // battute, estremi inclusi
export interface Position { bar: number; anchor: number | null; section: BarRange }
export interface Scope { time: TimeChoice; read: BarRange; tracks: number[] }
export interface Target { range: BarRange; tracks: number[]; newTrack?: { kind: Track["kind"]; name: string; range: BarRange } }

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/** La battuta o le battute che una scelta di tempo indica, dentro il brano. */
export function rangeFor(song: Song, pos: Position, time: TimeChoice): BarRange {
  const last = Math.max(0, song.bars.length - 1), bar = clamp(pos.bar, 0, last);
  if (time === "song") return { from: 0, to: last };
  if (time === "measure") return { from: bar, to: bar };
  if (time === "section") return { from: clamp(pos.section.from, 0, last), to: clamp(pos.section.to, 0, last) };
  if (pos.anchor === null) return { from: bar, to: bar };
  const a = clamp(pos.anchor, 0, last);
  return { from: Math.min(a, bar), to: Math.max(a, bar) };
}

/** La scelta di partenza: una selezione attiva vale Selezione, un cursore da solo vale la sezione corrente. Tutte le tracce, o quelle che la conversazione ha tenuto. */
export function defaultScope(song: Song, pos: Position, trackOrder?: number[]): Scope {
  const all = song.tracks.map((_, i) => i);
  const tracks = trackOrder ? trackOrder.filter(i => i >= 0 && i < song.tracks.length) : all;
  const time: TimeChoice = pos.anchor !== null ? "selection" : "section";
  return { time, read: rangeFor(song, pos, time), tracks };
}

/**
 * Ciò che l'assistente può modificare all'inizio: la selezione se c'è, altrimenti la battuta o la sezione. Non dipende da quanto si legge:
 * leggere tutto il brano non allarga il bersaglio. Le tracce del bersaglio sono quelle scelte, ma mai fuori da quelle lette.
 */
export function initialTarget(scope: Scope, pos: Position, selTracks?: number[]): Target {
  let range: BarRange;
  if (pos.anchor !== null) range = { from: Math.min(pos.anchor, pos.bar), to: Math.max(pos.anchor, pos.bar) };
  else if (scope.time === "measure") range = { from: pos.bar, to: pos.bar };
  else range = { ...pos.section };
  const tracks = selTracks ? selTracks.filter(t => scope.tracks.includes(t)) : [...scope.tracks];
  return { range, tracks };
}

/** Cambia solo ciò che si legge; il bersaglio resta com'era. */
export function widenRead(target: Target, scope: Scope, time: TimeChoice, song: Song, pos: Position): { scope: Scope; target: Target } {
  return { scope: { ...scope, time, read: rangeFor(song, pos, time) }, target: structuredClone(target) };
}

/** Una traccia nuova è autorizzata solo se il riepilogo del bersaglio la nomina, con il suo tempo, dentro l'intervallo modificabile. */
export function authorizeNewTrack(t: Target): boolean {
  const n = t.newTrack;
  if (!n || !n.name.trim()) return false;
  const r = n.range;
  return Number.isInteger(r.from) && Number.isInteger(r.to) && r.from <= r.to && r.from >= t.range.from && r.to <= t.range.to;
}
