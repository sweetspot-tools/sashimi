// Operazioni sull'ordine delle sezioni: non copiano mai il contenuto, tranne variazione e distacco, che lo copiano per intero.
import { diag, type Diagnostic } from "./diagnostics";
import { forkScore } from "./groups";
import type { Id, Result, Score, SectionDef, SectionInstance, Voice } from "./types";

const fail = (message: string, code = "INSTANCE_UNKNOWN"): Result<never> => ({ ok: false, error: { code, message } });
const at = (s: Score, id: Id) => s.arrangement.findIndex(i => i.id === id);
const done = (score: Score): Result<Score> => ({ ok: true, value: score });

/** I marcatori globali restano alla loro posizione nell'arrangiamento: dopo un riordino puntano all'istanza che occupa quel posto. */
function withGlobalMarkersInPlace(before: Score, after: Score): Score {
  const slots = before.markers.map(m => Math.max(0, before.arrangement.findIndex(i => i.id === m.position.segment)));
  after.markers = after.markers.map((m, k) => ({ ...m, position: { ...m.position, segment: after.arrangement[Math.min(slots[k], after.arrangement.length - 1)]?.id ?? m.position.segment } }));
  return after;
}

export function moveInstance(s: Score, instanceId: Id, toIndex: number): Result<Score> {
  const from = at(s, instanceId);
  if (from < 0) return fail("the instance does not exist");
  if (!Number.isInteger(toIndex) || toIndex < 0 || toIndex >= s.arrangement.length) return fail("the target position does not exist", "INDEX_INVALID");
  const { score } = forkScore(s), [x] = score.arrangement.splice(from, 1);
  score.arrangement.splice(toIndex, 0, x);
  return done(withGlobalMarkersInPlace(s, score));
}

export function swapInstances(s: Score, a: Id, b: Id): Result<Score> {
  const i = at(s, a), j = at(s, b);
  if (i < 0 || j < 0) return fail("the instance does not exist");
  const { score } = forkScore(s);
  [score.arrangement[i], score.arrangement[j]] = [score.arrangement[j], score.arrangement[i]];
  return done(withGlobalMarkersInPlace(s, score));
}

/** Altra occorrenza della stessa definizione. Le sostituzioni per traccia sono dell'occorrenza e non si copiano. */
export function linkedDuplicate(s: Score, instanceId: Id, toIndex: number): Result<Score> {
  const i = at(s, instanceId);
  if (i < 0) return fail("the instance does not exist");
  if (!Number.isInteger(toIndex) || toIndex < 0 || toIndex > s.arrangement.length) return fail("the target position does not exist", "INDEX_INVALID");
  const { score, ids } = forkScore(s);
  score.arrangement.splice(toIndex, 0, { id: ids("i") as Id, defId: s.arrangement[i].defId });
  return done(withGlobalMarkersInPlace(s, score));
}

/** Una definizione senza occorrenze resta nella partitura. */
export function deleteInstance(s: Score, instanceId: Id): Result<Score> {
  const i = at(s, instanceId);
  if (i < 0) return fail("the instance does not exist");
  const { score } = forkScore(s);
  score.arrangement.splice(i, 1);
  return done(withGlobalMarkersInPlace(s, score));
}
export const unusedSections = (s: Score): SectionDef[] => s.sections.filter(d => !s.arrangement.some(i => i.defId === d.id));
/** Percorso dell'istanza. Le sezioni non si annidano, quindi è l'istanza stessa. */
export const instancePath = (s: Score, instanceId: Id): Id[] => (at(s, instanceId) < 0 ? [] : [instanceId]);

/** Nome libero per una variazione: «Chorus» diventa «Chorus 2», poi «Chorus 3». */
function freeName(s: Score, name: string) {
  const names = new Set(s.sections.map(d => d.name)), stem = name.replace(/ \d+$/, "");
  let n = 2;
  while (names.has(`${stem} ${n}`)) n++;
  return `${stem} ${n}`;
}

/** Copia profonda di ciò che l'istanza mostra, con identità nuove, modificabile e con la provenienza della sorgente. */
function copyOf(s: Score, inst: SectionInstance, ids: (kind: string) => Id): SectionDef {
  const src = s.sections.find(d => d.id === inst.defId)!, map = new Map<Id, Id>();
  const segments = Object.fromEntries(Object.entries(src.segments).map(([g, seg]) => [g, {
    measures: seg.measures.map(m => { const id = ids("m"); map.set(m.id, id); return { ...m, id }; }),
    anchors: seg.anchors.map(a => ({ ...a, id: ids("a"), measureId: map.get(a.measureId) ?? a.measureId })),
  }]));
  const fresh = (v: Voice): Voice => ({ ...structuredClone(v), id: ids("v"), beats: v.beats.map(b => ({ ...structuredClone(b), id: ids("b"), notes: b.notes.map(n => ({ ...n, id: ids("n") })) })) });
  const content = Object.fromEntries(Object.entries(src.content).map(([t, byMeasure]) => {
    const shown = inst.trackOverrides?.[t as Id] ?? byMeasure;
    return [t, Object.fromEntries(Object.entries(shown).map(([m, vs]) => [map.get(m as Id) ?? m, vs.map(fresh)]))];
  }));
  return { id: ids("s"), name: freeName(s, src.name), state: "editable", revision: 1, provenance: { sourceId: src.id, sourceRevision: src.revision }, segments, content, markers: src.markers.map(m => ({ ...m, id: ids("k") })) };
}

/** Variazione: copia indipendente messa in `toIndex`. La sorgente non cambia, anche se bloccata. */
export function duplicateAsVariation(s: Score, instanceId: Id, toIndex: number): Result<Score> {
  const i = at(s, instanceId);
  if (i < 0) return fail("the instance does not exist");
  if (!Number.isInteger(toIndex) || toIndex < 0 || toIndex > s.arrangement.length) return fail("the target position does not exist", "INDEX_INVALID");
  const { score, ids } = forkScore(s), def = copyOf(s, s.arrangement[i], ids);
  score.sections.push(def);
  score.arrangement.splice(toIndex, 0, { id: ids("i"), defId: def.id });
  return done(withGlobalMarkersInPlace(s, score));
}

/** Distacco completo: l'istanza diventa una definizione propria, modificabile. */
export function detachFully(s: Score, instanceId: Id): Result<Score> {
  const i = at(s, instanceId);
  if (i < 0) return fail("the instance does not exist");
  const { score, ids } = forkScore(s), def = copyOf(s, s.arrangement[i], ids);
  score.sections.push(def);
  score.arrangement[i] = { id: instanceId, defId: def.id };
  return done(score);
}

/** Distacco per traccia: solo il contenuto delle tracce scelte diventa dell'istanza, segmenti e altre tracce restano collegati. */
export function detachTracks(s: Score, instanceId: Id, trackIds: Id[]): Result<Score> {
  const i = at(s, instanceId);
  if (i < 0) return fail("the instance does not exist");
  const def = s.sections.find(d => d.id === s.arrangement[i].defId)!;
  if (!trackIds.length || trackIds.some(t => !s.tracks.some(x => x.id === t))) return fail("a track does not exist", "TRACK_UNKNOWN");
  const { score } = forkScore(s), inst = score.arrangement[i];
  inst.trackOverrides ??= {};
  for (const t of trackIds) inst.trackOverrides[t] ??= structuredClone(def.content[t] ?? {});
  return done(score);
}

/** Una definizione non contiene altre istanze di sezione: ogni istanza annidata è una diagnosi. */
export function assertNoNesting(def: SectionDef): Diagnostic[] {
  const nested = (def as SectionDef & { instances?: { id: Id }[] }).instances ?? [];
  return nested.length ? [diag("SECTION_NESTING", {}, [def.id, ...nested.map(n => n.id)], { strict: false })] : [];
}
