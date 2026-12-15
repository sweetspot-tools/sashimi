// Compilatore da partitura a piano di esecuzione lineare. Non ripara nulla e non scrive nella partitura.
// Il tempo in secondi non c'è qui: lo calcola `withClock`.
import { diag, type Diagnostic } from "./diagnostics";
import { extractEvents, type NoteEvent } from "./events";
import { expandFlow } from "./flow";
import { performed, validateMeasures } from "./measures";
import { ZERO, add, cmp, sub, type Rat } from "./rational";
import { anchorOccurrences, validateSync } from "./sync";
import { globalSegments } from "./tempo";
import type { Id, Measure, Score, SectionDef, SectionInstance, Voice } from "./types";

export interface Occurrence {
  id: string; start: Rat; len: Rat; groupId: Id; measureId: Id; instancePath: Id[]; pass: number;
  trackEvents: Record<Id, NoteEvent[]>;
}
/** Un marcatore scritto in una passata di una istanza: la posizione globale, non il tempo. */
export interface MarkerSite { markerId: Id; start: Rat; pass: number; instancePath: Id[] }
export interface AnchorSite { syncId: string; nth: number; start: Rat; instancePath: Id[] }
export interface PerformancePlan {
  occurrences: Occurrence[]; segments: { start: Rat; len: Rat }[]; diagnostics: Diagnostic[];
  markers: MarkerSite[]; anchors: AnchorSite[];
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
  const markers: MarkerSite[] = [], instanceStart = new Map<Id, Rat>();
  const flows = new Map<string, ReturnType<typeof expandFlow>>();
  for (const group of s.groups) {
    let pos: Rat = ZERO, n = 0;
    for (const inst of s.arrangement) {
      const def = s.sections.find(d => d.id === inst.defId), seg = def?.segments[group.id];
      if (group === s.groups[0]) instanceStart.set(inst.id, pos);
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
      // posizione scritta di ogni misura nella sezione, senza ripetizioni: lo scostamento di un marcatore la usa
      const writtenAt: Rat[] = [];
      seg.measures.reduce<Rat>((acc, m, k) => (writtenAt[k] = acc, add(acc, performed(m))), ZERO);
      const writtenEnd = seg.measures.reduce<Rat>((acc, m) => add(acc, performed(m)), ZERO);
      const owner = s.groups.find(g => def.segments[g.id])?.id === group.id;
      const held = new Set<Id>();
      flow.order.forEach((o, i) => {
        const m = played[i], len = performed(m), trackEvents: Record<Id, NoteEvent[]> = {};
        for (const t of group.trackIds) trackEvents[t] = perTrack.get(t)![i];
        occurrences.push({ id: `${group.id}#${++n}`, start: pos, len, groupId: group.id, measureId: m.id, instancePath: [inst.id], pass: o.pass, trackEvents });
        if (owner) {
          const from = writtenAt[o.index], to = add(from, len), last = i === flow.order.length - 1;
          for (const mk of def.markers) {
            const inside = cmp(mk.offset, from) >= 0 && (cmp(mk.offset, to) < 0 || (last && cmp(mk.offset, writtenEnd) === 0));
            if (inside) held.add(mk.id);
            if (inside) markers.push({ markerId: mk.id, start: add(pos, sub(mk.offset, from)), pass: o.pass, instancePath: [inst.id] });
          }
        }
        pos = add(pos, len);
      });
      // un marcatore che nessuna misura suonata contiene non sparisce in silenzio
      if (owner) for (const mk of def.markers) if (!held.has(mk.id)) report([diag("MARKER_UNREACHABLE", { offset: mk.offset, instancePath: [inst.id] }, [mk.id], s.profile)]);
    }
  }
  for (const mk of s.markers) {
    const at = instanceStart.get(mk.position.segment);
    if (at) markers.push({ markerId: mk.id, start: add(at, mk.position.offset), pass: 1, instancePath: [mk.position.segment] });
    else report([diag("MARKER_UNREACHABLE", { instancePath: [mk.position.segment] }, [mk.id], s.profile)]);
  }
  const occ = anchorOccurrences(s), anchors: AnchorSite[] = [], placed = new Set<string>();
  for (const group of s.groups) for (const o of occ.get(group.id) ?? []) {
    const key = `${o.syncId}|${o.nth}`;
    if (!placed.has(key)) { placed.add(key); anchors.push({ syncId: o.syncId, nth: o.nth, start: o.at, instancePath: o.instancePath }); }
  }
  const sync = validateSync(s);
  report(sync.diagnostics);
  const limit = sync.mismatches.length ? sync.firstIncompatible : null;
  return { occurrences, markers, anchors, segments: globalSegments(s), diagnostics, combinedLimit: limit && cmp(limit, ZERO) >= 0 ? limit : null };
}
