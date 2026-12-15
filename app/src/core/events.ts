// Eventi di nota di una serie di misure, con le legature risolte anche oltre la stanghetta.
import { diag, type Diagnostic } from "./diagnostics";
import type { Id } from "./ids";
import { performed } from "./measures";
import { ZERO, add, cmp, lengthOf, sub, type Rat } from "./rational";
import type { Measure, Note, Voice } from "./types";

export interface NoteEvent { noteId: Id; start: Rat; len: Rat; concert: number }
const profile = { strict: false };
const same = (a: Note, b: Note) => (a.string !== undefined && b.string !== undefined ? a.string === b.string : a.concert === b.concert);

/**
 * Un'array di eventi per misura, con posizioni locali alla misura.
 * Un evento che comincia alla fine nominale o oltre non suona. Una nota senza legatura che attraversa la stanghetta
 * suona fino alla stanghetta e viene diagnosticata. Una nota legata a una successiva diventa un solo evento prolungato.
 * Non modifica l'ingresso e non sposta mai l'inizio delle misure seguenti.
 */
export function extractEvents(measures: Measure[], voices: Voice[][]): { events: NoteEvent[][]; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [], events: NoteEvent[][] = measures.map(() => []);
  // per ogni indice di voce: eventi che finiscono dove la voce è arrivata, pronti a essere prolungati da una legatura
  const open = new Map<number, { ev: NoteEvent; note: Note }[]>();
  measures.forEach((m, mi) => {
    const cap = performed(m), here = voices[mi] ?? [];
    // una legatura non salta una misura in cui la voce non c'è
    for (const vi of [...open.keys()]) if (vi >= here.length) open.delete(vi);
    here.forEach((voice, vi) => {
      let pos: Rat = ZERO;
      for (const beat of voice.beats) {
        const len = lengthOf(beat.len), prev = open.get(vi) ?? [], next: { ev: NoteEvent; note: Note }[] = [];
        if (cmp(pos, cap) >= 0) { pos = add(pos, len); open.delete(vi); continue; }
        const crosses = cmp(add(pos, len), cap) > 0;
        for (const note of beat.notes) {
          const tied = note.tie ? prev.find(p => same(p.note, note)) : undefined;
          if (tied && !crosses) { tied.ev.len = add(tied.ev.len, len); next.push({ ev: tied.ev, note }); continue; }
          let l = len;
          if (crosses) { l = sub(cap, pos); diagnostics.push(diag("NOTE_CROSSES_BARLINE", { measureId: m.id, offset: pos }, [m.id, note.id], profile)); }
          const ev: NoteEvent = { noteId: note.id, start: pos, len: l, concert: note.concert };
          events[mi].push(ev);
          if (!crosses) next.push({ ev, note });
        }
        open.set(vi, next);
        pos = add(pos, len);
      }
      // una voce che finisce prima della fine della misura lascia una pausa: la legatura non la attraversa
      if (cmp(pos, cap) < 0) open.delete(vi);
    });
  });
  return { events, diagnostics };
}
