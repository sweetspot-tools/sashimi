// "Salva come alternativa": il passaggio da un'anteprima a un'alternativa di esperimento (Spec 004), con la sua discendenza.
// Il flusso degli esperimenti sta dietro `ExperimentsPort`: qui si decide cosa si salva, in quale ambito, da quale base e con quali dipendenze.
import { Song } from "../model";
import { closure, Change, Preview, resultOf } from "./preview";
import { BarRange } from "./scope";

export interface ExperimentsPort {
  groups(): { id: string; scope: BarRange; tracks: number[]; alternatives: { label: string; name?: string }[] }[];
  save(g: string | null, scope: { range: BarRange; tracks: number[] }, result: Song, name: string, base?: string, previewBase?: Song): { label: string };
  /** Se c'è, il motivo per cui non si può salvare: la finestra disabilita il comando e lo mostra. */
  unavailable?: string;
}
/** Dove si salva una revisione: il gruppo e l'alternativa da cui discende, con i cambiamenti che quell'alternativa contiene. */
export interface Parent { group: string; alt: string; accepted: string[]; previews: Preview[] }
export type Saved = { label: string; accepted: string[] };
/**
 * Il perché le battute o le tracce del brano di oggi non sono più quelle da cui la proposta è nata, se è così.
 * L'ambito si salva per posizione: dopo una battuta inserita o una traccia spostata punterebbe ad altro.
 */
export function movedSince(previewBase: Song, original: Song, scope: { range: BarRange; tracks: number[] }): string | null {
  for (let b = scope.range.from; b <= scope.range.to; b++) {
    const was = previewBase.bars[b]?.id, now = original.bars[b]?.id;
    if (!was || !now || was !== now) return `la battuta ${b + 1} non è più quella della proposta`;
  }
  for (const i of scope.tracks) {
    const was = previewBase.tracks[i]?.id, now = original.tracks[i]?.id;
    if (!was || !now || was !== now) return `la traccia ${i + 1} non è più quella della proposta`;
  }
  return null;
}
export type NeedsApproval = { needs: Change[] };
export type NeedsExpansion = { expand: { range: BarRange; tracks: number[] } };

/** La porta usata finché gli esperimenti non sono collegati: non salva nulla e lo dice. */
export const unavailablePort: ExperimentsPort = {
  unavailable: "Esperimenti non ancora disponibili",
  groups: () => [],
  save: () => { throw new Error("Esperimenti non ancora disponibili"); },
};

/** Ciò che identifica un cambiamento fra anteprime diverse: la traccia, il tipo e le battute, cioè la sua etichetta. */
const key = (c: Change) => c.label;

/** I cambiamenti di `p` che compaiono nelle anteprime da cui discende (via `revises`) e che il genitore non contiene. */
export function missingDependencies(revision: Preview, parentChanges: string[], previews: Preview[] = []): Change[] {
  const byId = new Map(previews.map(p => [p.id, p])), known = new Set<string>(), seen = new Set<string>([revision.id]);
  for (let at = revision.revises ? byId.get(revision.revises) : undefined; at && !seen.has(at.id); at = at.revises ? byId.get(at.revises) : undefined) {
    seen.add(at.id);
    at.changes.forEach(c => known.add(key(c)));
  }
  const have = new Set(parentChanges);
  return revision.changes.filter(c => known.has(key(c)) && !have.has(key(c)));
}

/** Le etichette dei cambiamenti accettati: ciò che l'alternativa salvata contiene, da portare con sé per la revisione successiva. */
export function acceptedLabels(p: Preview, picked: string[]): string[] {
  const want = new Set(closure(p, picked));
  return p.changes.filter(c => want.has(c.id)).map(key);
}

/** Il brano che l'alternativa salvata mostra: solo i cambiamenti accettati, base di una revisione successiva. */
export const savedBase = (p: Preview, picked: string[]): Song => resultOf(p, picked);

/** L'ambito minimo che copre i cambiamenti scelti: le battute toccate e le tracce, quelle nuove con la posizione che avranno nel brano. */
export function scopeOf(p: Preview, picked: string[]): { range: BarRange; tracks: number[] } {
  const want = new Set(closure(p, picked)), idx = new Set<number>();
  for (const c of p.changes) if (want.has(c.id)) c.ops.forEach(i => idx.add(i));
  let from = Infinity, to = -Infinity;
  const tracks = new Set<number>(), created = new Map<string, number>();
  let next = p.base.tracks.length;
  p.candidate.ops.forEach((op, i) => {
    if (!idx.has(i)) return;
    if (op.op === "moveSection") throw new Error("Lo spostamento di sezioni non si salva come alternativa");
    if (op.op === "addTrack") { created.set(op.id, next++); return; }
    from = Math.min(from, op.from); to = Math.max(to, op.to);
    const t = created.get(op.track) ?? p.refs[op.track];
    if (t !== undefined) tracks.add(t);
  });
  for (const t of created.values()) tracks.add(t);
  if (from > to) throw new Error("Nessun cambiamento scelto");
  return { range: { from, to }, tracks: [...tracks].sort((a, b) => a - b) };
}

const covers = (g: { scope: BarRange; tracks: number[] }, s: { range: BarRange; tracks: number[] }) =>
  s.range.from >= g.scope.from && s.range.to <= g.scope.to && s.tracks.every(t => g.tracks.includes(t));

/**
 * Salva i cambiamenti scelti come alternativa. Un'anteprima nata dall'Originale apre un gruppo nuovo (`parent` nullo).
 * Una revisione di un'alternativa resta nello stesso gruppo con la precedente come base, ma solo dopo che:
 *  - le dipendenze da cambiamenti assenti dal genitore sono state approvate (`approvedMissing`), altrimenti `{ needs }`;
 *  - l'ambito esteso che serve è stato confermato (`expansionConfirmed`), altrimenti `{ expand }`.
 */
export function saveAsAlternative(p: Preview, picked: string[], port: ExperimentsPort, parent: Parent | null, approvedMissing: string[], expansionConfirmed = false): Saved | NeedsApproval | NeedsExpansion {
  const chosen = new Set(closure(p, picked)), scope = scopeOf(p, picked);
  if (parent) {
    const needs = missingDependencies(p, parent.accepted, parent.previews).filter(c => chosen.has(c.id) && !approvedMissing.includes(c.id));
    if (needs.length) return { needs };
    const g = port.groups().find(x => x.id === parent.group);
    if (!g) throw new Error("Il gruppo di esperimenti non esiste più");
    if (!covers(g, scope) && !expansionConfirmed) return { expand: { range: { from: Math.min(g.scope.from, scope.range.from), to: Math.max(g.scope.to, scope.range.to) }, tracks: [...new Set([...g.tracks, ...scope.tracks])].sort((a, b) => a - b) } };
  }
  const { label } = port.save(parent?.group ?? null, scope, resultOf(p, picked), p.name, parent?.alt, p.base);
  return { label, accepted: acceptedLabels(p, picked) };
}
