import { describe, expect, it } from "vitest";
import { build, score1 } from "./fixtures";
const A = "g:A" as Id, B = "g:B" as Id;
import { addTrack, detachTracks, groupOf, moveTrackToGroup } from "./groups";
import type { Id, Result, Score, Track } from "./types";

const ok = <T,>(r: Result<T>): T => { if (!r.ok) throw new Error(r.error.message); return r.value; };
const t2: Track = { id: "t:extra" as Id, name: "Basso" };
/** Partitura con due tracce nello stesso gruppo; la seconda ha la stessa musica della prima. */
function twoTracks(): Score {
  const s = ok(addTrack(score1(), t2)), d = s.sections[0], first = s.tracks[0].id;
  d.content[t2.id] = JSON.parse(JSON.stringify(d.content[first]));
  return s;
}

describe("structure groups", () => {
  it("two tracks added by default share one group", () => {
    const s = twoTracks();
    expect(s.groups).toHaveLength(1);
    expect(s.groups[0].trackIds).toHaveLength(2);
  });
  it("adding to an unknown group fails and leaves the score untouched", () => {
    const s = score1(), before = JSON.stringify(s);
    expect(addTrack(s, t2, "nope" as Id)).toMatchObject({ ok: false });
    expect(JSON.stringify(s)).toBe(before);
  });
  it("detaching one track creates a second group with independent copies of every section segment", () => {
    const s = twoTracks(), { score, groupId } = ok(detachTracks(s, [t2.id])), def = score.sections[0], old = score.groups[0].id;
    expect(score.groups).toHaveLength(2);
    expect(Object.keys(def.segments)).toHaveLength(2);
    expect(def.segments[groupId].measures[0].id).not.toBe(def.segments[old].measures[0].id);
    expect(def.segments[groupId].measures[0].ts).toEqual([4, 4]);
  });
  it("every group has a segment in every section after detach", () => {
    const { score } = ok(detachTracks(twoTracks(), [t2.id]));
    for (const d of score.sections) for (const g of score.groups) expect(d.segments[g.id]).toBeDefined();
  });
  it("track content is kept for the detached track", () => {
    const s = twoTracks(), before = s.sections[0].content[t2.id], oldMeasures = s.sections[0].segments[s.groups[0].id].measures;
    const { score, groupId } = ok(detachTracks(s, [t2.id])), def = score.sections[0], fresh = def.segments[groupId].measures;
    fresh.forEach((m, i) => expect(def.content[t2.id][m.id]).toEqual(before[oldMeasures[i].id]));
  });
  it("the original input is not mutated", () => {
    const s = twoTracks(), before = JSON.stringify(s);
    detachTracks(s, [t2.id]);
    expect(JSON.stringify(s)).toBe(before);
  });
  it("unknown track id leaves the score untouched", () => {
    const s = twoTracks();
    expect(detachTracks(s, ["nope" as Id])).toMatchObject({ ok: false });
  });
  it("detaching every track of a group leaves no empty group", () => {
    const s = twoTracks(), { score } = ok(detachTracks(s, [s.tracks[0].id, t2.id]));
    expect(score.groups).toHaveLength(1);
    expect(Object.keys(score.sections[0].segments)).toHaveLength(1);
  });
  it("a track is in exactly one group after moveTrackToGroup", () => {
    const { score, groupId } = ok(detachTracks(twoTracks(), [t2.id]));
    const back = ok(moveTrackToGroup(score, t2.id, score.groups[0].id));
    expect(back.groups.filter(g => g.trackIds.includes(t2.id))).toHaveLength(1);
    expect(groupOf(back, t2.id).id).toBe(score.groups[0].id);
    expect(back.groups.find(g => g.id === groupId)).toBeUndefined();
    expect(Object.keys(back.sections[0].segments)).toHaveLength(1);
  });
  it("moving into a group with a different measure count is refused", () => {
    const { score, groupId } = ok(detachTracks(twoTracks(), [t2.id])), def = score.sections[0];
    def.segments[groupId].measures.pop();
    expect(moveTrackToGroup(score, t2.id, score.groups[0].id)).toMatchObject({ ok: false });
  });
  it("detach and move do not crash when a section has no segment for a group", () => {
    const s = build([{ [A]: { bars: [[4, 4]] } }, { [A]: { bars: [[4, 4]] }, [B]: { bars: [[4, 4]] } }]);
    expect(detachTracks(s, ["t:A" as Id]).ok).toBe(true);
    expect(moveTrackToGroup(s, "t:B" as Id, A)).toMatchObject({ ok: true });
    expect(moveTrackToGroup(s, "t:A" as Id, B)).toMatchObject({ ok: false, error: { code: "STRUCTURE_DIFFERS" } });
  });
});
