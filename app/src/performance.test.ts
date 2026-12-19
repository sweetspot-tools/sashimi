import { describe, expect, it } from "vitest";
import { bt, songOf } from "./fixtures";
import { cellAt, editAtWritten, isReadOnly, performanceRows, performanceSong, stepCell } from "./performance";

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

describe("which played bar is sounding", () => {
  const rows = [{ bar: 0, pass: 1, start: 0, dur: 2 }, { bar: 1, pass: 1, start: 2, dur: 2 }, { bar: 0, pass: 2, start: 4, dur: 2 }];
  it("is the last one that has already started", () => {
    expect([0, 1.9, 2, 3.5, 4, 5.9].map(s => cellAt(rows, s))).toEqual([0, 0, 1, 1, 2, 2]);
  });
  it("tells the pass apart: the same written bar sounds twice, in two different cells", () => {
    expect(cellAt(rows, 0.5)).not.toBe(cellAt(rows, 4.5));
    expect(rows[cellAt(rows, 4.5)].bar).toBe(rows[cellAt(rows, 0.5)].bar);
  });
  it("stays on the last cell after the end and on the first before the start", () => {
    expect(cellAt(rows, 99)).toBe(2);
    expect(cellAt(rows, -1)).toBe(0);
  });
  it("is -1 when nothing sounds", () => expect(cellAt([], 1)).toBe(-1));
});

describe("stepping through the played bars", () => {
  it("moves by one and stops at both ends", () => {
    expect(stepCell(5, 2, 1)).toBe(3);
    expect(stepCell(5, 2, -1)).toBe(1);
    expect(stepCell(5, 4, 1)).toBe(4);
    expect(stepCell(5, 0, -1)).toBe(0);
  });
  it("starts from the first going forward and from the last going back when none is chosen", () => {
    expect(stepCell(5, null, 1)).toBe(0);
    expect(stepCell(5, null, -1)).toBe(4);
  });
  it("starts from the first when the step is zero and none is chosen", () => expect(stepCell(5, null, 0)).toBe(0));
  it("chooses nothing when there are no cells", () => expect(stepCell(0, null, 1)).toBeNull());
  it("keeps a chosen cell that no longer exists inside the row", () => expect(stepCell(3, 9, 1)).toBe(2));
});
