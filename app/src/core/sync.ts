// Ancore di sincronizzazione: le occorrenze di ogni ancora si accoppiano per ordine di esecuzione e devono cadere
// alla stessa posizione assoluta in ogni gruppo. Il compilatore non allunga, accorcia né riempie mai un gruppo.
import { diag, type Diagnostic } from "./diagnostics";
import { expandFlow } from "./flow";
import { performed } from "./measures";
import { ZERO, add, cmp, sub, type Rat } from "./rational";
import type { Id, Score } from "./types";

export interface AnchorOccurrence {
  syncId: string; groupId: Id; at: Rat; instancePath: Id[]; nth: number;
  /** Numeri di passata delle battute suonate nell'istanza fino a questa occorrenza. */
  trail: number[];
}
export interface SyncMismatch {
  syncId: string; nth: number; early: Id; late: Id; by: Rat; paths: Record<Id, number[]>;
  /** Gruppi in cui questa occorrenza manca. In quel caso `by` è zero. */
  missing?: Id[];
}
const profile = { strict: false };

/** Occorrenze per gruppo, in ordine di esecuzione, con `score-start`, `score-end` e `entry`/`exit` di ogni istanza. */
export function anchorOccurrences(s: Score): Map<Id, AnchorOccurrence[]> {
  const out = new Map<Id, AnchorOccurrence[]>();
  for (const group of s.groups) {
    const list: AnchorOccurrence[] = [], counts = new Map<string, number>();
    let pos: Rat = ZERO;
    const push = (syncId: string, at: Rat, instancePath: Id[], trail: number[]) => {
      const nth = (counts.get(syncId) ?? 0) + 1;
      counts.set(syncId, nth);
      list.push({ syncId, groupId: group.id, at, instancePath, nth, trail });
    };
    push("score-start", pos, [], []);
    for (const inst of s.arrangement) {
      const seg = s.sections.find(d => d.id === inst.defId)?.segments[group.id];
      push("entry", pos, [inst.id], []);
      const trail: number[] = [];
      for (const occ of seg ? expandFlow(seg.measures).order : []) {
        const m = seg!.measures[occ.index];
        for (const a of seg!.anchors) if (a.measureId === m.id) push(a.syncId, add(pos, a.offset), [inst.id], [...trail]);
        pos = add(pos, performed(m));
        trail.push(occ.pass);
      }
      push("exit", pos, [inst.id], [...trail]);
    }
    push("score-end", pos, [], []);
    out.set(group.id, list);
  }
  return out;
}

/** Confronta le posizioni delle occorrenze accoppiate. Non modifica la partitura. */
export function validateSync(s: Score): { mismatches: SyncMismatch[]; firstIncompatible: Rat | null; diagnostics: Diagnostic[] } {
  const occ = anchorOccurrences(s), ids = s.groups.map(g => g.id);
  const syncIds = [...new Set([...occ.values()].flatMap(l => l.map(o => o.syncId)))];
  interface Row { syncId: string; nth: number; items: (AnchorOccurrence | undefined)[] }
  const rows: Row[] = [];
  for (const syncId of syncIds) {
    const lists = ids.map(g => occ.get(g)!.filter(o => o.syncId === syncId)), n = Math.max(...lists.map(l => l.length));
    for (let k = 0; k < n; k++) rows.push({ syncId, nth: k + 1, items: lists.map(l => l[k]) });
  }
  const present = (r: Row) => r.items.filter((x): x is AnchorOccurrence => !!x);
  const minAt = (r: Row) => present(r).map(x => x.at).reduce((a, b) => (cmp(a, b) <= 0 ? a : b));
  rows.sort((a, b) => cmp(minAt(a), minAt(b)) || a.syncId.localeCompare(b.syncId));

  const mismatches: SyncMismatch[] = [], agreed: Rat[] = [], first: { at: Rat }[] = [], at = new Map<SyncMismatch, AnchorOccurrence>();
  let last: SyncMismatch | null = null;
  for (const r of rows) {
    const here = present(r);
    const pathsOf = () => Object.fromEntries(here.map(x => [x.groupId, x.trail])) as Record<Id, number[]>;
    if (here.length < ids.length) {
      const m: SyncMismatch = { syncId: r.syncId, nth: r.nth, early: here[0].groupId, late: here[0].groupId, by: ZERO, paths: pathsOf(), missing: ids.filter((_, i) => !r.items[i]) };
      mismatches.push(m); at.set(m, here[0]); first.push({ at: minAt(r) });
      continue;
    }
    const sorted = [...here].sort((a, b) => cmp(a.at, b.at)), lo = sorted[0], hi = sorted[sorted.length - 1];
    if (cmp(lo.at, hi.at) === 0) { agreed.push(lo.at); last = null; continue; }
    const by = sub(hi.at, lo.at);
    // lo stesso scarto che continua dopo un primo disaccordo non è un disaccordo nuovo
    if (last && !last.missing && last.early === lo.groupId && last.late === hi.groupId && cmp(last.by, by) === 0) continue;
    const m: SyncMismatch = { syncId: r.syncId, nth: r.nth, early: lo.groupId, late: hi.groupId, by, paths: pathsOf() };
    mismatches.push(m); at.set(m, hi); first.push({ at: lo.at }); last = m;
  }
  let firstIncompatible: Rat | null = null;
  if (mismatches.length) {
    const start = first[0].at;
    firstIncompatible = agreed.filter(a => cmp(a, start) < 0).reduce<Rat>((a, b) => (cmp(a, b) >= 0 ? a : b), ZERO);
  }
  const diagnostics = mismatches.map(m => diag("SYNC_MISMATCH", { instancePath: at.get(m)!.instancePath }, [m.early, m.late], profile));
  return { mismatches, firstIncompatible, diagnostics };
}
