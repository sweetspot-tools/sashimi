// Confronto tra due stati del brano (Spec 005, "Comparing musical states"): solo lettura, nessun effetto su annulla o modificato.
// Il modello non disegna nulla: dice quale disposizione scegliere, quale segno porta ogni cosa che cambia e che cosa far ascoltare.
import type { Song } from "../model";
import { Change, ChangeGroup, diffSongs, groupChanges } from "./diff";
import type { Id } from "./ids";

export type CompareLayout = "overlay" | "side-by-side";
export type Mark = { change: string; glyph: "+" | "−" | "~" | "↦"; label: "added" | "removed" | "changed" | "moved" };

/** Proprietà di battuta che cambiano il percorso di lettura o la metrica: sovrapporre due versioni non basta a farle leggere. */
const PATH_FIELDS = ["ts", "repeatStart", "repeatEnd", "ending", "sign"];

/** Sovrapposto finché la struttura resta la stessa; affiancato quando cambia il numero, l'ordine o il percorso delle battute. */
export function chooseLayout(changes: Change[]): CompareLayout {
  for (const c of changes) {
    if (c.scope === "bar" && (c.kind === "add" || c.kind === "remove") && c.field === undefined) return "side-by-side";
    if (c.scope === "track" && (c.kind === "add" || c.kind === "remove") && c.field === undefined) return "side-by-side";
    if (c.kind === "move" && (c.scope === "meta" || c.scope === "track")) return "side-by-side";
    if (c.scope === "bar" && c.field !== undefined && PATH_FIELDS.includes(c.field)) return "side-by-side";
  }
  return "overlay";
}

const SIGN = { added: "+", removed: "−", changed: "~", moved: "↦" } as const;
const WEIGHT = { added: 3, removed: 3, changed: 2, moved: 1 } as const;
const labelOf = (c: Change): Mark["label"] => (c.kind === "move" ? "moved" : c.field !== undefined ? "changed" : c.kind === "add" ? "added" : c.kind === "remove" ? "removed" : "changed");

/** Un segno per ogni cosa toccata, mai solo un colore: il glifo e la parola viaggiano insieme. Se una cosa cambia in più modi vale il più forte. */
export function marksFor(changes: Change[]): Map<Id, Mark> {
  const out = new Map<Id, Mark>();
  for (const c of changes) {
    const label = labelOf(c), was = out.get(c.target);
    if (!was || WEIGHT[label] > WEIGHT[was.label]) out.set(c.target, { change: c.id, glyph: SIGN[label], label });
  }
  return out;
}

export interface Comparison {
  layout: CompareLayout; changes: Change[]; groups: ChangeGroup[]; marks: Map<Id, Mark>;
  /** Segni per battuta (indice nel brano di quel lato): chi è stato tolto sta solo prima, chi è stato aggiunto solo dopo, il resto da entrambe le parti. */
  before: Map<number, Mark[]>; after: Map<number, Mark[]>;
}

const barKey = (s: Song, i: number) => s.bars[i]?.id ?? `@${i}`;
const barIndex = (s: Song) => new Map(s.bars.map((_, i) => [barKey(s, i), i]));
const wholeBar = (c: Change) => c.scope === "bar" && (c.kind === "add" || c.kind === "remove") && c.field === undefined;

/** Apre il confronto. Legge due brani e non ne cambia nessuno: lo stato dell'editor non entra qui. */
export function compareOpen(a: Song, b: Song): Comparison {
  const changes = diffSongs(a, b), marks = marksFor(changes), ia = barIndex(a);
  const before = new Map<number, Mark[]>(), after = new Map<number, Mark[]>(), seen = new Set<string>();
  const put = (side: Map<number, Mark[]>, at: number, target: Id, m: Mark) => {
    if (seen.has(`${side === before}:${at}:${target}`)) return;
    seen.add(`${side === before}:${at}:${target}`);
    side.set(at, [...(side.get(at) ?? []), m]);
  };
  for (const c of changes) {
    if (c.bar < 0) continue;
    const m = marks.get(c.target)!;
    if (m.label === "removed") { put(before, c.bar, c.target, m); continue; }
    if (m.label === "added") { put(after, c.bar, c.target, m); continue; }
    put(after, c.bar, c.target, m);
    put(before, wholeBar(c) ? c.bar : ia.get(barKey(b, c.bar)) ?? c.bar, c.target, m);
  }
  return { layout: chooseLayout(changes), changes, groups: groupChanges(changes), marks, before, after };
}

/** I segni dello spartito sovrapposto: quelli dei due lati su un solo brano, e una cosa presente da entrambe le parti si conta una volta. */
export function overlayMarks(c: Comparison): Map<number, Mark[]> {
  const out = new Map<number, Mark[]>(), seen = new Set<string>();
  for (const side of [c.before, c.after]) for (const [bar, list] of side) for (const m of list) {
    const key = `${bar}:${m.change}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.set(bar, [...(out.get(bar) ?? []), m]);
  }
  return out;
}

interface Span { a?: [number, number]; b?: [number, number] }
/** Le battute toccate, come intervalli contigui: ogni intervallo dice dove sta prima e dove sta dopo. */
function spans(a: Song, b: Song, changes: Change[]): Span[] {
  const ia = barIndex(a), ib = barIndex(b), at: { a?: number; b?: number; pos: number }[] = [];
  for (const c of changes) {
    if (c.bar < 0) continue;
    if (wholeBar(c) && c.kind === "remove") {
      let before = -0.5; // dopo quale battuta rimasta stava
      for (let i = c.bar - 1; i >= 0; i--) { const j = ib.get(barKey(a, i)); if (j !== undefined) { before = j + 0.5; break; } }
      at.push({ a: c.bar, pos: before });
    } else if (wholeBar(c)) at.push({ b: c.bar, pos: c.bar });
    else { const j = ia.get(barKey(b, c.bar)); at.push({ b: c.bar, ...(j !== undefined ? { a: j } : {}), pos: c.bar }); }
  }
  at.sort((p, q) => p.pos - q.pos);
  const out: Span[] = [];
  for (const p of at) {
    const last = out[out.length - 1];
    const near = last && ((p.b !== undefined && last.b && p.b - last.b[1] <= 1) || (p.a !== undefined && last.a && p.a - last.a[1] <= 1));
    const sp: Span = near ? last : {};
    if (!near) out.push(sp);
    for (const k of ["a", "b"] as const) {
      const v = p[k];
      if (v === undefined) continue;
      sp[k] = sp[k] ? [Math.min(sp[k]![0], v), Math.max(sp[k]![1], v)] : [v, v];
    }
  }
  return out;
}

/** Che cosa far ascoltare: solo le battute che cambiano, prima, dopo, oppure a turno con il prima sempre per primo. */
export function playbackPlan(a: Song, b: Song, mode: "before" | "after" | "alternate"): { song: Song; bars: [number, number] }[] {
  const out: { song: Song; bars: [number, number] }[] = [];
  for (const s of spans(a, b, diffSongs(a, b))) {
    if (s.a && mode !== "after") out.push({ song: a, bars: s.a });
    if (s.b && mode !== "before") out.push({ song: b, bars: s.b });
  }
  return out;
}
