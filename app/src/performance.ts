// Il multitraccia di esecuzione (Spec 006): ritornelli e finali espansi su un asse del tempo comune.
// Serve a guardare come suona il brano, non a scriverlo: lo stesso oggetto scritto può comparire più volte, perciò non si modifica da qui.
import type { Bar, Song } from "./model";
import { toOccurrences } from "./core/playback";

export type ViewMode = "written" | "performance";
/** Una battuta suonata: quella scritta, il giro in cui suona e dove cade sull'asse del tempo, in secondi. */
export interface PerfCell { bar: number; pass: number; start: number; dur: number }

/** Una riga di celle espanse, nell'ordine in cui suonano. */
export const performanceRows = (song: Song): PerfCell[] => toOccurrences(song).map(({ bar, pass, start, dur }) => ({ bar, pass, start, dur }));

/** Da una cella al punto scritto: la battuta con il cursore all'inizio e il giro scelto, che lo stato dice a chi scrive. */
export const editAtWritten = (cell: PerfCell): { bar: number; pass: number; cursor: { bar: number; beat: 0 } } => ({ bar: cell.bar, pass: cell.pass, cursor: { bar: cell.bar, beat: 0 } });

/** Nel multitraccia di esecuzione il contenuto musicale non si modifica. */
export const isReadOnly = (mode: ViewMode): boolean => mode === "performance";

const made = new WeakMap<Song, Song>();
/**
 * Il brano come suona: una battuta per cella, senza segni di ritornello. Le battute delle tracce sono le stesse scritte,
 * condivise per riferimento: questo brano si disegna soltanto, non si cambia. Lo stesso brano dà lo stesso risultato.
 */
export function performanceSong(song: Song): Song {
  const known = made.get(song);
  if (known) return known;
  const rows = performanceRows(song);
  const bars = rows.map(({ bar }) => { const { repeatStart: _s, repeatEnd: _e, ending: _g, ...plain } = song.bars[bar]; return plain as Bar; });
  const out: Song = { ...song, bars, tracks: song.tracks.map(t => ({ ...t, bars: rows.map(({ bar }) => t.bars[bar]) })) };
  made.set(song, out);
  return out;
}

/** La cella che suona al secondo dato: l'ultima già cominciata (prima dell'inizio la prima, dopo la fine l'ultima). Senza celle, -1. */
export function cellAt(rows: readonly PerfCell[], seconds: number): number {
  let at = rows.length ? 0 : -1;
  rows.forEach((r, i) => { if (r.start <= seconds + 1e-9) at = i; });
  return at;
}

/** La cella scelta dopo uno spostamento da tastiera: di una, senza uscire dalla riga. Senza scelta si parte da un capo. Senza celle, niente. */
export function stepCell(count: number, from: number | null, delta: number): number | null {
  if (count <= 0) return null;
  if (from === null) return delta >= 0 ? 0 : count - 1;
  return Math.min(count - 1, Math.max(0, from + delta));
}
