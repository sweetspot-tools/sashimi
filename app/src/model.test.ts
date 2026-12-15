import { describe, expect, it } from "vitest";
import { type Bar, setRepeat } from "./model";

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
