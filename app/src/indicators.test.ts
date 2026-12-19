import { describe, expect, it } from "vitest";
import { bt } from "./fixtures";
import { Bar, Song, newTrack } from "./model";
import { MAX_INDICATORS, indicatorsAt } from "./indicators";

const full = () => bt(1, "6/0");
/** Un brano di una traccia: ogni battuta ha le proprietà date e, se `filled`, una voce completa. */
const song = (bars: Partial<Bar>[], filled = true): Song => {
  const s: Song = { title: "x", artist: "", bars: bars.map(b => ({ ts: [4, 4], key: 0, ...b })), tracks: [newTrack("electric", "Chitarra", bars.length, "#fff")] };
  if (filled) s.tracks[0].bars = bars.map(() => [[full()]]);
  return s;
};
const plain = () => song([{}]);

describe("indicatorsAt: events", () => {
  it("one events indicator however many events the bar has", () => {
    const r = indicatorsAt(song([{ tempo: 90, key: 2, section: "Strofa", repeatStart: true }]), 0);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ category: "events", count: 4 });
    expect(r[0].detail).toHaveLength(4);
  });
  it("a plain bar has no indicator", () => {
    expect(indicatorsAt(plain(), 0)).toEqual([]);
  });
  it("a key or time signature counts only where it changes", () => {
    const s = song([{ key: 2 }, { key: 2 }, { key: 2, ts: [3, 4] }, { key: 2, ts: [3, 4] }], false);
    expect([0, 1, 2, 3].map(i => indicatorsAt(s, i)[0]?.count ?? 0)).toEqual([1, 0, 1, 0]);
  });
  it("the first bar is compared with 4/4 in C", () => {
    expect(indicatorsAt(song([{ ts: [6, 8] }], false), 0)[0].count).toBe(1);
    expect(indicatorsAt(song([{ ts: [4, 4], key: 0 }]), 0)).toEqual([]);
  });
  it("counts tempo, repeat end, ending, double bar, sign and section", () => {
    const s = song([{ tempo: 100 }, { repeatEnd: 2 }, { ending: [1] }, { double: true }, { sign: "coda" }, { section: "Ponte" }], false);
    expect([0, 1, 2, 3, 4, 5].map(i => indicatorsAt(s, i)[0]?.count)).toEqual([1, 1, 1, 1, 1, 1]);
  });
  it("a change of the lower number of the time signature is an event too", () => {
    expect(indicatorsAt(song([{ ts: [4, 8] }], false), 0)[0].count).toBe(1);
  });
  it("an empty list of endings is not an event", () => {
    expect(indicatorsAt(song([{ ending: [] }]), 0)).toEqual([]);
  });
  it("a section with no name is not an event", () => {
    expect(indicatorsAt(song([{ section: "" }]), 0)).toEqual([]);
  });
  it("a bar that is not there has none", () => {
    expect(indicatorsAt(plain(), 9)).toEqual([]);
  });
});

describe("indicatorsAt: state", () => {
  it("an incomplete bar adds a state indicator, an empty plain bar adds none", () => {
    const s = song([{}, {}], false);
    s.tracks[0].bars[0] = [[bt(4, "6/0")]];
    expect(indicatorsAt(s, 0)).toMatchObject([{ category: "state", count: 1 }]);
    expect(indicatorsAt(s, 1)).toEqual([]);
  });
  it("an overfull bar is a state too, and the detail names the track", () => {
    const s = song([{}], false);
    s.tracks[0].bars[0] = [[full(), bt(4, "6/0")]];
    const r = indicatorsAt(s, 0);
    expect(r[0].category).toBe("state");
    expect(r[0].detail[0]).toContain("Chitarra");
    expect(r[0].detail[0]).toMatch(/too many/i);
  });
  it("a complete bar is not a state", () => {
    expect(indicatorsAt(plain(), 0)).toEqual([]);
  });
  it("each voice that does not add up counts once, across tracks", () => {
    const s = song([{}], false);
    s.tracks.push(newTrack("bass", "Basso", 1, "#000"));
    s.tracks[0].bars[0] = [[bt(4, "6/0")], [bt(2, "6/0")]];
    s.tracks[1].bars[0] = [[bt(8, "4/0")]];
    expect(indicatorsAt(s, 0)[0]).toMatchObject({ category: "state", count: 3 });
  });
});

describe("indicatorsAt: extras and order", () => {
  it("experiments get their own indicator", () => {
    expect(indicatorsAt(plain(), 0, { experiments: 2 })).toMatchObject([{ category: "experiment", count: 2 }]);
  });
  it("open comments and changes waiting for review are state", () => {
    const r = indicatorsAt(plain(), 0, { comments: 2, pendingReview: 1 });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ category: "state", count: 3 });
    expect(r[0].detail).toHaveLength(2);
  });
  it("zero extras show nothing", () => {
    expect(indicatorsAt(plain(), 0, { experiments: 0, comments: 0, pendingReview: 0 })).toEqual([]);
  });
  it("lists events, experiment, state in that order", () => {
    const s = song([{ tempo: 90 }], false);
    s.tracks[0].bars[0] = [[bt(4, "6/0")]];
    expect(indicatorsAt(s, 0, { experiments: 1 }).map(i => i.category)).toEqual(["events", "experiment", "state"]);
  });
});

describe("indicatorsAt: limit", () => {
  it("three by default, one per category, so nothing overflows", () => {
    expect(MAX_INDICATORS).toBe(3);
    const s = song([{ tempo: 90 }], false);
    s.tracks[0].bars[0] = [[bt(4, "6/0")]];
    const r = indicatorsAt(s, 0, { experiments: 1, comments: 4 });
    expect(r).toHaveLength(3);
    expect(r.some(i => i.overflow)).toBe(false);
  });
  it("never more than the limit; extras are folded into an overflow entry", () => {
    const r = indicatorsAt(song([{ tempo: 90 }]), 0, { experiments: 2, comments: 1 }, 2);
    expect(r).toHaveLength(2);
    expect(r[0].category).toBe("events");
    expect(r[1]).toMatchObject({ overflow: true, count: 3, category: "experiment" });
    expect(r[1].detail).toHaveLength(2);
  });
  it("what fits is not folded", () => {
    const r = indicatorsAt(song([{ tempo: 90 }]), 0, { experiments: 2 }, 2);
    expect(r.map(i => i.category)).toEqual(["events", "experiment"]);
    expect(r.some(i => i.overflow)).toBe(false);
  });
  it("a limit of one folds everything beyond the only slot, and a limit under one counts as one", () => {
    const r = indicatorsAt(song([{ tempo: 90 }]), 0, { experiments: 1, comments: 1 }, 1);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ overflow: true, count: 3 });
    expect(indicatorsAt(song([{ tempo: 90 }]), 0, { experiments: 1 }, 0)).toHaveLength(1);
  });
});
