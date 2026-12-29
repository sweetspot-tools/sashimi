// Ciò che si ascolta nella revisione: l'Originale com'è, o l'anteprima con solo i cambiamenti scelti. Non tocca mai il brano aperto.
import { Song } from "../model";
import { Conflict, Expansion, plan } from "./apply";
import { Preview, closure } from "./preview";

/**
 * `base` è il brano di adesso. L'anteprima si ascolta com'atterrerebbe su di esso: i cambiamenti scelti, senza quelli in conflitto.
 * Senza un'anteprima, o scegliendo l'Originale, si ascolta `base` così com'è.
 */
export function auditionSource(base: Song, p: Preview | null, picked: string[], which: "original" | "preview"): Song {
  if (which === "original" || !p) return base;
  return plan(p, picked, base).result;
}

/** Il nuovo elenco dei cambiamenti scelti dopo un clic: scegliere porta con sé ciò che richiede, togliere toglie ciò che ne dipende. */
export function togglePick(p: Preview, picked: string[], id: string): string[] {
  if (!p.changes.some(c => c.id === id)) return picked;
  if (!picked.includes(id)) return closure(p, [...picked, id]);
  const gone = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const c of p.changes) if (!gone.has(c.id) && c.needs.some(n => gone.has(n))) { gone.add(c.id); grew = true; }
  }
  return closure(p, picked.filter(x => !gone.has(x)));
}

/** Un conflitto a parole, per la traccia e la battuta che l'utente conosce. */
export function conflictText(c: Conflict, trackNames: string[], refs: Record<string, number>): string {
  const name = refs[c.track] !== undefined ? (trackNames[refs[c.track]] ?? c.track) : "traccia nuova";
  switch (c.kind) {
    case "linked": return `${name}, battuta ${c.bar + 1}: le occorrenze collegate hanno proposte diverse`;
    case "structure": return "Le sezioni del brano sono cambiate dopo la proposta";
    case "track-missing": return `${name}: la traccia non c'è più`;
    case "removed": return `${name}, battuta ${c.bar + 1}: non c'è più`;
    case "frozen": return `${name}, battuta ${c.bar + 1}: la sezione è bloccata`;
    default: return `${name}, battuta ${c.bar + 1}: è cambiata dopo la proposta`;
  }
}

export const expansionText = (e: Expansion): string =>
  `${e.name ? `La sezione «${e.name}»` : "Una sezione senza nome"} ha ${e.occurrences} occorrenze collegate: la modifica si riporta su tutte`;

/** Dove si trovano le occorrenze toccate da uno spostamento di sezione, a parole. */
export function occurrencesText(list: { name?: string; link?: string; from: number; to: number }[]): string {
  if (!list.length) return "";
  const at = list.map(o => (o.from === o.to ? `${o.from + 1}` : `${o.from + 1}-${o.to + 1}`));
  const first = list[0], who = first.name ? `«${first.name}»` : "la sezione";
  return list.length > 1 ? `${who} compare ${list.length} volte (battute ${at.join(", ")}): si sposta solo quella indicata` : `${who}, battute ${at[0]}`;
}
