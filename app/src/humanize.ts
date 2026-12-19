// Umanizzazione deterministica: scarti piccoli e ripetibili sugli attacchi e sulla forza delle note. Lo stesso contenuto
// con la stessa quantità dà sempre lo stesso risultato. Non tocca le battute, i tempi né la durata del brano.
import { Q } from "./model";
import type { PlanNote, PlayPlan } from "./perfplan";

/** Lo scarto massimo di un attacco e di una forza, con la quantità al cento per cento. */
export const MAX_SHIFT = Q / 32;
export const MAX_VEL = 0.15;

/** Un intero a 32 bit rimescolato: la stessa lista di numeri dà sempre lo stesso valore tra -1 e 1 (escluso). */
function unit(...xs: number[]): number {
  let h = 2166136261;
  for (const x of xs) { h ^= x | 0; h = Math.imul(h, 16777619); }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return ((h >>> 0) / 4294967296) * 2 - 1;
}
const textHash = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = Math.imul(h, 33) ^ s.charCodeAt(i); return h; };

/**
 * Lo scarto dell'attacco dipende da traccia e posizione: le note di una stessa traccia che partono insieme (un accordo,
 * più voci) si muovono insieme e restano simultanee. La forza dipende anche dalla nota. Le percussioni e le note già
 * suonanti all'inizio di un tratto restano ferme; il rilascio resta sulla griglia.
 */
export function humanize(plan: PlayPlan, amountPct: number, seed = ""): PlayPlan {
  const amount = Number.isFinite(amountPct) ? Math.max(0, Math.min(100, amountPct)) / 100 : 0;
  if (amount === 0) return plan;
  const salt = textHash(seed);
  const notes = plan.notes.map((n): PlanNote => {
    const vel = Math.max(0, n.vel + unit(salt, 2, n.track, n.at, n.src.voice, n.src.s) * MAX_VEL * amount);
    if (n.perc || n.reattack) return { ...n, vel };
    const end = n.at + n.len, shift = Math.round(unit(salt, 1, n.track, n.at) * MAX_SHIFT * amount);
    const at = Math.min(Math.max(0, n.at + shift), end - 1);
    return { ...n, at, len: end - at, vel };
  });
  return { ...plan, notes };
}
