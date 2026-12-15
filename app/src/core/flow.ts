// Espansione di ritornelli e finali alternativi in una sequenza di misure, con numero di passata e diagnosi.
import { diag, type Diagnostic } from "./diagnostics";
import type { Id } from "./ids";
import type { Measure } from "./types";

export interface BarOccurrence { measureId: Id; index: number; pass: number; repeatDepth: number }
const profile = { strict: false };

/**
 * Espande le misure nell'ordine in cui suonano. Non modifica l'ingresso e non tronca mai in silenzio:
 * oltre `limit` occorrenze restituisce l'ordine parziale con FLOW_NONTERMINATING.
 * Un conteggio non positivo, non intero o infinito è FLOW_MALFORMED e la misura suona una volta.
 * Una chiusura senza apertura ripete dall'inizio della sezione ed è FLOW_MALFORMED.
 * Le misure che non suonano mai sono FLOW_UNREACHABLE.
 */
export function expandFlow(measures: Measure[], limit = 100000): { order: BarOccurrence[]; diagnostics: Diagnostic[] } {
  const order: BarOccurrence[] = [], diagnostics: Diagnostic[] = [], visited = new Set<number>(), flagged = new Set<number>();
  const flag = (code: "FLOW_MALFORMED" | "FLOW_UNREACHABLE" | "FLOW_NONTERMINATING", i: number) => {
    if (code !== "FLOW_UNREACHABLE" && flagged.has(i)) return;
    flagged.add(i);
    diagnostics.push(diag(code, { measureId: measures[i].id }, [measures[i].id], profile));
  };
  let start = 0, pass = 1, explicit = false, i = 0, truncated = false;
  while (i < measures.length) {
    if (order.length >= limit) { flag("FLOW_NONTERMINATING", i); truncated = true; break; }
    const m = measures[i];
    if (m.repeatStart) { if (i !== start) { start = i; pass = 1; } explicit = true; }
    if (m.ending && !m.ending.includes(pass)) { i++; continue; }
    order.push({ measureId: m.id, index: i, pass, repeatDepth: explicit ? 1 : 0 });
    visited.add(i);
    const count = m.repeatEnd, closes = count !== undefined && Number.isInteger(count) && count >= 1;
    if (count !== undefined && !closes) flag("FLOW_MALFORMED", i);
    if (closes) {
      if (!explicit) flag("FLOW_MALFORMED", i);
      if (pass < count) { pass++; i = start; continue; }
      if (!measures[i + 1]?.ending) { start = i + 1; pass = 1; explicit = false; }
    }
    i++;
  }
  if (!truncated) measures.forEach((_, k) => { if (!visited.has(k)) flag("FLOW_UNREACHABLE", k); });
  return { order, diagnostics };
}
