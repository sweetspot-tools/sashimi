// Gruppi di struttura: ogni traccia sta in un solo gruppo, e ogni gruppo ha un segmento in ogni sezione.
import { makeIdGen } from "./ids";
import type { Id, Result, Score, SectionDef, StructureGroup, Track, Voice } from "./types";

const fail = (code: string, message: string): Result<never> => ({ ok: false, error: { code, message } });
export const forkScore = (s: Score): { score: Score; ids: ReturnType<typeof makeIdGen> } => {
  const score = structuredClone(s);
  score.revision = s.revision + 1;
  return { score, ids: makeIdGen(`r${score.revision}`) };
};
const rekey = (byMeasure: Record<Id, Voice[]> | undefined, map: Map<Id, Id>) =>
  Object.fromEntries(Object.entries(byMeasure ?? {}).map(([m, v]) => [map.get(m as Id) ?? m, v]));

export function groupOf(s: Score, trackId: Id): StructureGroup {
  const g = s.groups.find(x => x.trackIds.includes(trackId));
  if (!g) throw new RangeError(`track ${trackId} is in no group`);
  return g;
}

/** Aggiunge una traccia al gruppo indicato, o al primo. Nessun contenuto: la traccia tace in ogni misura. */
export function addTrack(s: Score, track: Track, groupId?: Id): Result<Score> {
  const gid = groupId ?? s.groups[0]?.id, { score } = forkScore(s);
  const g = score.groups.find(x => x.id === gid);
  if (!g) return fail("GROUP_UNKNOWN", "the group does not exist");
  if (score.tracks.some(t => t.id === track.id)) return fail("TRACK_EXISTS", "the track is already in the score");
  score.tracks.push(track); g.trackIds.push(track.id);
  for (const d of score.sections) d.content[track.id] = {};
  return { ok: true, value: score };
}

const dropEmptyGroups = (score: Score) => {
  const gone = score.groups.filter(g => !g.trackIds.length).map(g => g.id);
  score.groups = score.groups.filter(g => g.trackIds.length);
  for (const d of score.sections) for (const id of gone) delete d.segments[id];
};

/** Mette le tracce in un gruppo nuovo, con copie indipendenti di ogni segmento di sezione. */
export function detachTracks(s: Score, trackIds: Id[]): Result<{ score: Score; groupId: Id }> {
  if (!trackIds.length || trackIds.some(t => !s.tracks.some(x => x.id === t))) return fail("TRACK_UNKNOWN", "a track does not exist");
  const origin = groupOf(s, trackIds[0]);
  if (trackIds.some(t => groupOf(s, t).id !== origin.id)) return fail("DIFFERENT_GROUPS", "the tracks come from different groups");
  const { score, ids } = forkScore(s), groupId = ids("g") as Id;
  for (const d of score.sections) {
    const from = d.segments[origin.id], map = new Map<Id, Id>();
    // una sezione senza segmento per il gruppo di origine non ha niente da copiare
    if (!from) continue;
    const measures = from.measures.map(m => { const id = ids("m") as Id; map.set(m.id, id); return { ...m, id }; });
    d.segments[groupId] = { measures, anchors: from.anchors.map(a => ({ ...a, id: ids("a") as Id, measureId: map.get(a.measureId) ?? a.measureId })) };
    for (const t of trackIds) d.content[t] = rekey(d.content[t], map);
    score.arrangement.forEach(i => { if (i.defId === d.id) for (const t of trackIds) if (i.trackOverrides?.[t]) i.trackOverrides[t] = rekey(i.trackOverrides[t], map); });
  }
  for (const g of score.groups) g.trackIds = g.trackIds.filter(t => !trackIds.includes(t));
  score.groups.push({ id: groupId, trackIds: [...trackIds] });
  dropEmptyGroups(score);
  return { ok: true, value: { score, groupId } };
}

/** Sposta una traccia in un altro gruppo. Le misure si corrispondono per posizione: servono lo stesso numero in ogni sezione. */
export function moveTrackToGroup(s: Score, trackId: Id, groupId: Id): Result<Score> {
  if (!s.tracks.some(t => t.id === trackId)) return fail("TRACK_UNKNOWN", "the track does not exist");
  if (!s.groups.some(g => g.id === groupId)) return fail("GROUP_UNKNOWN", "the group does not exist");
  const origin = groupOf(s, trackId);
  if (origin.id === groupId) return { ok: true, value: s };
  const clash = (d: SectionDef) => {
    const from = d.segments[origin.id], to = d.segments[groupId];
    return from ? !to || from.measures.length !== to.measures.length : false;
  };
  if (s.sections.some(clash)) return fail("STRUCTURE_DIFFERS", "the groups have a different number of measures in a section");
  const { score } = forkScore(s);
  for (const d of score.sections) {
    const map = new Map<Id, Id>(), target = d.segments[groupId]?.measures ?? [];
    d.segments[origin.id]?.measures.forEach((m, i) => map.set(m.id, target[i].id));
    d.content[trackId] = rekey(d.content[trackId], map);
    score.arrangement.forEach(i => { if (i.defId === d.id && i.trackOverrides?.[trackId]) i.trackOverrides[trackId] = rekey(i.trackOverrides[trackId], map); });
  }
  score.groups.find(g => g.id === origin.id)!.trackIds = origin.trackIds.filter(t => t !== trackId);
  score.groups.find(g => g.id === groupId)!.trackIds.push(trackId);
  dropEmptyGroups(score);
  return { ok: true, value: score };
}
