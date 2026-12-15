// Costruttori per i test del prototipo: battute e brani a partire da una scrittura corta.
import { Beat, Duration, Note, Song, TRACK_COLORS, barTicks, newTrack, voiceTicks } from "./model";

/** "6/0 5/2" = corda/tasto, corde numerate da 1 (la più acuta) come le pensa un chitarrista, come `model.ts:b`. */
export function bt(d: Duration, notes = "", extra: Partial<Beat> = {}): Beat {
  const list: Note[] = notes.split(" ").filter(Boolean).map(x => { const [s, f] = x.split("/"); return { s: +s - 1, f: +f }; });
  return { d, ...extra, notes: list };
}

/** Brano di tracce elettriche in 4/4: `tracks[traccia][battuta][voce][movimento]`. Le battute sono quante ne ha la traccia più lunga. */
export function songOf(tracks: Beat[][][][]): Song {
  const n = Math.max(...tracks.map(t => t.length));
  const song: Song = {
    title: "Prova", artist: "", bars: Array.from({ length: n }, () => ({ ts: [4, 4] as [number, number], key: 0 })),
    tracks: tracks.map((bars, i) => {
      const t = newTrack("electric", `Traccia ${i + 1}`, n, TRACK_COLORS[i % TRACK_COLORS.length]);
      bars.forEach((voices, k) => { t.bars[k] = voices; });
      return t;
    }),
  };
  song.bars[0].tempo = 120;
  return song;
}

/** Durata in tick di una voce. */
export const ticks = (v: Beat[]): number => voiceTicks(v);
export { barTicks };

/** Il brano o il frammento senza identità: per confrontare contenuti che hanno la stessa musica e identità diverse. */
export const plain = <T,>(x: T): T => JSON.parse(JSON.stringify(x, (k, v) => (k === "id" ? undefined : v))) as T;
