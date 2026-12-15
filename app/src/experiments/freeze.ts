// Blocco per alternativa (Spec 004, Freezing). Non esiste uno stato "Blocca esperimento": il blocco è di una sola alternativa,
// perché alternative diverse possono avere misure e sezioni diverse, e una nuova alternativa nasce sempre modificabile.
import type { Song } from "../model";
import { blocks } from "../sections";
import type { Alternative, BarId, Experiments, Group } from "./types";

export type Permission = "view" | "comment" | "edit" | "owner";
export const canFreeze = (p: Permission) => p === "edit" || p === "owner";
export class FreezeError extends Error {}
const bad = (why: string): never => { throw new FreezeError(why); };

function target(exp: Experiments, groupId: string, altId: string): { g: Group; a: Alternative } {
  const g = exp.groups.find(x => x.id === groupId) ?? bad(`gruppo sconosciuto ${groupId}`);
  return { g, a: g.alternatives.find(x => x.id === altId) ?? bad(`alternativa sconosciuta ${altId}`) };
}
/** Le battute che l'alternativa conosce: quelle della base del gruppo e quelle che inserisce. */
const known = (g: Group, a: Alternative) => new Set<BarId>([...g.base.bars.map(b => b.id!), ...a.changes.flatMap(o => (o.op === "insertBar" ? [o.bar.id!] : []))]);
const change = (exp: Experiments, g: Group, a: Alternative, frozen: Alternative["frozen"]): Experiments =>
  ({ groups: exp.groups.map(x => (x === g ? { ...x, alternatives: x.alternatives.map(y => (y === a ? { ...y, frozen } : y)) } : x)) });
const need = (p: Permission) => { if (!canFreeze(p)) bad("Per bloccare o sbloccare serve il permesso di modifica"); };

function toggle<K extends "bars" | "sections">(exp: Experiments, groupId: string, altId: string, what: K, items: string[], on: boolean, perm: Permission, check?: (g: Group, a: Alternative) => void): Experiments {
  need(perm);
  const { g, a } = target(exp, groupId, altId);
  if (on) check?.(g, a);
  const now = a.frozen[what], next = on ? [...now, ...items.filter((x, i) => !now.includes(x) && items.indexOf(x) === i)] : now.filter(x => !items.includes(x));
  return next.length === now.length ? exp : change(exp, g, a, { ...a.frozen, [what]: next });
}

export const freezeBars = (exp: Experiments, groupId: string, altId: string, bars: BarId[], perm: Permission): Experiments =>
  toggle(exp, groupId, altId, "bars", bars, true, perm, (g, a) => { const ok = known(g, a); for (const b of bars) if (!ok.has(b)) bad(`battuta sconosciuta ${b}`); });
export const unfreezeBars = (exp: Experiments, groupId: string, altId: string, bars: BarId[], perm: Permission): Experiments =>
  toggle(exp, groupId, altId, "bars", bars, false, perm);
export const freezeSections = (exp: Experiments, groupId: string, altId: string, names: string[], perm: Permission): Experiments =>
  toggle(exp, groupId, altId, "sections", names, true, perm);
export const unfreezeSections = (exp: Experiments, groupId: string, altId: string, names: string[], perm: Permission): Experiments =>
  toggle(exp, groupId, altId, "sections", names, false, perm);

/** La battuta è bloccata in questa alternativa? Le sezioni bloccate si leggono nella vista `view`, se data. */
export function isFrozen(exp: Experiments, groupId: string, altId: string, bar: BarId, view?: Song): boolean {
  const a = exp.groups.find(g => g.id === groupId)?.alternatives.find(x => x.id === altId);
  if (!a) return false;
  if (a.frozen.bars.includes(bar)) return true;
  if (!view || !a.frozen.sections.length) return false;
  const i = view.bars.findIndex(b => b.id === bar), b = blocks(view).find(x => i >= x.from && i <= x.to);
  return !!b?.name && a.frozen.sections.includes(b.name);
}
