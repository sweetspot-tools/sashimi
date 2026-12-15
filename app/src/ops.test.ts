import { describe, expect, it } from "vitest";
import { bt, songOf, ticks } from "./fixtures";
import { Beat } from "./model";
import { clearBeat, clearMeasureContent, clearRange, deleteNote } from "./ops";
import { Selection, expandAtomic } from "./selection";

const e3 = (notes = ""): Beat => bt(8, notes, { tup: [3, 2] });
const sel = (fromTick: number, toTick: number, bar = 0): Selection => ({ level: "range", from: { bar, tick: fromTick }, to: { bar, tick: toTick }, scope: { kind: "current" } });
const Q4 = 20160;

describe("atomic groups", () => {
  const song = () => songOf([[[[bt(4), e3(), e3(), e3(), bt(2)]]]]);
  it("partial selection of a triplet expands to all three beats", () => {
    const r = expandAtomic(song(), 0, sel(26880, 33600));
    expect(r.expanded).toBe(true);
    expect([r.sel.from.tick, r.sel.to.tick]).toEqual([20160, 40320]);
  });
  it("a selection that ends inside a group extends to its end, one that starts inside extends back", () => {
    const a = expandAtomic(song(), 0, sel(0, 26880));
    expect([a.sel.from.tick, a.sel.to.tick]).toEqual([0, 40320]);
    const b = expandAtomic(song(), 0, sel(33600, 60480));
    expect([b.sel.from.tick, b.sel.to.tick]).toEqual([20160, 60480]);
  });
  it("a selection on whole quarters is not expanded", () => {
    const r = expandAtomic(songOf([[[[bt(4), bt(4), bt(4), bt(4)]]]]), 0, sel(Q4, 3 * Q4));
    expect(r.expanded).toBe(false);
    expect([r.sel.from.tick, r.sel.to.tick]).toEqual([Q4, 3 * Q4]);
  });
  it("six triplet eighths are two groups of three", () => {
    const s = songOf([[[[e3(), e3(), e3(), e3(), e3(), e3(), bt(2)]]]]);
    const r = expandAtomic(s, 0, sel(26880, 33600));
    expect([r.sel.from.tick, r.sel.to.tick]).toEqual([20160, 40320]);
  });
});

describe("clearRange", () => {
  it("a note starting before the range is shortened and no new attack appears after it", () => {
    const s = songOf([[[[bt(2, "6/0"), bt(2)]]]]);
    const r = clearRange(s, [0], { bar: 0, tick: Q4 }, { bar: 0, tick: 2 * Q4 });
    expect(r.ok).toBe(true);
    const v = s.tracks[0].bars[0][0];
    expect(v.map(b => b.d)).toEqual([4, 4, 2]);
    expect(v.map(b => b.notes.length)).toEqual([1, 0, 0]);
    expect(ticks(v)).toBe(4 * Q4);
  });
  it("a beat that starts inside the range and ends after it is emptied whole", () => {
    const s = songOf([[[[bt(4), bt(2, "6/0"), bt(4)]]]]);
    clearRange(s, [0], { bar: 0, tick: Q4 }, { bar: 0, tick: 2 * Q4 });
    const v = s.tracks[0].bars[0][0];
    expect(v.every(b => b.notes.length === 0)).toBe(true);
    expect(ticks(v)).toBe(4 * Q4);
  });
  it("ties: clearing the source removes an orphan tie, even across the barline", () => {
    const s = songOf([[[[bt(4), bt(4), bt(4), bt(4, "6/0")]], [[bt(4, "6/0", {}), bt(4), bt(4), bt(4)]]]]);
    s.tracks[0].bars[1][0][0].notes[0].tie = true;
    clearRange(s, [0], { bar: 0, tick: 3 * Q4 }, { bar: 0, tick: 4 * Q4 });
    expect(s.tracks[0].bars[1][0][0].notes[0].tie).toBeUndefined();
  });
  it("a tie whose source survives is kept", () => {
    const s = songOf([[[[bt(4), bt(4, "6/0"), bt(4), bt(4, "6/0")]], [[bt(4, "6/0"), bt(4), bt(4), bt(4)]]]]);
    s.tracks[0].bars[1][0][0].notes[0].tie = true;
    clearRange(s, [0], { bar: 0, tick: Q4 }, { bar: 0, tick: 2 * Q4 });
    expect(s.tracks[0].bars[1][0][0].notes[0].tie).toBe(true);
  });
  it("a tie inside the range's own bar loses its tie when the source is cleared", () => {
    const s = songOf([[[[bt(4, "6/0"), bt(4, "6/0"), bt(4), bt(4)]]]]);
    s.tracks[0].bars[0][0][1].notes[0].tie = true;
    clearRange(s, [0], { bar: 0, tick: 0 }, { bar: 0, tick: Q4 });
    expect(s.tracks[0].bars[0][0][1].notes[0].tie).toBeUndefined();
  });
  it("clearRange never changes bars.length and works over several bars and tracks", () => {
    const s = songOf([[[[bt(4, "6/0"), bt(4, "6/0"), bt(4, "6/0"), bt(4, "6/0")]], [[bt(1, "6/0")]]], [[[bt(1, "5/0")]], [[bt(1, "5/0")]]]]);
    clearRange(s, [0], { bar: 0, tick: 2 * Q4 }, { bar: 1, tick: 2 * Q4 });
    expect(s.bars).toHaveLength(2);
    expect(s.tracks[0].bars[0][0].map(b => b.notes.length)).toEqual([1, 1, 0, 0]);
    expect(s.tracks[0].bars[1][0].map(b => b.notes.length)).toEqual([0]);
    expect(s.tracks[1].bars[0][0][0].notes).toHaveLength(1);
  });
  it("an unknown track is refused without changing anything", () => {
    const s = songOf([[[[bt(4, "6/0")]]]]), before = structuredClone(s);
    expect(clearRange(s, [3], { bar: 0, tick: 0 }, { bar: 0, tick: Q4 })).toMatchObject({ ok: false });
    expect(s).toEqual(before);
  });
});

describe("deletion hierarchy", () => {
  it("deleteNote keeps the other chord notes", () => {
    const s = songOf([[[[bt(4, "6/0 5/2"), bt(4)]]]]);
    expect(deleteNote(s, 0, { bar: 0, voice: 0, beat: 0 }, 5).ok).toBe(true);
    const v = s.tracks[0].bars[0][0];
    expect(v[0].notes).toEqual([{ s: 4, f: 2 }]);
    expect(v).toHaveLength(2);
  });
  it("deleteNote on an absent string changes nothing and is not a clear", () => {
    const s = songOf([[[[bt(4, "6/0 5/2")]]]]), before = structuredClone(s);
    expect(deleteNote(s, 0, { bar: 0, voice: 0, beat: 0 }, 1)).toMatchObject({ ok: false });
    expect(s).toEqual(before);
  });
  it("deleteNote drops the tie of a note that continued the deleted one", () => {
    const s = songOf([[[[bt(4, "6/0"), bt(4, "6/0")]]]]);
    s.tracks[0].bars[0][0][1].notes[0].tie = true;
    deleteNote(s, 0, { bar: 0, voice: 0, beat: 0 }, 5);
    expect(s.tracks[0].bars[0][0][1].notes[0].tie).toBeUndefined();
  });
  it("clearBeat keeps the duration", () => {
    const s = songOf([[[[bt(4, "6/0"), bt(4, "6/0"), bt(4, "6/0"), bt(4, "6/0")]]]]);
    clearBeat(s, 0, { bar: 0, voice: 0, beat: 1 });
    const v = s.tracks[0].bars[0][0];
    expect(v).toHaveLength(4);
    expect(ticks(v)).toBe(80640);
    expect(v[1].notes).toEqual([]);
    expect(v[1].rest).toBeUndefined();
  });
  it("clearMeasureContent only in selected tracks", () => {
    const full = () => [[bt(4, "6/0"), bt(4, "6/0"), bt(4, "6/0"), bt(4, "6/0")]];
    const s = songOf([[full(), full(), full(), full()], [full(), full(), full(), full()]]);
    clearMeasureContent(s, [0], 2);
    expect(s.tracks[0].bars[2]).toEqual([[]]);
    expect(s.tracks[1].bars[2][0]).toHaveLength(4);
    expect(s.bars).toHaveLength(4);
  });
  it("clear never changes the number of bars, delete structural measure is not reachable from it", () => {
    const s = songOf([[[[bt(1, "6/0")]], [[bt(1, "6/0")]]]]);
    clearMeasureContent(s, [0], 0);
    clearBeat(s, 0, { bar: 1, voice: 0, beat: 0 });
    expect(s.bars).toHaveLength(2);
    expect(s.tracks[0].bars).toHaveLength(2);
  });
  it("clearRange can be limited to one voice", () => {
    const s = songOf([[[[bt(1, "6/0")], [bt(1, "5/0")]]]]);
    clearRange(s, [0], { bar: 0, tick: 0 }, { bar: 0, tick: 80640 }, 1);
    expect(s.tracks[0].bars[0][0][0].notes).toHaveLength(1);
    expect(s.tracks[0].bars[0][1][0].notes).toHaveLength(0);
  });
});
