import { describe, expect, it } from "vitest";
import { clicksForBar, meterGroups, precountBars, precountTicks } from "./metronome";
import { Q, emptySong } from "./model";

describe("meterGroups", () => {
  it("4/4 groups as 4 simple beats", () => expect(meterGroups([4, 4])).toEqual([1, 1, 1, 1]));
  it("6/8 is compound: two groups of three", () => expect(meterGroups([6, 8])).toEqual([3, 3]));
  it("7/8 is irregular and defaults to 2+2+3", () => expect(meterGroups([7, 8])).toEqual([2, 2, 3]));
  it("12/8 is four groups of three", () => expect(meterGroups([12, 8])).toEqual([3, 3, 3, 3]));
  it("5/8 is 2+3", () => expect(meterGroups([5, 8])).toEqual([2, 3]));
  it("4/8 and 8/8 group in twos", () => {
    expect(meterGroups([4, 8])).toEqual([2, 2]);
    expect(meterGroups([8, 8])).toEqual([2, 2, 2, 2]);
  });
  it("3/8 is one group", () => expect(meterGroups([3, 8])).toEqual([3]));
  it("a quarter-note meter counts every beat, even 5/4 and 6/4", () => {
    expect(meterGroups([5, 4])).toEqual([1, 1, 1, 1, 1]);
    expect(meterGroups([6, 4])).toEqual([1, 1, 1, 1, 1, 1]);
    expect(meterGroups([3, 2])).toEqual([1, 1, 1]);
  });
  it("covers every beat of the bar", () => {
    for (const d of [2, 4, 8, 16]) for (let n = 1; n <= 15; n++) expect(meterGroups([n, d]).reduce((a, b) => a + b, 0)).toBe(n);
  });
});

describe("clicksForBar", () => {
  it("accents: strong on group 1, medium on later groups", () =>
    expect(clicksForBar([6, 8], 6 * (Q / 2)).map(c => c.accent)).toEqual(["strong", "weak", "weak", "medium", "weak", "weak"]));
  it("4/4 has one strong click and three weak ones", () =>
    expect(clicksForBar([4, 4], 4 * Q).map(c => c.accent)).toEqual(["strong", "weak", "weak", "weak"]));
  it("clicks sit on the denominator beat", () => expect(clicksForBar([6, 8], 6 * (Q / 2)).map(c => c.at)).toEqual([0, 1, 2, 3, 4, 5].map(k => k * (Q / 2))));
  it("7/8 accents 2+2+3", () =>
    expect(clicksForBar([7, 8], 7 * (Q / 2)).map(c => c.accent)).toEqual(["strong", "weak", "medium", "weak", "medium", "weak", "weak"]));
  it("stops where the bar content stops", () => expect(clicksForBar([4, 4], 2 * Q).map(c => c.at)).toEqual([0, Q]));
  it("a short bar with no ticks has no clicks", () => expect(clicksForBar([4, 4], 0)).toEqual([]));
  it("a pickup keeps the grid of the full measure: the clicks fall on its last beats", () => {
    const c = clicksForBar([4, 4], Q, 3 * Q);
    expect(c).toEqual([{ at: 0, accent: "weak" }]);
    expect(clicksForBar([4, 4], 2 * Q, 2 * Q)).toEqual([{ at: 0, accent: "weak" }, { at: Q, accent: "weak" }]);
  });
  it("a pickup that starts on a strong beat keeps its accent", () => expect(clicksForBar([4, 4], 4 * Q, 0)[0].accent).toBe("strong"));
  it("a pickup lead on a group start is medium", () => expect(clicksForBar([6, 8], 3 * (Q / 2), 3 * (Q / 2))[0]).toEqual({ at: 0, accent: "medium" }));
});

describe("precountBars", () => {
  it("precount of zero bars is silent", () => expect(precountBars(emptySong(), 0, 0)).toEqual([]));
  it("two precount bars give two bars of clicks", () => {
    const c = precountBars(emptySong(), 2, 0);
    expect(c).toHaveLength(8);
    expect(c.map(x => x.accent)).toEqual(["strong", "weak", "weak", "weak", "strong", "weak", "weak", "weak"]);
    expect(c[4].at).toBe(4 * Q);
  });
  it("a pickup precount uses the written meter, not a false measure", () => {
    const s = emptySong(); s.bars[0].pickup = true;
    expect(precountBars(s, 1, 0)).toHaveLength(4);
  });
  it("follows the meter of the start bar", () => {
    const s = emptySong(); s.bars[0].ts = [6, 8];
    const c = precountBars(s, 1, 0);
    expect(c.map(x => x.accent)).toEqual(["strong", "weak", "weak", "medium", "weak", "weak"]);
  });
  it("a negative or fractional bar count is read as whole bars, never below zero", () => {
    expect(precountBars(emptySong(), -1, 0)).toEqual([]);
    expect(precountBars(emptySong(), 1.9, 0)).toHaveLength(4);
  });
  it("a start bar out of range falls back to the first bar", () => expect(precountBars(emptySong(), 1, 99)).toHaveLength(4));
});

describe("precount from a later bar", () => {
  it("uses the meter of the bar it starts on", () => {
    const s = emptySong(); s.bars[1].ts = [6, 8];
    expect(precountBars(s, 1, 1)).toHaveLength(6);
    expect(precountBars(s, 1, 0)).toHaveLength(4);
  });
  it("lasts whole bars of that meter", () => {
    const s = emptySong(); s.bars[1].ts = [6, 8];
    expect(precountTicks(s, 2, 1)).toBe(6 * Q);
    expect(precountTicks(s, 2, 0)).toBe(8 * Q);
    expect(precountTicks(s, 0, 0)).toBe(0);
    expect(precountTicks(s, -3, 0)).toBe(0);
    expect(precountTicks(s, 1, 99)).toBe(4 * Q);
  });
});
