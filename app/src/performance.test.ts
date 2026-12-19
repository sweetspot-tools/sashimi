import { describe, expect, it } from "vitest";
import { bt, songOf } from "./fixtures";
import { editAtWritten, isReadOnly, performanceRows, performanceSong } from "./performance";

const song = (n: number) => songOf([Array.from({ length: n }, () => [[bt(4, "6/0")]])]);

describe("performance rows", () => {
  it("expands a two-time repeat and numbers the passes", () => {
    const s = song(4);
    s.bars[0].repeatStart = true; s.bars[1].repeatEnd = 2;
    expect(performanceRows(s).map(c => `${c.bar}.${c.pass}`)).toEqual(["0.1", "1.1", "0.2", "1.2", "2.1", "3.1"]);
  });
  it("lays the cells one after the other on the time axis", () => {
    const s = song(2);
    s.bars[0].repeatStart = true; s.bars[1].repeatEnd = 2;
    const rows = performanceRows(s);
    expect(rows[0].start).toBe(0);
    rows.slice(1).forEach((c, i) => expect(c.start).toBeCloseTo(rows[i].start + rows[i].dur, 9));
  });
  it("numbers the passes through endings", () => {
    const s = song(3);
    s.bars[0].repeatStart = true; s.bars[1].ending = [1]; s.bars[1].repeatEnd = 2; s.bars[2].ending = [2];
    expect(performanceRows(s).map(c => `${c.bar}.${c.pass}`)).toEqual(["0.1", "1.1", "0.2", "2.2"]);
  });
  it("a song without repeats is one pass", () => {
    expect(performanceRows(song(3)).map(c => `${c.bar}.${c.pass}`)).toEqual(["0.1", "1.1", "2.1"]);
  });
});

describe("edit at written position", () => {
  it("a pass-2 cell leads back to the written bar and names the pass", () => {
    expect(editAtWritten({ bar: 0, pass: 2, start: 4, dur: 2 })).toEqual({ bar: 0, pass: 2, cursor: { bar: 0, beat: 0 } });
  });
  it("leads to the written bar, not the position in the expansion", () => {
    expect(editAtWritten({ bar: 3, pass: 1, start: 9, dur: 2 }).cursor.bar).toBe(3);
  });
});

describe("read-only", () => {
  it("performance mode is read-only", () => expect(isReadOnly("performance")).toBe(true));
  it("written mode is not", () => expect(isReadOnly("written")).toBe(false));
});

describe("performance song", () => {
  const rep = () => { const s = song(3); s.bars[0].repeatStart = true; s.bars[1].repeatEnd = 2; return s; };
  it("has one bar per cell on every track, without repeat signs", () => {
    const p = performanceSong(rep());
    expect(p.bars).toHaveLength(5);
    expect(p.tracks[0].bars).toHaveLength(5);
    expect(p.bars.some(b => b.repeatStart || b.repeatEnd || b.ending)).toBe(false);
  });
  it("has no endings either", () => {
    const s = song(3);
    s.bars[0].repeatStart = true; s.bars[1].ending = [1]; s.bars[1].repeatEnd = 2; s.bars[2].ending = [2];
    expect(performanceSong(s).bars.some(b => b.ending)).toBe(false);
    expect(s.bars[1].ending).toEqual([1]);
  });
  it("shows the written content again for each pass and leaves the song alone", () => {
    const s = rep(), p = performanceSong(s);
    expect(p.tracks[0].bars[2]).toBe(s.tracks[0].bars[0]);
    expect(s.bars).toHaveLength(3);
    expect(s.bars[0].repeatStart).toBe(true);
  });
  it("is the same object for the same song", () => {
    const s = rep();
    expect(performanceSong(s)).toBe(performanceSong(s));
  });
});
