// Identità stabili di battute e tracce: le modifiche degli esperimenti non possono indicare le battute per posizione,
// perché un inserimento o una cancellazione le sposterebbe.
import type { Song } from "../model";
export { ensureIds } from "../model";

/** Posizione della battuta con questa identità, -1 se non c'è. */
export const barIndex = (song: Song, id: string): number => song.bars.findIndex(b => b.id === id);
/** Posizione della traccia con questa identità, -1 se non c'è. */
export const trackIndex = (song: Song, id: string): number => song.tracks.findIndex(t => t.id === id);
