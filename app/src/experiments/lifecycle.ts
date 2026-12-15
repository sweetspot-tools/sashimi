// Vita di gruppi e alternative (Spec 004). Tutte le funzioni sono pure: restituiscono un nuovo `Experiments` e non toccano l'argomento.
// Le modifiche di ogni alternativa sono sempre riferite alla base del gruppo: la derivazione cumulativa è memorizzata, non concatenata.
import { Song, Track, newId } from "../model";
import { snapshot } from "../snapshot";
import { apply, diff } from "./changes";
import { labelIndex, nextLabel } from "./parse";
import { extend, suggestName } from "./scope";
import type { Alternative, BarId, ChangeSet, Experiments, Group, Scope, TrackId } from "./types";

export class LifecycleError extends Error {}
const bad = (why: string): never => { throw new LifecycleError(why); };
const clone = <T>(x: T): T => structuredClone(x);

const find = (exp: Experiments, groupId: string): Group => exp.groups.find(g => g.id === groupId) ?? bad(`gruppo sconosciuto ${groupId}`);
const findAlt = (g: Group, altId: string): Alternative => g.alternatives.find(a => a.id === altId) ?? bad(`alternativa sconosciuta ${altId}`);
const withGroup = (exp: Experiments, groupId: string, fn: (g: Group) => Group): Experiments => {
  find(exp, groupId);
  return { groups: exp.groups.map(g => (g.id === groupId ? fn(g) : g)) };
};
const withAlt = (g: Group, altId: string, fn: (a: Alternative) => Alternative): Group => {
  findAlt(g, altId);
  return { ...g, alternatives: g.alternatives.map(a => (a.id === altId ? fn(a) : a)) };
};

/** Le revisioni sono etichette opache, `r1`, `r2`...: la successiva supera la più alta già in uso nel documento. */
export function nextRevision(exp: Experiments): string {
  let max = 0;
  const see = (r: string) => { const m = /^r(\d+)$/.exec(r); if (m) max = Math.max(max, +m[1]); };
  for (const g of exp.groups) { see(g.base.revision); for (const a of g.alternatives) see(a.baseRevision); }
  return `r${max + 1}`;
}

/** Un nuovo gruppo sull'ambito dato, ancora senza alternative: ne trattiene la base, cioè le battute dell'ambito con le celle di ogni traccia. */
export function createGroup(exp: Experiments, original: Song, scope: Scope, name?: string): Experiments {
  const snap = snapshot(original, null); // le battute e le celle fotografate non cambiano più: la base le condivide senza copiarle
  const from = snap.bars.findIndex(b => b.id === scope.fromBar), to = snap.bars.findIndex(b => b.id === scope.toBar);
  if (from < 0 || to < from) bad("ambito fuori dal brano");
  if (scope.tracks !== "all") for (const t of scope.tracks) if (!snap.tracks.some(x => x.id === t)) bad(`traccia sconosciuta ${t}`);
  const bars = snap.bars.slice(from, to + 1), cells: Record<BarId, Record<TrackId, Song["tracks"][number]["bars"][number]>> = {};
  bars.forEach((b, i) => { cells[b.id!] = Object.fromEntries(snap.tracks.map(t => [t.id, t.bars[from + i]])); });
  const heads = Object.fromEntries(snap.tracks.map(t => { const { bars: _b, ...head } = t; return [t.id, head as unknown as Record<string, unknown>]; }));
  const group: Group = {
    id: newId(), name: name?.trim() || suggestName(original, scope), scope: clone(scope),
    base: { revision: nextRevision(exp), bars, cells, trackOrder: snap.tracks.map(t => t.id), heads },
    alternatives: [], active: "original",
  };
  return { groups: [...exp.groups, group] };
}

/** La base del gruppo come brano: solo le battute dell'ambito, con le tracce com'erano. Le tracce tolte dall'Originale si leggono dalle proprietà trattenute. */
export function baseSong(original: Song, g: Group): Song {
  const tracks = g.base.trackOrder.map(id => {
    const head = g.base.heads?.[id] ?? (() => { const t = original.tracks.find(x => x.id === id); if (!t) return bad(`la traccia ${id} non c'è più e la base non ne ha le proprietà`); const { bars: _b, ...h } = t; return h; })();
    return { ...clone(head), id, bars: g.base.bars.map(b => clone(g.base.cells[b.id!][id])) } as unknown as Track;
  });
  return { title: original.title, artist: original.artist, bars: clone(g.base.bars), tracks };
}

/** Il brano che l'alternativa produce sulla base del gruppo. `"original"` è la base stessa. */
export function resultOf(original: Song, g: Group, altId: string | "original"): Song {
  const base = baseSong(original, g);
  return altId === "original" ? base : apply(base, findAlt(g, altId).changes);
}

/** Il blocco è di una sola alternativa: una nuova parte sempre modificabile, quindi non eredita i `frozen` delle modifiche che copia. */
function unfrozen(changes: ChangeSet): ChangeSet {
  return changes.flatMap((o): ChangeSet => {
    if (o.op !== "barProps" || !("frozen" in o.patch)) return [o];
    const { frozen: _f, ...patch } = o.patch;
    return Object.keys(patch).length ? [{ ...o, patch }] : [];
  });
}

/**
 * Una nuova alternativa nel gruppo, che diventa quella attiva. Copia ciò che si sta ascoltando: l'alternativa attiva,
 * oppure `base` se il comando ne sceglie un'altra, oppure l'Originale così com'è adesso dentro l'ambito.
 * Parte sempre modificabile: lo stato bloccato non si eredita.
 */
export function createAlternative(exp: Experiments, original: Song, groupId: string, base?: string | "original"): { exp: Experiments; id: string } {
  const g = find(exp, groupId), source = base ?? g.active;
  if (source !== "original") findAlt(g, source);
  const changes = unfrozen(source === "original" ? diff(baseSong(original, g), original, g.scope) : clone(findAlt(g, source).changes));
  const label = nextLabel(g), id = newId();
  const alt: Alternative = { id, label, source, baseRevision: g.base.revision, changes, frozen: { bars: [], sections: [] } };
  return { exp: withGroup(exp, groupId, x => ({ ...x, alternatives: [...x.alternatives, alt], active: id, issued: labelIndex(label) + 1 })), id };
}

export const setActive = (exp: Experiments, groupId: string, altId: string | "original"): Experiments =>
  withGroup(exp, groupId, g => { if (altId !== "original") findAlt(g, altId); return { ...g, active: altId }; });

/** Toglie l'alternativa e la restituisce, intera, per la cronologia. Le altre non cambiano: chi ne derivava tiene il puntatore come testo di provenienza. */
export function removeAlternativeWithRecord(exp: Experiments, groupId: string, altId: string): { exp: Experiments; removed: Alternative } {
  const removed = clone(findAlt(find(exp, groupId), altId));
  return { removed, exp: withGroup(exp, groupId, g => ({ ...g, alternatives: g.alternatives.filter(a => a.id !== altId), active: g.active === altId ? "original" : g.active })) };
}
export const removeAlternative = (exp: Experiments, groupId: string, altId: string): Experiments => removeAlternativeWithRecord(exp, groupId, altId).exp;

export function renameGroup(exp: Experiments, groupId: string, name: string): Experiments {
  const n = name.trim();
  if (!n) bad("il nome del gruppo non può essere vuoto");
  return withGroup(exp, groupId, g => ({ ...g, name: n }));
}
/** Il nome dell'alternativa è un'aggiunta all'etichetta: vuoto lo toglie. */
export function renameAlternative(exp: Experiments, groupId: string, altId: string, name: string): Experiments {
  const n = name.trim();
  return withGroup(exp, groupId, g => withAlt(g, altId, a => { const { name: _n, ...rest } = a; return n ? { ...rest, name: n } : rest; }));
}

/**
 * Allarga l'ambito di un gruppo. Le battute nuove, e le tracce nuove sulle battute già in base, hanno come base lo stato che l'Originale
 * ha adesso: mai quello di un'altra alternativa attiva. `view` è il brano in cui l'ambito si legge (di norma la vista di lavoro).
 */
export function extendGroup(exp: Experiments, original: Song, groupId: string, to: Scope, view: Song): Experiments {
  const g = find(exp, groupId);
  const { scope, added } = extend(view, g.scope, to);
  const snap = snapshot(original, null), at = new Map(snap.bars.map((b, i) => [b.id!, i]));
  for (const id of added.bars) if (!at.has(id)) bad(`la battuta ${id} non è nell'Originale: appartiene a un altro esperimento`);
  for (const t of added.tracks) if (!g.base.trackOrder.includes(t) || !snap.tracks.some(x => x.id === t)) bad(`la traccia ${t} non è nella base del gruppo`);
  const bars = [...g.base.bars], cells = { ...g.base.cells };
  for (const id of snap.bars.map(b => b.id!).filter(id => added.bars.includes(id))) { // nell'ordine dell'Originale
    const i = at.get(id)!, prev = i > 0 ? snap.bars[i - 1].id : null;
    bars.splice(prev === null ? 0 : bars.findIndex(b => b.id === prev) + 1, 0, snap.bars[i]);
    cells[id] = Object.fromEntries(snap.tracks.map(t => [t.id, t.bars[i]]));
  }
  for (const b of g.base.bars) {
    if (!added.tracks.length || !at.has(b.id!)) continue;
    cells[b.id!] = { ...cells[b.id!], ...Object.fromEntries(added.tracks.map(t => [t, snap.tracks.find(x => x.id === t)!.bars[at.get(b.id!)!]])) };
  }
  return withGroup(exp, groupId, x => ({ ...x, scope, base: { ...x.base, bars, cells } }));
}
