// Compilatore da partitura a piano di esecuzione lineare. Non ripara nulla e non scrive nella partitura.
// Il tempo in secondi non c'è qui: lo calcola `withClock`.
import type { Diagnostic } from "./diagnostics";
import { extractEvents, type NoteEvent } from "./events";
import { expandFlow } from "./flow";
import { performed, validateMeasures } from "./measures";
import { ZERO, add, cmp, type Rat } from "./rational";
import { validateSync } from "./sync";
import { globalSegments } from "./tempo";
import type { Id, Measure, Score, SectionDef, SectionInstance, Voice } from "./types";

export interface Occurrence {
  id: string; start: Rat; len: Rat; groupId: Id; measureId: Id; instancePath: Id[]; pass: number;
  trackEvents: Record<Id, NoteEvent[]>;
}
export interface PerformancePlan {
  occurrences: Occurrence[]; segments: { start: Rat; len: Rat }[]; diagnostics: Diagnostic[];
  /** Fine della parte in cui tutti i gruppi concordano. `null` se non c'è disaccordo. */
  combinedLimit: Rat | null;
}

const voicesOf = (def: SectionDef, inst: SectionInstance, trackId: Id, measureId: Id): Voice[] =>
  inst.trackOverrides?.[trackId]?.[measureId] ?? def.content[trackId]?.[measureId] ?? [];
const sameDiag = (a: Diagnostic) => JSON.stringify([a.code, a.at, a.ids]);

/**
 * Passi 1-6 e 9 della pipeline della specifica: espansione del flusso, eventi, diagnosi di misura, flusso e sincronia.
 * L'ordine dipende solo da arrangiamento e gruppi, mai dall'ordine delle chiavi.
 */
export function compile(s: Score): PerformancePlan {
  const occurrences: Occurrence[] = [], diagnostics: Diagnostic[] = [], seen = new Set<string>();
  const report = (list: Diagnostic[]) => { for (const d of list) { const k = sameDiag(d); if (!seen.has(k)) { seen.add(k); diagnostics.push(d); } } };
  const flows = new Map<string, ReturnType<typeof expandFlow>>();
  for (const group of s.groups) {
    let pos: Rat = ZERO, n = 0;
    for (const inst of s.arrangement) {
      const def = s.sections.find(d => d.id === inst.defId), seg = def?.segments[group.id];
      if (!def || !seg) continue;
      const key = `${def.id}|${group.id}`;
      let flow = flows.get(key);
      if (!flow) { flow = expandFlow(seg.measures); flows.set(key, flow); report(flow.diagnostics); }
      const written: Voice[][] = seg.measures.map(m => group.trackIds.flatMap(t => voicesOf(def, inst, t, m.id)));
      report(validateMeasures(seg.measures, written, s.profile));
      const played: Measure[] = flow.order.map(o => seg.measures[o.index]);
      const perTrack = new Map(group.trackIds.map(t => {
        const r = extractEvents(played, flow!.order.map(o => voicesOf(def, inst, t, seg.measures[o.index].id)));
        report(r.diagnostics);
        return [t, r.events] as const;
      }));
      flow.order.forEach((o, i) => {
        const m = played[i], len = performed(m), trackEvents: Record<Id, NoteEvent[]> = {};
        for (const t of group.trackIds) trackEvents[t] = perTrack.get(t)![i];
        occurrences.push({ id: `${group.id}#${++n}`, start: pos, len, groupId: group.id, measureId: m.id, instancePath: [inst.id], pass: o.pass, trackEvents });
        pos = add(pos, len);
      });
    }
  }
  const sync = validateSync(s);
  report(sync.diagnostics);
  const limit = sync.mismatches.length ? sync.firstIncompatible : null;
  return { occurrences, segments: globalSegments(s), diagnostics, combinedLimit: limit && cmp(limit, ZERO) >= 0 ? limit : null };
}
