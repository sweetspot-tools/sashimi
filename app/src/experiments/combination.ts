// Combinazione attiva condivisa (Spec 004). Qui c'è solo la logica del documento: il salvataggio `.score` e Git (Spec 003 e 005)
// non esistono ancora nel prototipo. Cambiare la combinazione è un commit tecnico nascosto, non una revisione musicale.
import type { Song } from "../model";
import type { Experiments } from "./types";
import { activeCombination, conflicts } from "./view";

export class CombinationError extends Error {}

export interface TechnicalCommit { kind: "active-combination"; combination: Record<string, string>; author: string; at: number; hidden: true; countsAsMusicalRevision: false }
export interface Clash { groupId: string; why: string }

/** `conflicts` non legge l'Originale: l'incompatibilità si vede dalle modifiche delle alternative. */
const NONE: Song = { title: "", artist: "", bars: [], tracks: [] };

/** Le attive che non possono stare insieme. Vuoto se la combinazione è praticabile. */
function clashes(exp: Experiments): Clash[] {
  const out: Clash[] = [], seen = new Set<string>();
  for (const g of exp.groups) {
    if (g.active === "original") continue;
    for (const c of conflicts(NONE, exp, { groupId: g.id, altId: g.active })) {
      const key = [g.id, c.groupId].sort().join("|");
      if (!seen.has(key)) { seen.add(key); out.push({ groupId: g.id, why: c.why }); }
    }
  }
  return out;
}
const exists = (exp: Experiments, groupId: string, altId: string) => {
  const g = exp.groups.find(x => x.id === groupId);
  return !!g && (altId === "original" || g.alternatives.some(a => a.id === altId));
};
/** `exp` con le alternative attive date; i gruppi non nominati restano come sono. Gli stessi oggetti se nulla cambia. */
function withActive(exp: Experiments, next: Record<string, string>): Experiments {
  const groups = exp.groups.map(g => (g.id in next && next[g.id] !== g.active ? { ...g, active: next[g.id] } : g));
  return groups.every((g, i) => g === exp.groups[i]) ? exp : { groups };
}

/**
 * Cambia solo la combinazione attiva. Contenuti di gruppi e alternative restano gli stessi oggetti.
 * Se la combinazione è già quella, restituisce `exp` com'è: chi chiama non registra nessun commit.
 */
export function changeCombination(exp: Experiments, next: Record<string, string>, author: string, now: number = Date.now()): { exp: Experiments; commit: TechnicalCommit } {
  for (const [groupId, altId] of Object.entries(next)) if (!exists(exp, groupId, altId)) throw new CombinationError(`alternativa sconosciuta ${altId} nel gruppo ${groupId}`);
  const out = withActive(exp, next), bad = clashes(out);
  if (bad.length) throw new CombinationError(`combinazione non compatibile: ${bad.map(c => c.why).join("; ")}`);
  return { exp: out, commit: { kind: "active-combination", combination: activeCombination(out), author, at: now, hidden: true, countsAsMusicalRevision: false } };
}

export type Accepted =
  | { accepted: true; exp: Experiments }
  | { accepted: false; kept: Record<string, string>; missing: { groupId: string; altId: string }[]; conflicts: Clash[] };

/**
 * Una combinazione che arriva da fuori si accetta solo se ogni sua alternativa è disponibile in locale e se sta insieme.
 * Altrimenti resta la combinazione di prima, completa in locale: mai un ripiego silenzioso sull'Originale.
 */
export function acceptCombination(current: Experiments, incoming: Record<string, string>, available: (groupId: string, altId: string) => boolean): Accepted {
  const kept = activeCombination(current), missing: { groupId: string; altId: string }[] = [];
  for (const [groupId, altId] of Object.entries(incoming)) {
    if (altId === "original") continue;
    if (!exists(current, groupId, altId) || !available(groupId, altId)) missing.push({ groupId, altId });
  }
  if (missing.length) return { accepted: false, kept, missing, conflicts: [] };
  const known = Object.fromEntries(Object.entries(incoming).filter(([groupId]) => current.groups.some(g => g.id === groupId)));
  const next = withActive(current, known), bad = clashes(next);
  return bad.length ? { accepted: false, kept, missing: [], conflicts: bad } : { accepted: true, exp: next };
}

/** JSON canonico: chiavi ordinate a ogni livello, così lo stesso stato dà sempre gli stessi byte. */
export function serialize(exp: Experiments): string {
  const sort = (v: unknown): unknown => Array.isArray(v) ? v.map(sort)
    : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sort((v as Record<string, unknown>)[k])])) : v;
  return JSON.stringify(sort(exp));
}

/**
 * La combinazione di un cambiamento remoto non sostituisce mai quella di una composizione aperta, se non con una conferma esplicita.
 * Con la conferma vale la regola di `acceptCombination`: tutto o niente. Le alternative che il remoto cita e noi non abbiamo bloccano l'integrazione.
 */
export function integrateRemote(open: Experiments, remote: Experiments, confirm: boolean): Experiments {
  if (!confirm) return open;
  const r = acceptCombination(open, activeCombination(remote), (groupId, altId) => exists(open, groupId, altId));
  return r.accepted ? r.exp : open;
}
