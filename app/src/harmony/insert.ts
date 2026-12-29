// Scrivere dal pannello: tasti sul manico e altezze sulla tastiera diventano note al movimento del cursore. Funzioni pure: non toccano il cursore.
import { Note, Track, fretted } from "../model";

export type FretAction = "add" | "replace" | "remove";

/**
 * Il tasto cliccato sul manico: un altro tasto sulla stessa corda sostituisce, una corda libera aggiunge, il tasto già attivo toglie solo
 * quella nota. `removeActive` a falso fa del tasto già attivo una sostituzione senza effetto, come la digitazione da tastiera.
 * Le note si restituiscono dalla più grave alla più acuta nell'ordine del modello (corda più alta prima); l'ingresso non cambia.
 */
export function toggleFret(notes: Note[], s: number, f: number, removeActive = true): { notes: Note[]; action: FretAction } {
  const at = notes.find(n => n.s === s);
  if (at && at.f === f && removeActive) return { action: "remove", notes: notes.filter(n => n !== at).map(n => ({ ...n })) };
  const kept = notes.filter(n => n !== at).map(n => ({ ...n }));
  if (at) { const { tie: _tie, ...rest } = at; kept.push({ ...rest, f }); }
  else kept.push({ s, f });
  kept.sort((a, c) => c.s - a.s);
  return { action: at ? "replace" : "add", notes: kept };
}

/** Ogni posizione di corda e tasto (0..24) che dà l'altezza, tra le corde non in `used`, la più vicina alla mano per prima. */
export function alternatives(t: Track, midi: number, used: number[], near = 3): { s: number; f: number }[] {
  const free = t.strings.map((_, s) => s).filter(s => !used.includes(s));
  if (!fretted(t)) return free.length ? [{ s: free[0], f: midi }] : [];
  return free
    .map(s => ({ s, f: midi - t.strings[s] - t.capo }))
    .filter(p => p.f >= 0 && p.f <= 24)
    .sort((a, c) => Math.abs(a.f - near) - Math.abs(c.f - near) || a.s - c.s);
}
