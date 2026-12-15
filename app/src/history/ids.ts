// Identità stabili di note e movimenti, e gli attrezzi che la cronologia usa per citarli.
// Battute e tracce hanno già la loro identità (`ensureIds` in model.ts): qui si ritrovano e si tolgono, non si assegnano.
import type { Beat, Song } from "../model";
export { ensureIds, newId } from "../model";

export type Id = string;

/** Copia dei movimenti senza identità, per ciò che si incolla: una copia è un'altra cosa e ne riceverà di nuove. */
export const stripIds = (beats: Beat[]): Beat[] => beats.map(b => {
  const { id: _id, notes, ...rest } = b;
  return { ...rest, notes: notes.map(n => { const { id: _n, ...r } = n; return r; }) };
});

/** Dove sta la nota con questa identità, o null. */
export function findNote(song: Song, id: Id): { track: number; bar: number; voice: number; beat: number; note: number } | null {
  for (const [track, t] of song.tracks.entries()) for (const [bar, cell] of t.bars.entries()) for (const [voice, v] of cell.entries()) for (const [beat, b] of v.entries()) {
    const note = b.notes.findIndex(n => n.id === id);
    if (note >= 0) return { track, bar, voice, beat, note };
  }
  return null;
}
