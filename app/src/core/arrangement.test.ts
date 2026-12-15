import { describe, expect, it } from "vitest";
import { deleteInstance, detachFully, detachTracks, duplicateAsVariation, instancePath, linkedDuplicate, moveInstance, swapInstances, unusedSections, assertNoNesting } from "./arrangement";
import { build, score1 } from "./fixtures";
import { rat } from "./rational";
import { addTrack } from "./groups";
import type { Id, Result, Score, Track } from "./types";

const ok = <T,>(r: Result<T>): T => { if (!r.ok) throw new Error(r.error.message); return r.value; };
const t2: Track = { id: "t:extra" as Id, name: "Basso" };
/** Tre sezioni A, B, C una volta ciascuna; due tracce; un marcatore locale in A e uno globale sulla seconda istanza. */
function three(): Score {
  const s = ok(addTrack(score1(), t2)), a = s.sections[0];
  a.content[t2.id] = structuredClone(a.content[s.tracks[0].id]);
  const b = { ...structuredClone(a), id: "s:B" as Id, name: "B" }, c = { ...structuredClone(a), id: "s:C" as Id, name: "C" };
  s.sections.push(b, c);
  s.arrangement.push({ id: "i:B" as Id, defId: b.id }, { id: "i:C" as Id, defId: c.id });
  a.markers.push({ id: "mk:local" as Id, offset: { n: 0, d: 1 }, name: "riff" });
  s.markers.push({ id: "mk:global" as Id, name: "bridge", position: { segment: "i:B" as Id, offset: { n: 0, d: 1 } } });
  return s;
}
const ids = (s: Score) => s.arrangement.map(i => i.id);

describe("arrangement operations", () => {
  const s = three(), [i0, i1, i2] = ids(s);
  it("move, swap, linked duplicate and delete never copy measure content", () => {
    for (const op of [moveInstance(s, i1, 2), swapInstances(s, i0, i2), linkedDuplicate(s, i1, 3), deleteInstance(s, i1)])
      expect(ok(op).sections.map(d => d.segments)).toEqual(s.sections.map(d => d.segments));
  });
  it("move puts the instance at the final index", () => expect(ids(ok(moveInstance(s, i0, 2)))).toEqual([i1, i2, i0]));
  it("swap exchanges two instances", () => expect(ids(ok(swapInstances(s, i0, i2)))).toEqual([i2, i1, i0]));
  it("linked duplicate adds an occurrence of the same definition with a distinct instance path", () => {
    const v = ok(linkedDuplicate(s, i1, 3)), copy = v.arrangement[3];
    expect(copy.defId).toBe(s.arrangement[1].defId);
    expect(instancePath(v, copy.id)).not.toEqual(instancePath(v, i1));
    expect(v.sections).toHaveLength(3);
  });
  it("variation is an independent deep copy with provenance and no live link", () => {
    const src = s.sections[0], frozenSource = { ...s, sections: [{ ...src, state: "frozen" as const, revision: 3 }, ...s.sections.slice(1)] };
    const v = ok(duplicateAsVariation(frozenSource, i0, 1)), made = v.sections.at(-1)!;
    expect(made).toMatchObject({ state: "editable", provenance: { sourceId: src.id, sourceRevision: 3 } });
    expect(made.name).toBe("A 2");
    expect(made.id).not.toBe(src.id);
    expect(v.sections[0]).toEqual(frozenSource.sections[0]);
    expect(v.arrangement[1].defId).toBe(made.id);
  });
  it("a second variation takes the next free name", () => {
    const v = ok(duplicateAsVariation(ok(duplicateAsVariation(s, i0, 1)), i0, 1));
    expect(v.sections.map(d => d.name)).toEqual(expect.arrayContaining(["A 2", "A 3"]));
  });
  it("deleting one occurrence keeps a definition used elsewhere", () => {
    const v = ok(deleteInstance(ok(linkedDuplicate(s, i1, 3)), i1));
    expect(v.sections).toHaveLength(3);
    expect(unusedSections(v)).toEqual([]);
  });
  it("deleting the last occurrence keeps the definition and lists it as unused", () => {
    const v = ok(deleteInstance(s, i1));
    expect(v.sections).toHaveLength(3);
    expect(unusedSections(v).map(d => d.name)).toEqual(["B"]);
  });
  it("full detach makes an editable independent definition and the source keeps its state", () => {
    const src = { ...s, sections: [{ ...s.sections[0], state: "frozen" as const }, ...s.sections.slice(1)] };
    const v = ok(detachFully(src, i0)), d = v.sections.find(x => x.id === v.arrangement[0].defId)!;
    expect(d.state).toBe("editable");
    expect(d.id).not.toBe(src.sections[0].id);
    expect(v.sections.find(x => x.id === src.sections[0].id)!.state).toBe("frozen");
  });
  it("selective detach copies only the selected track and leaves segments and other tracks linked", () => {
    const r = ok(detachTracks(s, i0, [t2.id]));
    expect(r.sections).toHaveLength(s.sections.length);
    expect(r.arrangement[0].trackOverrides![t2.id]).toBeDefined();
    expect(r.arrangement[0].trackOverrides![s.tracks[0].id]).toBeUndefined();
    expect(r.arrangement[0].defId).toBe(s.arrangement[0].defId);
  });
  it("section markers move with the instance, global markers stay at their global position", () => {
    const v = ok(moveInstance(s, i0, 2));
    expect(v.sections.find(d => d.id === v.arrangement[2].defId)!.markers[0].id).toBe("mk:local");
    expect(v.arrangement.findIndex(i => i.id === v.markers[0].position.segment)).toBe(s.arrangement.findIndex(i => i.id === s.markers[0].position.segment));
  });
  it("an op on an unknown instance returns an error and leaves the score untouched", () => {
    const before = JSON.stringify(s);
    expect(moveInstance(s, "x" as Id, 0)).toMatchObject({ ok: false });
    expect(JSON.stringify(s)).toBe(before);
  });
  it("a definition that contains a section instance is diagnosed as nesting", () => {
    const d = { ...s.sections[0], instances: [{ id: "i:in" }] };
    expect(assertNoNesting(d).map(x => x.code)).toEqual(["SECTION_NESTING"]);
    expect(assertNoNesting(s.sections[0])).toEqual([]);
  });
  it("a global marker keeps its position on the global axis when sections have different lengths", () => {
    const bars = (n: number): [number, number][] => Array.from({ length: n }, () => [4, 4] as [number, number]);
    const u = build([{ "g:A": { bars: bars(1) } }, { "g:A": { bars: bars(3) } }, { "g:A": { bars: bars(1) } }]);
    u.markers.push({ id: "mk:g" as Id, name: "G", position: { segment: "i:2" as Id, offset: rat(0) } });
    const v = ok(moveInstance(u, "i:1" as Id, 2));
    expect(v.arrangement.map(i => i.id)).toEqual(["i:0", "i:2", "i:1"]);
    expect(v.markers[0].position).toEqual({ segment: "i:1", offset: rat(2) });
  });
  it("a global marker whose instance is deleted lands on the instance that now covers its position", () => {
    const u = build([{ "g:A": { bars: [[4, 4], [4, 4]] } }, { "g:A": { bars: [[4, 4]] } }]);
    u.markers.push({ id: "mk:g" as Id, name: "G", position: { segment: "i:0" as Id, offset: rat(1, 2) } });
    const v = ok(deleteInstance(u, "i:0" as Id));
    expect(v.markers[0].position.segment).toBe("i:1");
  });
  it("a marker on an unknown instance is left alone", () => {
    const u = build([{ "g:A": { bars: [[4, 4]] } }, { "g:A": { bars: [[4, 4]] } }]);
    u.markers.push({ id: "mk:g" as Id, name: "G", position: { segment: "i:gone" as Id, offset: rat(0) } });
    expect(ok(moveInstance(u, "i:0" as Id, 1)).markers[0].position.segment).toBe("i:gone");
  });
});
