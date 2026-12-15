import { describe, expect, it } from "vitest";
import { newTrack } from "./model";
import { remap } from "./track";

describe("remap", () => {
  it("keeps a note that cannot be played on the new strings and counts it", () => {
    const t = newTrack("electric", "", 1, "#000");
    t.bars[0] = [[{ d: 4, notes: [{ s: 5, f: 0 }] }]] as never;
    const rows = t.strings.slice(0, 5).map((m, i) => ({ m, from: i }));
    const r = remap(t, { kind: "electric", capo: 0 }, rows, "pitch");
    const notes = r.bars[0][0][0].notes;
    expect(notes).toHaveLength(1);
    expect(r.lost).toBe(1);
    expect(notes[0].s).toBeLessThan(5);
  });
  it("puts a kept note on a free string, never on one already used by the beat", () => {
    const t = newTrack("electric", "", 1, "#000");
    t.bars[0] = [[{ d: 4, notes: [{ s: 4, f: 0 }, { s: 5, f: 0 }] }]] as never;
    const rows = t.strings.slice(0, 5).map((m, i) => ({ m, from: i }));
    const r = remap(t, { kind: "electric", capo: 0 }, rows, "pitch"), notes = r.bars[0][0][0].notes;
    expect(r.lost).toBe(1);
    expect(new Set(notes.map(n => n.s)).size).toBe(2);
  });
});
