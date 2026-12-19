import { describe, expect, it } from "vitest";
import { type Bar, Q, barContentTicks, emptySong, quarterBpm, setRepeat } from "./model";

const bars = (n: number): Bar[] => Array.from({ length: n }, () => ({ ts: [4, 4], key: 0 }));
const show = (b: Bar[]) => b.map(x => `${x.repeatStart ? "S" : ""}${x.repeatEnd ? `E${x.repeatEnd}` : ""}` || ".").join(" ");

describe("setRepeat", () => {
  it("opens on the first bar and closes on the last", () => {
    const b = bars(6);
    setRepeat(b, 1, 3, 3);
    expect(show(b)).toBe(". S . E3 . .");
  });
  it("clears repeat signs inside the area and leaves the ones outside", () => {
    const b = bars(6);
    b[2].repeatStart = true; b[2].repeatEnd = 2; b[4].repeatEnd = 2;
    setRepeat(b, 1, 3, 2);
    expect(show(b)).toBe(". S . E2 E2 .");
  });
  it("accepts a single bar", () => {
    const b = bars(3);
    setRepeat(b, 1, 1, 2);
    expect(show(b)).toBe(". SE2 .");
  });
  it("removes the repeat with fewer than two plays", () => {
    const b = bars(5);
    setRepeat(b, 1, 3, 4);
    setRepeat(b, 1, 3, 1);
    expect(show(b)).toBe(". . . . .");
  });
});

describe("quarterBpm", () => {
  it("normalizes a dotted-quarter unit", () => expect(quarterBpm(80, { d: 4, dots: 1 })).toBe(120));
  it("defaults to the quarter unit", () => expect(quarterBpm(96)).toBe(96));
  it("normalizes an eighth and a half note", () => {
    expect(quarterBpm(200, { d: 8 })).toBe(100);
    expect(quarterBpm(60, { d: 2 })).toBe(120);
  });
});

describe("barContentTicks", () => {
  it("pickup content is the longest voice, not the nominal bar", () => {
    const s = emptySong(); s.bars[0].pickup = true;
    s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0 }] }]];
    expect(barContentTicks(s, 0)).toBe(Q);
  });
  it("a pickup takes the longest voice across voices and tracks", () => {
    const s = emptySong(); s.bars[0].pickup = true;
    s.tracks[0].bars[0] = [[{ d: 8, notes: [] }], [{ d: 4, dots: 1, notes: [] }]];
    expect(barContentTicks(s, 0)).toBe(Q * 1.5);
  });
  it("a non-pickup bar uses its nominal length", () => expect(barContentTicks(emptySong(), 1)).toBe(4 * Q));
  it("a pickup with no content has no length", () => {
    const s = emptySong(); s.bars[0].pickup = true;
    expect(barContentTicks(s, 0)).toBe(0);
  });
});
