import { describe, expect, it } from "vitest";
import { Note, newTrack, placeMidi } from "../model";
import { alternatives, toggleFret } from "./insert";

describe("fret toggling", () => {
  it("another fret on the same string replaces", () => expect(toggleFret([{ s: 2, f: 5 }], 2, 7)).toMatchObject({ action: "replace", notes: [{ s: 2, f: 7 }] }));
  it("a fret on another string adds", () => {
    const r = toggleFret([{ s: 2, f: 5 }], 3, 5);
    expect(r.action).toBe("add");
    expect(r.notes.map(n => n.s)).toEqual([3, 2]);
  });
  it("the already active fret removes only that note", () => expect(toggleFret([{ s: 2, f: 5 }, { s: 3, f: 5 }], 2, 5)).toMatchObject({ action: "remove", notes: [{ s: 3, f: 5 }] }));
  it("three strings build one chord", () => {
    let n: Note[] = [];
    for (const [s, f] of [[5, 0], [4, 2], [3, 2]]) n = toggleFret(n, s, f).notes;
    expect(n).toHaveLength(3);
    expect(n.map(x => x.s)).toEqual([5, 4, 3]);
  });
  it("removing the last note leaves an empty list", () => expect(toggleFret([{ s: 2, f: 5 }], 2, 5)).toEqual({ action: "remove", notes: [] }));
  it("does not change its input", () => {
    const input: Note[] = [{ s: 2, f: 5 }, { s: 3, f: 5 }], before = JSON.stringify(input);
    toggleFret(input, 2, 7);
    toggleFret(input, 2, 5);
    toggleFret(input, 4, 1);
    expect(JSON.stringify(input)).toBe(before);
  });
  it("a replacement keeps the identity and the other attributes of the note, and drops its tie", () => {
    const r = toggleFret([{ s: 2, f: 5, id: "n1", hopo: true, tie: true, accent: "accent" }], 2, 7);
    expect(r.notes[0]).toEqual({ s: 2, f: 7, id: "n1", hopo: true, accent: "accent" });
  });
  it("replacing an active fret can be asked not to remove it", () => {
    expect(toggleFret([{ s: 2, f: 5 }], 2, 5, false)).toMatchObject({ action: "replace", notes: [{ s: 2, f: 5 }] });
  });
  it("a note that keeps its attributes when another string is added", () => {
    const r = toggleFret([{ s: 2, f: 5, id: "n1", accent: "accent" }], 3, 5);
    expect(r.notes.find(n => n.s === 2)).toEqual({ s: 2, f: 5, id: "n1", accent: "accent" });
  });
});

describe("fingering alternatives", () => {
  it("lists every playable position for a pitch", () => {
    const t = newTrack("electric", "G", 1, "#000");
    expect(alternatives(t, 64, []).map(p => [p.s, p.f])).toContainEqual([1, 5]);
    expect(alternatives(t, 64, []).map(p => [p.s, p.f])).toEqual([[0, 0], [1, 5], [2, 9], [3, 14], [4, 19], [5, 24]].sort((a, b) => Math.abs(a[1] - 3) - Math.abs(b[1] - 3) || a[0] - b[0]));
    expect(alternatives(t, 64, [0])).not.toContainEqual(expect.objectContaining({ s: 0 }));
  });
  it("puts the position nearest to the hand first", () => {
    const t = newTrack("electric", "G", 1, "#000");
    expect(alternatives(t, 64, [], 12)[0]).toEqual({ s: 3, f: 14 });
    expect(alternatives(t, 64, [], 24)[0]).toEqual({ s: 5, f: 24 });
    expect(alternatives(t, 64, [])[0]).toEqual({ s: 1, f: 5 });
  });
  it("two positions equally near the hand are ordered by string, so the order is stable", () => {
    const t = newTrack("electric", "G", 1, "#000");
    expect(alternatives(t, 64, [], 7).slice(0, 2)).toEqual([{ s: 1, f: 5 }, { s: 2, f: 9 }]);
  });
  it("an unreachable pitch has no alternative", () => {
    expect(alternatives(newTrack("bass", "B", 1, "#000"), 100, [])).toEqual([]);
    expect(alternatives(newTrack("electric", "G", 1, "#000"), 20, [])).toEqual([]);
  });
  it("respects capo", () => {
    const t = newTrack("electric", "G", 1, "#000");
    t.capo = 2;
    expect(alternatives(t, 66, []).find(p => p.s === 0)).toEqual({ s: 0, f: 0 });
    expect(alternatives(t, 65, [])).not.toContainEqual(expect.objectContaining({ s: 0 }));
  });
  it("frets run 0 to 24", () => {
    const t = newTrack("electric", "G", 1, "#000");
    for (const p of alternatives(t, 64, [])) { expect(p.f).toBeGreaterThanOrEqual(0); expect(p.f).toBeLessThanOrEqual(24); }
    expect(alternatives(t, 40 + 25, []).find(p => p.s === 5)).toBeUndefined();
  });
  it("a keyboard has one position, the first free key line, with the pitch as its fret", () => {
    const k = newTrack("keys", "P", 1, "#000");
    expect(alternatives(k, 60, [])).toEqual([{ s: 0, f: 60 }]);
    expect(alternatives(k, 60, [0])).toEqual([{ s: 1, f: 60 }]);
  });
  it("its first choice is the position the keyboard places by default", () => {
    for (const kind of ["electric", "bass", "keys"] as const) {
      const t = newTrack(kind, "x", 1, "#000");
      for (let m = 28; m < 90; m += 3) for (const used of [[], [0], [1, 2]]) expect(alternatives(t, m, used, 5)[0] ?? null).toEqual(placeMidi(m, t, used, 5));
    }
  });
});
