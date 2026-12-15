// Conflitti semantici (Spec 005, "Semantic conflicts"): si riconoscono per identità musicale, mai per riga di testo.
// Due insiemi di modifiche partono dalla stessa base, i nostri e quelli ricevuti. Le modifiche che non si toccano si uniscono da sole;
// quelle che si toccano sono conflitti, ognuno col suo tipo e con le due parti. Chi rivede sceglie una parte, costruisce un risultato
// a mano (controllato da `applyChanges`) o rimanda: ciò che si rimanda non si applica e il conflitto resta aperto.
import type { Song } from "../model";
import { applyChanges } from "./apply";
import type { Change } from "./diff";
import type { Id } from "./ids";
import type { Author } from "./revisions";

export type ConflictKind = "property" | "structure" | "section-move" | "delete-vs-edit" | "tempo" | "meter" | "repeat" | "ending";
/** Una parte: chi, la modifica che la rappresenta e tutte le sue modifiche (più d'una quando cancellare una battuta si scontra con più ritocchi). */
export interface Side { author: Author; change: Change; changes: Change[] }
export interface Conflict { id: string; kind: ConflictKind; target: Id; sides: Side[] }
export type Resolution = { pick: number } | { manual: Change[] } | { defer: true };

/** Le proprietà di battuta che hanno un tipo di conflitto loro; la struttura di sezione è un'altra famiglia. */
const BAR_KIND: Record<string, ConflictKind> = {
  tempo: "tempo", ts: "meter", repeatStart: "repeat", repeatEnd: "repeat", ending: "ending",
  section: "structure", link: "structure", apart: "structure", frozen: "structure",
};

const result = (c: Change) => JSON.stringify(c.kind === "remove" ? null : c.after ?? null);
const isRemoval = (c: Change) => c.kind === "remove" && c.field === undefined;
const ids = (v: unknown, into = new Set<string>()): Set<string> => {
  if (Array.isArray(v)) v.forEach(x => ids(x, into));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (k === "id" && typeof x === "string") into.add(x); else ids(x, into); }
  return into;
};
/** `edit` tocca ciò che `gone` toglie: la cosa stessa, qualcosa che contiene, la battuta o la traccia in cui sta. */
function touches(gone: Change, edit: Change): boolean {
  if (isRemoval(edit)) return false;
  const inside = ids(gone.before).add(gone.target);
  return inside.has(edit.target) || (edit.place?.parent !== undefined && inside.has(edit.place.parent))
    || (gone.scope === "bar" && edit.barId === gone.target) || (gone.scope === "track" && edit.trackId === gone.target);
}

export function findConflicts(local: Change[], incoming: Change[], who: { local: Author; incoming: Author } = { local: { name: "Local" }, incoming: { name: "Incoming" } }): Conflict[] {
  const out = new Map<string, Conflict>();
  const side = (author: Author, changes: Change[]): Side => ({ author, change: changes[0], changes });
  const add = (kind: ConflictKind, target: Id, field: string | undefined, l: Change[], i: Change[]) => {
    const id = `${kind}:${target}:${field ?? ""}`;
    if (!out.has(id)) out.set(id, { id, kind, target, sides: [side(who.local, l), side(who.incoming, i)] });
  };

  // the same property of the same thing, changed to different results
  const prop = (c: Change) => c.field !== undefined && c.kind !== "move";
  const byKey = new Map<string, Change>();
  for (const c of incoming) if (prop(c)) byKey.set(`${c.scope}|${c.target}|${c.field}`, c);
  for (const c of local) {
    const other = prop(c) ? byKey.get(`${c.scope}|${c.target}|${c.field}`) : undefined;
    if (!other || result(c) === result(other)) continue;
    add(c.scope === "bar" ? BAR_KIND[c.field!] ?? "property" : "property", c.target, c.field, [c], [other]);
  }

  // the same bar or track moved to different places
  const moves = new Map<string, Change>();
  for (const c of incoming) if (c.kind === "move" && (c.scope === "meta" || c.scope === "track")) moves.set(`${c.scope}|${c.target}`, c);
  for (const c of local) {
    const other = c.kind === "move" && (c.scope === "meta" || c.scope === "track") ? moves.get(`${c.scope}|${c.target}`) : undefined;
    if (!other || JSON.stringify([c.after, c.place]) === JSON.stringify([other.after, other.place])) continue;
    add(c.scope === "meta" ? "section-move" : "structure", c.target, undefined, [c], [other]);
  }

  // something removed on one side that the other side changes or adds to
  for (const [gone, edits, localGone] of [[local, incoming, true], [incoming, local, false]] as const) {
    for (const r of gone.filter(isRemoval)) {
      const hit = edits.filter(e => touches(r, e));
      if (hit.length) localGone ? add("delete-vs-edit", r.target, undefined, [r], hit) : add("delete-vs-edit", r.target, undefined, hit, [r]);
    }
  }
  return [...out.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Le modifiche che il conflitto dà al risultato. Un risultato a mano si controlla sulla base prima di essere accettato. */
export function resolve(c: Conflict, r: Resolution, base?: Song): Change[] {
  if ("defer" in r) return [];
  if ("pick" in r) {
    const s = c.sides[r.pick];
    if (!s) throw new Error(`There is no side ${r.pick} in this conflict`);
    return s.changes.slice();
  }
  if (!base) throw new Error("A manual result is checked against the base song, which was not given");
  const done = applyChanges(base, r.manual);
  if (!done.ok) throw new Error(`The manual result is refused (${done.reason}): ${done.detail}`);
  return r.manual.slice();
}

/** Ciò che le decisioni danno insieme, e i conflitti ancora aperti: quelli rimandati e quelli su cui nessuno ha deciso. */
export function settle(conflicts: Conflict[], decisions: Map<string, Resolution>, base: Song): { changes: Change[]; open: Conflict[] } {
  const changes: Change[] = [], open: Conflict[] = [];
  for (const c of conflicts) {
    const r = decisions.get(c.id);
    if (!r || "defer" in r) { open.push(c); continue; }
    changes.push(...resolve(c, r, base));
  }
  return { changes, open };
}
