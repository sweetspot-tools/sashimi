// Il silenzio di riempimento: ciò che manca a una voce usata per arrivare alla fine della battuta. Suona come silenzio ma non è
// un segno scritto: a video si vede attenuato, non si stampa, non si esporta e non si seleziona. Un comando lo trasforma in pause vere.
import { type Beat, type Song, Q, voiceTicks } from "./model";
import { occLen } from "./perfplan";

export interface Fill { at: number; len: number }

/** Quanto manca alla voce `voice` di `voices` per arrivare a `cap`. Niente per una voce che non c'è, vuota, o già piena o oltre. */
export function fillIn(voices: Beat[][], voice: number, cap: number): Fill | null {
  const v = voices[voice];
  if (!v?.length) return null;
  const at = voiceTicks(v);
  return at < cap ? { at, len: cap - at } : null;
}

/** Il riempimento di una voce della battuta `bar` della traccia `track`, lunga quanto la battuta suona. */
export function fillOf(song: Song, track: number, bar: number, voice: number): Fill | null {
  const voices = song.tracks[track]?.bars[bar];
  return voices && song.bars[bar] ? fillIn(voices, voice, occLen(song, bar)) : null;
}

const DURATIONS = [1, 2, 4, 8, 16, 32, 64] as const;

/**
 * Scrive il riempimento come pause vere, le più lunghe che cadono sul loro tempo. Vero se la voce è piena dopo; se resta un tratto che nessuna
 * pausa scritta sa riempire (dopo un gruppo irregolare, per esempio) quel resto rimane un riempimento e si scrive solo ciò che si può.
 */
export function convertFillToRests(song: Song, track: number, bar: number, voice: number): boolean {
  const gap = fillOf(song, track, bar, voice);
  if (!gap) return false;
  const rests: Beat[] = [];
  let at = gap.at, left = gap.len;
  for (;;) {
    const d = DURATIONS.find(x => (4 * Q) / x <= left && at % ((4 * Q) / x) === 0);
    if (d === undefined) break;
    rests.push({ d, notes: [] });
    at += (4 * Q) / d; left -= (4 * Q) / d;
  }
  song.tracks[track].bars[bar][voice].push(...rests);
  return left === 0;
}
