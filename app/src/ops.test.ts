import { describe, expect, it } from "vitest";
import { bt, songOf, ticks } from "./fixtures";
import { Beat } from "./model";
import { clearRange } from "./ops";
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
