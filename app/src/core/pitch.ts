// Strumento, trasposizione e diteggiatura. Funzioni pure: non modificano mai le note ricevute.
import { diag, type Diagnostic } from "./diagnostics";
import type { Note } from "./types";

export interface Instrument { tuning: number[]; capo: number; transpose: number; fretCount: number; range: [number, number] }
export interface Fingering { string: number; fret: number }
const profile = { strict: false };

/** Altezza reale di una corda a un tasto: il capotasto alza la corda a vuoto, non cambia il numero del tasto. */
export const concertOf = (i: Instrument, string: number, fret: number) => i.tuning[string] + i.capo + fret;
/** Altezza scritta: la trasposizione porta la scritta alla reale, `reale = scritta + transpose`. */
export const writtenOf = (i: Instrument, concert: number) => concert - i.transpose;

/** Tutte le posizioni che danno `concert` su corde non occupate, le più vicine a `hand` per prime. */
export function fingerings(i: Instrument, concert: number, taken: number[], hand = 0): Fingering[] {
  const out: Fingering[] = [];
  i.tuning.forEach((t, string) => {
    const fret = concert - t - i.capo;
    if (!taken.includes(string) && fret >= 0 && fret <= i.fretCount) out.push({ string, fret });
  });
  return out.sort((a, b) => Math.abs(a.fret - hand) - Math.abs(b.fret - hand) || a.string - b.string);
}

/** Una nota fuori dalla tastiera resta com'è e viene diagnosticata. */
export function checkNote(i: Instrument, note: Note): Diagnostic[] {
  const { string, fret } = note;
  if (string === undefined || fret === undefined) return [];
  const bad = string < 0 || string >= i.tuning.length || fret < 0 || fret > i.fretCount;
  return bad ? [diag("FINGERING_IMPOSSIBLE", {}, [note.id], profile)] : [];
}

/** Cambia l'altezza: propone diteggiature, la corda attuale per prima, e non sceglie mai una posizione impossibile. */
export function editPitch(i: Instrument, note: Note, concert: number): { kind: "proposals"; options: Fingering[] } | { kind: "unplayable" } {
  if (concert < i.range[0] || concert > i.range[1]) return { kind: "unplayable" };
  const options = fingerings(i, concert, [], note.fret ?? 0), at = options.findIndex(o => o.string === note.string);
  if (!options.length) return { kind: "unplayable" };
  if (at > 0) options.unshift(...options.splice(at, 1));
  return { kind: "proposals", options };
}

/**
 * Cambio di accordatura o capotasto, senza perdere note.
 * `concert` conserva l'altezza reale e sposta le posizioni, `position` conserva corda e tasto e cambia l'altezza.
 * Una nota che non si può più suonare resta dov'era ed è diagnosticata.
 */
export function retune(notes: Note[], from: Instrument, to: Instrument, keep: "concert" | "position"): { notes: Note[]; preview: { changed: number; moved: number; unplayable: number }; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [], preview = { changed: 0, moved: 0, unplayable: 0 };
  const out = notes.map((n): Note => {
    if (n.string === undefined || n.fret === undefined) return { ...n };
    if (keep === "position") {
      const concert = concertOf(to, n.string, n.fret), bad = checkNote(to, n);
      diagnostics.push(...bad); preview.unplayable += bad.length ? 1 : 0;
      if (concert !== n.concert) preview.changed++;
      return { ...n, concert, written: writtenOf(to, concert) };
    }
    const concert = concertOf(from, n.string, n.fret), options = fingerings(to, concert, [], n.fret);
    const pick = options.find(o => o.string === n.string) ?? options[0];
    if (!pick) { preview.unplayable++; diagnostics.push(diag("FINGERING_IMPOSSIBLE", {}, [n.id], profile)); return { ...n }; }
    if (pick.string !== n.string || pick.fret !== n.fret) preview.changed++;
    if (pick.string !== n.string) preview.moved++;
    return { ...n, string: pick.string, fret: pick.fret, concert, written: writtenOf(to, concert) };
  });
  return { notes: out, preview, diagnostics };
}
