// Consolidamento (Spec 004): l'alternativa scelta entra nell'Originale, il suo gruppo si chiude e resta intero in una traccia di revisione.
// Tutto avviene in una sola funzione pura: chi la chiama (`runExperiment`) ne fa un solo passo annullabile.
import type { Song } from "../model";
import { blocks, setFrozen } from "../sections";
import { ChangeError } from "./changes";
import { baseSong, resultOf } from "./lifecycle";
import { originalChanged, threeWay, type Conflict } from "./merge";
import type { Alternative, Experiments, Group, RevisionRecord } from "./types";

export type { RevisionRecord } from "./types";
export type Resolve = (c: Conflict) => "alternative" | "original" | undefined;

const keyOf = (c: Conflict) => `${c.kind}|${c.bar ?? ""}|${c.track ?? ""}`;

/** Il blocco dell'alternativa passa all'Originale: le sezioni bloccate sulla loro prima battuta, le battute bloccate sulla battuta stessa. */
function carryFrozen(song: Song, a: Alternative): void {
  for (const b of blocks(song)) if (b.name && a.frozen.sections.includes(b.name)) setFrozen(song, b.from, true);
  for (const id of a.frozen.bars) { const bar = song.bars.find(x => x.id === id); if (bar) bar.frozen = true; }
}

/**
 * Applica l'alternativa all'Originale di adesso. Un conflitto lo decide `resolve`; se non risponde (`undefined`) il consolidamento
 * non avviene e si restituiscono i conflitti irrisolti. I gruppi che restano e vedono cambiare l'Originale dentro il loro ambito
 * sono segnati `olderOriginal`: la loro base non si sposta, perciò il loro risultato non cambia.
 */
export function consolidate(original: Song, exp: Experiments, groupId: string, altId: string, resolve: Resolve, author: string, now: number = Date.now()):
  { original: Song; exp: Experiments; revision: RevisionRecord } | { conflicts: Conflict[] } {
  const g = exp.groups.find(x => x.id === groupId);
  if (!g) throw new ChangeError(`gruppo sconosciuto ${groupId}`);
  const alt = g.alternatives.find(x => x.id === altId);
  if (!alt) throw new ChangeError(`alternativa sconosciuta ${altId}`);

  const base = baseSong(original, g), result = resultOf(original, g, altId);
  const probe = threeWay(base, result, original, g.scope);
  const choice = new Map<string, "alternative" | "original">(), open: Conflict[] = [];
  for (const c of probe.conflicts) { const r = resolve(c); if (r) choice.set(keyOf(c), r); else open.push(c); }
  if (open.length) return { conflicts: open };

  const merged = probe.conflicts.length ? threeWay(base, result, original, g.scope, c => choice.get(keyOf(c)) ?? "original").merged : probe.merged;
  carryFrozen(merged, alt);

  const closed = structuredClone(g) as Group;
  const groups = exp.groups.filter(x => x !== g).map(x => (!x.olderOriginal && originalChanged(merged, x) ? { ...x, olderOriginal: true } : x));
  const revision: RevisionRecord = { name: `${g.name} ${alt.label}${alt.name ? ` ${alt.name}` : ""}`, groupId, altId, label: alt.label, closedGroup: closed, author, at: now };
  return { original: merged, exp: { groups }, revision };
}

/** "Applica senza consolidare": l'alternativa diventa quella attiva. Non riceve l'Originale, quindi non può cambiarlo. */
export function applyWithoutConsolidating(exp: Experiments, groupId: string, altId: string): Experiments {
  const g = exp.groups.find(x => x.id === groupId);
  if (!g) throw new ChangeError(`gruppo sconosciuto ${groupId}`);
  if (altId !== "original" && !g.alternatives.some(a => a.id === altId)) throw new ChangeError(`alternativa sconosciuta ${altId}`);
  return g.active === altId ? exp : { groups: exp.groups.map(x => (x === g ? { ...x, active: altId } : x)) };
}
