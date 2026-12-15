// Fusione semantica a tre vie (Spec 004, Consolidation e Update from Original): base, risultato dell'alternativa, Originale corrente.
// Si lavora sulle modifiche, per identità e per campo: ciò che le due parti non toccano insieme si combina, il resto è un conflitto
// che non si risolve mai da solo. È il prototipo del consolidamento strutturale che la Spec chiede prima di fissare la meccanica.
import type { Song } from "../model";
import { ChangeError, apply, diff, eq } from "./changes";
import { baseSong, nextRevision, resultOf } from "./lifecycle";
import type { BarId, Experiments, Group, Op, Scope, TrackId } from "./types";

export interface Conflict { kind: "cell" | "barProps" | "trackProps" | "structure"; bar?: BarId; track?: TrackId; base: unknown; ours: unknown; theirs: unknown }

interface Item { key: string; kind: Conflict["kind"]; bar?: BarId; track?: TrackId; field?: string; op: Op; value: unknown }

/** Le modifiche a pezzi atomici: una cella, un campo di battuta, un campo di traccia, un inserimento, una cancellazione. */
function items(ops: Op[]): Item[] {
  const out: Item[] = [];
  for (const op of ops) {
    switch (op.op) {
      case "cell": out.push({ key: `cell|${op.bar}|${op.track}`, kind: "cell", bar: op.bar, track: op.track, op, value: op.cell }); break;
      case "barProps": for (const [f, v] of Object.entries(op.patch)) out.push({ key: `bp|${op.bar}|${f}`, kind: "barProps", bar: op.bar, field: f, op: { op: "barProps", bar: op.bar, patch: { [f]: v } }, value: v }); break;
      case "trackProps": for (const [f, v] of Object.entries(op.patch)) out.push({ key: `tp|${op.track}|${f}`, kind: "trackProps", track: op.track, field: f, op: { op: "trackProps", track: op.track, patch: { [f]: v } }, value: v }); break;
      case "insertBar": out.push({ key: `ins|${op.bar.id}`, kind: "structure", bar: op.bar.id, op, value: op.bar }); break;
      case "deleteBar": out.push({ key: `del|${op.bar}`, kind: "structure", bar: op.bar, op, value: "deleted" }); break;
    }
  }
  return out;
}

const edits = (list: Item[], bar: BarId) => list.filter(i => i.bar === bar && (i.kind === "cell" || i.kind === "barProps"));
const reshapes = (list: Item[], bar: BarId) => list.some(i => i.key === `bp|${bar}|ts`);

/**
 * `merged` è l'Originale corrente con le modifiche dell'alternativa dove non confliggono. Un conflitto lascia la parte dell'Originale
 * finché `resolve` non sceglie. `replaced` sono le modifiche dell'Originale che l'alternativa sovrascriverebbe se vincesse ovunque.
 */
export function threeWay(base: Song, result: Song, current: Song, scope: Scope, resolve?: (c: Conflict) => "alternative" | "original"): { merged: Song; conflicts: Conflict[]; replaced: Conflict[] } {
  const ours = items(diff(base, result, scope)), theirs = items(diff(base, current, scope));
  const theirByKey = new Map(theirs.map(i => [i.key, i]));
  const baseValue = (i: Item): unknown => {
    const bi = base.bars.findIndex(b => b.id === i.bar);
    if (i.kind === "cell") return base.tracks.find(t => t.id === i.track)?.bars[bi];
    if (i.kind === "barProps") return (base.bars[bi] as unknown as Record<string, unknown>)?.[i.field!] ?? null;
    if (i.kind === "trackProps") return (base.tracks.find(t => t.id === i.track) as unknown as Record<string, unknown>)?.[i.field!] ?? null;
    return undefined;
  };

  const conflicts: { c: Conflict; mine: string[]; reinsert?: BarId }[] = [], seen = new Set<string>(), agreed = new Set<string>();
  const structure = (bar: BarId, mine: Item[], theirsValue: unknown, reinsert?: BarId) => {
    if (seen.has(`s|${bar}`)) return;
    seen.add(`s|${bar}`);
    conflicts.push({ c: { kind: "structure", bar, base: undefined, ours: mine.length === 1 ? mine[0].value : mine.map(i => i.value), theirs: theirsValue }, mine: mine.map(i => i.key), reinsert });
  };
  for (const o of ours) {
    const t = theirByKey.get(o.key);
    if (t) {
      if (eq(o.value, t.value)) agreed.add(o.key);
      else if (!seen.has(o.key)) { seen.add(o.key); conflicts.push({ c: { kind: o.kind, bar: o.bar, track: o.track, base: baseValue(o), ours: o.value, theirs: t.value }, mine: [o.key] }); }
      continue;
    }
    if (o.bar === undefined) continue;
    if (o.op.op === "insertBar" && o.op.after && theirByKey.has(`del|${o.op.after}`)) { // la battuta dopo cui l'alternativa inserisce non c'è più nell'Originale
      const chain = [o]; // e con lei ciò che l'alternativa inserisce dopo di lei
      for (const x of ours) { const after = x.op.op === "insertBar" ? x.op.after : null; if (after && chain.some(c => c.bar === after) && !chain.includes(x)) chain.push(x); }
      structure(o.bar, chain, "deleted");
      continue;
    }
    if ((o.kind === "cell" || o.kind === "barProps") && theirByKey.has(`del|${o.bar}`)) structure(o.bar, edits(ours, o.bar), "deleted", o.bar);
    else if (o.key.startsWith("del|")) { const hit = edits(theirs, o.bar); if (hit.length) structure(o.bar, [o], hit.length === 1 ? hit[0].value : hit.map(i => i.value)); }
    else if (o.kind === "cell" && reshapes(theirs, o.bar)) structure(o.bar, edits(ours, o.bar), "meter");
    else if (o.key === `bp|${o.bar}|ts` && theirs.some(i => i.kind === "cell" && i.bar === o.bar)) structure(o.bar, edits(ours, o.bar), "cells");
  }

  // quali parti dell'alternativa si applicano: chi non confligge, e chi vince la scelta
  const skip = new Set<string>(agreed), back: BarId[] = [];
  for (const { c, mine, reinsert } of conflicts) {
    const choice = resolve?.(c) ?? "original";
    if (choice === "alternative") { if (reinsert) back.push(reinsert); }
    else for (const k of mine) skip.add(k);
  }
  const ops: Op[] = [];
  for (const bar of back) { // la battuta tolta dall'Originale torna, com'è nel risultato dell'alternativa, dopo la sua precedente ancora presente
    const i = result.bars.findIndex(b => b.id === bar);
    let after: BarId | null = null;
    for (let k = i - 1; k >= 0 && after === null; k--) if (current.bars.some(b => b.id === result.bars[k].id)) after = result.bars[k].id!;
    ops.push({ op: "insertBar", after, bar: structuredClone(result.bars[i]), cells: Object.fromEntries(current.tracks.map(t => [t.id, structuredClone(result.tracks.find(x => x.id === t.id)?.bars[i] ?? [[]])])) });
  }
  const mine = new Set(ours.flatMap(i => (i.op.op === "insertBar" ? [i.op.bar.id!] : [])));
  /** L'ancora di un inserimento, se l'Originale l'ha tolta: la battuta precedente che c'è ancora, nell'ordine del risultato dell'alternativa. */
  const survivor = (id: BarId): BarId | null => {
    const at = result.bars.findIndex(b => b.id === id);
    for (let k = at - 1; k >= 0; k--) if (current.bars.some(b => b.id === result.bars[k].id)) return result.bars[k].id!;
    // nessuna precedente dentro l'ambito: si inserisce davanti alla prima successiva che c'è ancora
    for (let k = at + 1; k < result.bars.length; k++) {
      const i = current.bars.findIndex(b => b.id === result.bars[k].id);
      if (i >= 0) return i === 0 ? null : current.bars[i - 1].id!;
    }
    return null;
  };
  for (const o of ours) {
    if (skip.has(o.key)) continue;
    const op = o.op;
    ops.push(op.op === "insertBar" && op.after && !mine.has(op.after) && !current.bars.some(b => b.id === op.after) ? { ...op, after: survivor(op.after) } : op);
  }
  // le modifiche di campo della stessa battuta tornano insieme: `apply` le somma
  const merged = apply(current, ops, true);
  const list = conflicts.map(x => x.c);
  return { merged, conflicts: list, replaced: list.map(c => ({ ...c })) };
}

/** L'Originale è cambiato dentro l'ambito rispetto alla base del gruppo? Se sì un'alternativa può dirsi basata su un Originale più vecchio. */
export function originalChanged(original: Song, g: Group): boolean {
  try { return diff(baseSong(original, g), original, g.scope).length > 0; }
  catch (e) { if (e instanceof ChangeError) return true; throw e; }
}

/**
 * Aggiorna un'alternativa all'Originale di adesso: ne tiene le modifiche, vi somma quelle dell'Originale dentro l'ambito.
 * Con conflitti e senza `resolve` non cambia nulla e li restituisce. La base del gruppo non si sposta: le altre alternative restano come sono.
 */
export function updateFromOriginal(exp: Experiments, original: Song, groupId: string, altId: string, resolve?: (c: Conflict) => "alternative" | "original"): Experiments | { conflicts: Conflict[] } {
  const g = exp.groups.find(x => x.id === groupId);
  if (!g) throw new ChangeError(`gruppo sconosciuto ${groupId}`);
  if (!g.alternatives.some(a => a.id === altId)) throw new ChangeError(`alternativa sconosciuta ${altId}`);
  const base = baseSong(original, g), result = resultOf(original, g, altId);
  const probe = threeWay(base, result, original, g.scope);
  if (probe.conflicts.length && !resolve) return { conflicts: probe.conflicts };
  const tw = resolve ? threeWay(base, result, original, g.scope, resolve) : probe;
  const changes = diff(base, tw.merged, g.scope), revision = nextRevision(exp);
  return { groups: exp.groups.map(x => (x === g ? { ...x, alternatives: x.alternatives.map(a => (a.id === altId ? { ...a, changes, baseRevision: revision } : a)) } : x)) };
}
