// Ancore per il cambio in coda durante la riproduzione (Spec 004, Switching and playback).
// Si ragiona sulle occorrenze, non sulle battute: con ritornelli e finali la stessa battuta suona più volte.
import type { Occurrence } from "../audio";

export type Anchor = { kind: "measure"; index: number } | { kind: "entry"; index: number } | { kind: "stop" };

/** Identità delle battute per numero di battuta, nel brano che suona e in quello di destinazione. Senza, si confrontano i numeri. */
export interface BarIds { current: readonly string[]; target: readonly string[] }

const EPS = 1e-6;
const idOf = (list: readonly string[] | undefined, bar: number) => list?.[bar] ?? `#${bar}`;

/**
 * Dove il brano che suona e quello di destinazione hanno la stessa battuta nello stesso istante: da lì in poi si può passare dall'uno all'altro
 * senza indovinare. Vale per l'occorrenza `i` di entrambe le liste.
 */
function shared(current: Occurrence[], target: Occurrence[], i: number, ids?: BarIds): boolean {
  const c = current[i], t = target[i];
  return !!c && !!t && idOf(ids?.current, c.bar) === idOf(ids?.target, t.bar) && Math.abs(c.start - t.start) < EPS;
}

/** Le due esecuzioni sono la stessa sequenza di battute negli stessi istanti: il cambio non tocca la struttura. */
export function sameShape(current: Occurrence[], target: Occurrence[], ids?: BarIds): boolean {
  return current.length === target.length && current.every((_, i) => shared(current, target, i, ids));
}

/** Gli ingressi nell'ambito: le occorrenze che suonano la sua prima battuta. `ids` indica quale lista leggere. */
function entries(list: Occurrence[], firstId: string, map: readonly string[] | undefined): number[] {
  const out: number[] = [];
  list.forEach((o, i) => { if (idOf(map, o.bar) === firstId) out.push(i); });
  return out;
}

/**
 * La prima occorrenza, da `from` in avanti, a cui il cambio può avvenire. `from` è la prima occorrenza ancora da suonare (quella dopo la corrente).
 * Un cambio che non tocca la struttura attende il prossimo confine di battuta. Con la struttura divergente cerca un confine comune prima
 * di uscire dall'ambito; se non c'è, aspetta il prossimo ingresso nell'ambito che entrambi hanno; se non c'è nemmeno quello, la fine.
 * L'indice è dell'occorrenza nella lista `current`; non indovina mai una posizione.
 */
export function safeAnchor(current: Occurrence[], target: Occurrence[], scope: { fromBar: number; toBar: number }, from: number, structural: boolean, ids?: BarIds): Anchor {
  const start = Math.max(0, from);
  if (start >= current.length) return { kind: "stop" };
  const inScope = (i: number) => current[i].bar >= scope.fromBar && current[i].bar <= scope.toBar;
  if (!structural) {
    for (let i = start; i < current.length; i++) if (shared(current, target, i, ids)) return { kind: "measure", index: i };
    return { kind: "stop" };
  }
  let end = current.length;
  const inside = (() => { for (let i = start; i < current.length; i++) if (inScope(i)) return i; return -1; })();
  if (inside >= 0) { end = current.length; for (let i = inside; i < current.length; i++) if (!inScope(i)) { end = i; break; } }
  for (let i = start; i < end; i++) if (shared(current, target, i, ids)) return { kind: "measure", index: i };

  const firstId = idOf(ids?.current, scope.fromBar), mine = entries(current, firstId, ids?.current), theirs = entries(target, firstId, ids?.target);
  for (let k = 0; k < mine.length; k++) if (mine[k] >= start && k < theirs.length) return { kind: "entry", index: mine[k] };
  return { kind: "stop" };
}

/**
 * L'occorrenza di `target` da cui la riproduzione prosegue. Per un confine di battuta è lo stesso indice; per un ingresso è lo stesso
 * passaggio dell'ambito (il primo, il secondo...). `-1` per la fine.
 */
export function targetIndex(current: Occurrence[], target: Occurrence[], scope: { fromBar: number; toBar: number }, anchor: Anchor, ids?: BarIds): number {
  if (anchor.kind === "stop") return -1;
  if (anchor.kind === "measure") return anchor.index;
  const firstId = idOf(ids?.current, scope.fromBar);
  const k = entries(current, firstId, ids?.current).indexOf(anchor.index);
  return k < 0 ? -1 : (entries(target, firstId, ids?.target)[k] ?? -1);
}

/** Perché un cambio strutturale aspetta, per l'interfaccia. Vuoto quando basta il prossimo confine di battuta. */
export function waitingReason(a: Anchor, structural: boolean): string {
  if (a.kind === "measure") return "";
  if (!structural) return "";
  return a.kind === "entry"
    ? "Le alternative hanno una struttura diversa: il cambio avviene al prossimo ingresso nell'ambito."
    : "Le alternative hanno una struttura diversa e non c'è un altro ingresso: il cambio avviene alla fine della riproduzione.";
}
