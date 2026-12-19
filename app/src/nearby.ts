// Che cosa c'è al cursore che riguarda un'altra scheda della barra laterale (Spec 006: "Other relevant tabs may show a discreet indicator").
// Si guarda solo la battuta del cursore, perché si chiede a ogni ridisegno.
import type { Nearby } from "./workspace";
import type { Anchor, Thread } from "./history/comments";
import { type Song, barTicks, voiceTicks } from "./model";

/** `issues` sono i problemi segnalati all'apertura del file: ogni `at` è una coppia traccia-battuta. */
export function nearby(song: Song, at: { track: number; bar: number }, issues: { at: [number, number][] }[] = []): Nearby {
  const bar = song.bars[at.bar], track = song.tracks[at.track];
  if (!bar || !track) return { hasTempo: false, hasComment: false, hasError: false };
  const cells = track.bars[at.bar] ?? [], cap = barTicks(bar);
  const rhythm = cells.some(v => v.length && voiceTicks(v) !== cap);
  const reported = issues.some(i => i.at.some(([t, b]) => t === at.track && b === at.bar));
  return { hasTempo: bar.tempo !== undefined, hasComment: commentsAt(song, at) > 0, hasError: rhythm || reported };
}

/** Quanti thread non risolti riguardano la battuta del cursore, la sua traccia o ciò che c'è dentro. */
export function commentsAt(song: Song, at: { track: number; bar: number }): number {
  if (!song.bars[at.bar] || !song.tracks[at.track]) return 0;
  return (song.comments?.threads ?? []).filter(t => t.state !== "resolved" && touches(t, song, at)).length;
}

function touches(t: Thread, song: Song, at: { track: number; bar: number }): boolean {
  const a: Anchor = t.anchor, bar = song.bars[at.bar];
  switch (a.kind) {
    case "bar": case "section": return bar.id === a.target;
    case "track": return song.tracks[at.track].id === a.target;
    case "beat": case "note": return (song.tracks[at.track].bars[at.bar] ?? []).some(v => v.some(b => b.id === a.target || (a.kind === "note" && b.notes.some(n => n.id === a.target))));
    case "range": {
      const from = song.bars.findIndex(x => x.id === a.from), to = song.bars.findIndex(x => x.id === a.to);
      return from >= 0 && to >= 0 && at.bar >= Math.min(from, to) && at.bar <= Math.max(from, to);
    }
    default: return false;
  }
}
