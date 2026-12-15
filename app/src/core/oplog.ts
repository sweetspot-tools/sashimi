// Registro semantico delle operazioni: ogni voce indica l'operazione, l'autore e le entità toccate per id.
// Annullare e ripetere riportano la partitura di prima o di dopo, quindi ogni voce è un solo passo.
import { detachFully, detachTracks, duplicateAsVariation, deleteInstance, linkedDuplicate, moveInstance, swapInstances } from "./arrangement";
import { applyEdit, setSectionState, type Edit } from "./edit";
import { detachTracks as detachGroupTracks } from "./groups";
import type { Id, Result, Score } from "./types";

export type OpKind = "move" | "swap" | "linkedDuplicate" | "variation" | "deleteInstance" | "detach" | "detachTracks" | "freeze" | "unfreeze" | "edit" | "groupDetach";
export interface Op { kind: OpKind; args: Record<string, unknown> }
export interface LogEntry {
  id: Id; op: Op; author: string; revision: number; touched: Id[]; before: Score; after: Score;
  /** Voce annullata: sta in coda e si può ripetere finché non si fa una nuova operazione. */
  undone?: boolean;
}
export interface Logged { score: Score; log: LogEntry[] }

const fail = (code: string, message: string): Result<never> => ({ ok: false, error: { code, message } });

function apply(s: Score, op: Op): Result<Score> {
  const a = op.args as Record<string, any>;
  switch (op.kind) {
    case "move": return moveInstance(s, a.instanceId, a.toIndex);
    case "swap": return swapInstances(s, a.a, a.b);
    case "linkedDuplicate": return linkedDuplicate(s, a.instanceId, a.toIndex);
    case "variation": return duplicateAsVariation(s, a.instanceId, a.toIndex);
    case "deleteInstance": return deleteInstance(s, a.instanceId);
    case "detach": return detachFully(s, a.instanceId);
    case "detachTracks": return detachTracks(s, a.instanceId, a.trackIds);
    case "freeze": return setSectionState(s, a.sectionId, "frozen");
    case "unfreeze": return setSectionState(s, a.sectionId, "editable");
    case "edit": return applyEdit(s, a as unknown as Edit);
    case "groupDetach": { const r = detachGroupTracks(s, a.trackIds); return r.ok ? { ok: true, value: r.value.score } : r; }
    default: return fail("OP_UNKNOWN", `unknown operation ${String(op.kind)}`);
  }
}

/** Entità toccate: gli id negli argomenti, le istanze che usano una sezione citata e gli id nuovi. */
function touchedBy(op: Op, before: Score, after: Score): Id[] {
  const out = new Set<Id>();
  const known = new Set<string>([...before.arrangement.flatMap(i => [i.id, i.defId]), ...before.sections.map(d => d.id), ...before.tracks.map(t => t.id), ...before.groups.map(g => g.id), ...before.markers.map(m => m.id)]);
  for (const v of Object.values(op.args)) for (const x of Array.isArray(v) ? v : [v]) if (typeof x === "string" && known.has(x)) out.add(x as Id);
  for (const i of before.arrangement) if (out.has(i.defId)) out.add(i.id);
  const had = new Set<Id>([...before.arrangement.map(i => i.id), ...before.sections.map(d => d.id)]);
  for (const x of [...after.arrangement.map(i => i.id), ...after.sections.map(d => d.id)]) if (!had.has(x)) out.add(x);
  return [...out];
}

/** Esegue l'operazione. Un rifiuto non aggiunge nulla al registro. Una nuova operazione scarta le voci annullate. Il registro tiene al più `limit` voci, le più vecchie escono per prime. */
export function run(s: Score, op: Op, author: string, log: LogEntry[], limit = 1000): Result<Logged> {
  const r = apply(s, op);
  if (!r.ok) return r;
  const kept = log.filter(e => !e.undone);
  const entry: LogEntry = { id: `op:${r.value.revision}:${kept.length}` as Id, op, author, revision: r.value.revision, touched: touchedBy(op, s, r.value), before: s, after: r.value };
  return { ok: true, value: { score: r.value, log: [...kept, entry].slice(-limit) } };
}

/** Annulla l'ultima voce non annullata. `null` se non c'è niente da annullare. */
export function undo(log: LogEntry[]): Logged | null {
  const k = log.map(e => !e.undone).lastIndexOf(true);
  if (k < 0) return null;
  return { score: log[k].before, log: log.map((e, i) => (i === k ? { ...e, undone: true } : e)) };
}

/** Ripete la prima voce annullata. `null` se non c'è niente da ripetere. */
export function redo(log: LogEntry[]): Logged | null {
  const k = log.findIndex(e => e.undone);
  if (k < 0) return null;
  const { undone: _, ...entry } = log[k];
  return { score: entry.after, log: log.map((e, i) => (i === k ? entry : e)) };
}
