import { describe, expect, it } from "vitest";
import { bt, songOf } from "./fixtures";
import { restore, snapshot } from "./snapshot";
import { parseScore, serializeScore } from "./score";

const song = () => songOf([[0, 1].map(() => [[bt(4, "6/0")]])]);

describe("snapshot of the structure mode", () => {
  it("carries the structure mode and the groups", () => {
    const s = song();
    s.structure = "independent";
    s.groups = [{ id: "a", ts: [4, 4], bars: 2 }];
    const snap = snapshot(s, null);
    expect(snap.structure).toBe("independent");
    expect(snap.groups).toEqual([{ id: "a", ts: [4, 4], bars: 2 }]);
  });
  it("a change of structure mode alone is a new snapshot", () => {
    const s = song(), a = snapshot(s, null);
    expect(snapshot(s, a)).toBe(a);
    s.structure = "independent";
    const b = snapshot(s, a);
    expect(b).not.toBe(a);
    delete s.structure;
    expect(snapshot(s, b).structure).toBeUndefined();
  });
  it("a change of groups alone is a new snapshot", () => {
    const s = song(), a = snapshot(s, null);
    s.groups = [{ id: "a", ts: [4, 4], bars: 2 }];
    expect(snapshot(s, a)).not.toBe(a);
  });
  it("the same groups give the same snapshot", () => {
    const s = song();
    s.groups = [{ id: "a", ts: [4, 4], bars: 2 }];
    const a = snapshot(s, null);
    expect(snapshot(s, a)).toBe(a);
  });
  it("restoring brings the structure mode back", () => {
    const s = song();
    s.structure = "independent";
    const snap = snapshot(s, null);
    const was = snapshot(song(), null);
    expect(restore(snap, s).structure).toBe("independent");
    expect(restore(was, s).structure).toBeUndefined();
  });
  it("carries the anchors, and a change of anchors alone is a new snapshot", () => {
    const s = song();
    s.anchors = [{ at: { a: 0, b: 0 } }];
    const a = snapshot(s, null);
    expect(a.anchors).toEqual([{ at: { a: 0, b: 0 } }]);
    expect(snapshot(s, a)).toBe(a);
    s.anchors = [{ at: { a: 1, b: 1 } }];
    expect(snapshot(s, a)).not.toBe(a);
    expect(restore(a, s).anchors).toEqual([{ at: { a: 0, b: 0 } }]);
  });
  it("a snapshot taken without it has none", () => {
    expect("structure" in snapshot(song(), null)).toBe(false);
    expect("groups" in snapshot(song(), null)).toBe(false);
  });
});

describe("the structure mode in the file", () => {
  it("round-trips", () => {
    const s = song();
    s.structure = "independent";
    expect(parseScore(serializeScore(s)).structure).toBe("independent");
  });
  it("refuses a value it does not know", () => {
    const s = song() as unknown as Record<string, unknown>;
    s.structure = "mixed";
    expect(() => parseScore(JSON.stringify(s))).toThrow(/struttura/);
  });
});
