// L'accordo scritto in vigore a un punto della partitura: dato letto, mai dedotto.
import { Song, beatTicks } from "../model";
import { Chord, parseChordSymbol } from "./chords";

export interface CursorAt { track: number; bar: number; voice: number; beat: number }

/** Dove comincia, in tick dalla battuta, il movimento `beat` della voce. */
const tickOf = (song: Song, c: CursorAt): number => {
  const v = song.tracks[c.track]?.bars[c.bar]?.[c.voice] ?? [];
  let t = 0;
  for (let i = 0; i < c.beat && i < v.length; i++) t += beatTicks(v[i]);
  return Math.round(t);
};

/**
 * L'ultima sigla scritta a o prima del cursore, sulla traccia e voce del cursore; se non ce n'è, sulla prima voce delle altre tracce,
 * ma mai una sigla che comincia dopo il cursore. Un testo che non si legge come sigla ("N.C.", o una forma che non conosciamo) chiude
 * l'accordo in vigore: non si lascia valere un accordo precedente che l'autore ha sostituito.
 */
export function chordInForce(song: Song, c: CursorAt): { chord: Chord; source: "authored" } | undefined {
  const at = tickOf(song, c);
  const find = (ti: number, vi: number) => {
    for (let b = c.bar; b >= 0; b--) {
      const v = song.tracks[ti]?.bars[b]?.[vi] ?? [];
      const starts: number[] = [];
      let t = 0;
      for (const beat of v) { starts.push(Math.round(t)); t += beatTicks(beat); }
      for (let i = v.length - 1; i >= 0; i--) {
        if (b === c.bar && starts[i] > at) continue;
        const text = v[i]?.chord;
        if (!text) continue;
        const chord = parseChordSymbol(text);
        return chord ? { chord, source: "authored" as const } : null; // null: l'autore ha scritto qualcosa che non è un accordo
      }
    }
    return undefined;
  };
  const own = find(c.track, c.voice);
  if (own !== undefined) return own ?? undefined;
  for (let ti = 0; ti < song.tracks.length; ti++) {
    if (ti === c.track) continue;
    const r = find(ti, 0);
    if (r) return r;
  }
  return undefined;
}
