import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, normalizePrefs } from "./workspace";
import { MAX_BPM, MIN_BPM, laneSummary, segmentText, setTempo, tempoSegments, toggleOpen } from "./automation";

const seg = (fromBar: number, toBar: number, bpm: number) => ({ fromBar, toBar, bpm });

describe("tempoSegments", () => {
  it("starts at 120 when the first bar has no tempo", () => expect(tempoSegments([{}, {}, { tempo: 90 }, {}])).toEqual([seg(0, 1, 120), seg(2, 3, 90)]));
  it("starts at the tempo of the first bar when it has one", () => expect(tempoSegments([{ tempo: 108 }, {}, { tempo: 116 }])).toEqual([seg(0, 1, 108), seg(2, 2, 116)]));
  it("a bar that repeats the running tempo does not start a new segment", () => expect(tempoSegments([{ tempo: 100 }, { tempo: 100 }, {}, { tempo: 80 }, { tempo: 80 }])).toEqual([seg(0, 2, 100), seg(3, 4, 80)]));
  it("every bar can change the tempo", () => expect(tempoSegments([{ tempo: 60 }, { tempo: 70 }, { tempo: 80 }])).toEqual([seg(0, 0, 60), seg(1, 1, 70), seg(2, 2, 80)]));
  it("no bars, no segments", () => expect(tempoSegments([])).toEqual([]));
  it("one bar, one segment", () => expect(tempoSegments([{}])).toEqual([seg(0, 0, 120)]));
  it("the fallback replaces 120", () => expect(tempoSegments([{}, { tempo: 90 }], 100)).toEqual([seg(0, 0, 100), seg(1, 1, 90)]));
  it("a tempo that is not a positive number is no tempo", () => {
    expect(tempoSegments([{ tempo: 0 }, { tempo: -5 }, { tempo: Number.NaN }, { tempo: Number.POSITIVE_INFINITY }])).toEqual([seg(0, 3, 120)]);
  });
  it("segments cover every bar once, in order", () => {
    const bars = [{}, { tempo: 90 }, {}, {}, { tempo: 150 }, {}];
    const s = tempoSegments(bars);
    expect(s[0].fromBar).toBe(0);
    expect(s[s.length - 1].toBar).toBe(bars.length - 1);
    for (let i = 1; i < s.length; i++) expect(s[i].fromBar).toBe(s[i - 1].toBar + 1);
  });
});

describe("laneSummary", () => {
  it("summary of one segment is a single value", () => expect(laneSummary([seg(0, 3, 120)])).toBe("♩ = 120"));
  it("no segments, no summary", () => expect(laneSummary([])).toBe(""));
  it("several tempi show their range", () => expect(laneSummary([seg(0, 1, 108), seg(2, 5, 116), seg(6, 7, 90)])).toBe("♩ = 90–116"));
  it("the same tempo twice is one value", () => expect(laneSummary([seg(0, 1, 100), seg(2, 3, 80), seg(4, 5, 100)])).toBe("♩ = 80–100"));
  it("equal values collapse", () => expect(laneSummary([seg(0, 1, 100), seg(2, 3, 100)])).toBe("♩ = 100"));
});

describe("segmentText", () => {
  it("is the value of the segment", () => expect(segmentText(seg(4, 7, 96))).toBe("♩ = 96"));
});

describe("setTempo", () => {
  it("writes the tempo on the bar", () => {
    const bars: { tempo?: number }[] = [{}, {}];
    expect(setTempo(bars, 1, 90)).toBe(true);
    expect(bars[1].tempo).toBe(90);
  });
  it("rounds to a whole number and keeps it in range", () => {
    const bars: { tempo?: number }[] = [{}, {}, {}];
    setTempo(bars, 0, 99.6);
    setTempo(bars, 1, 5);
    setTempo(bars, 2, 9000);
    expect([bars[0].tempo, bars[1].tempo, bars[2].tempo]).toEqual([100, MIN_BPM, MAX_BPM]);
  });
  it("says nothing changed when the value is the same", () => {
    const bars = [{ tempo: 90 }];
    expect(setTempo(bars, 0, 90)).toBe(false);
  });
  it("ignores a bar that is not there and a value that is not a number", () => {
    const bars: { tempo?: number }[] = [{}];
    expect(setTempo(bars, 3, 90)).toBe(false);
    expect(setTempo(bars, -1, 90)).toBe(false);
    expect(setTempo(bars, 1, 90)).toBe(false);
    expect(setTempo(bars, 0.5, 90)).toBe(false);
    expect(setTempo(bars, 0, Number.NaN)).toBe(false);
    expect(bars[0].tempo).toBeUndefined();
  });
  it("the range is the one of the tempo command", () => expect([MIN_BPM, MAX_BPM]).toEqual([20, 400]));
});

describe("toggleOpen", () => {
  it("opens a closed lane and closes an open one", () => {
    expect(toggleOpen([], "tempo")).toEqual(["tempo"]);
    expect(toggleOpen(["tempo"], "tempo")).toEqual([]);
  });
  it("leaves the other lanes alone", () => expect(toggleOpen(["a", "b"], "tempo")).toEqual(["a", "b", "tempo"]));
});

describe("lanesOpen preference", () => {
  it("lanes are closed by default", () => expect(DEFAULT_PREFS.lanesOpen).toEqual([]));
  it("a stored list is kept, cleaned of what is not a name", () => {
    expect(normalizePrefs({ lanesOpen: ["tempo", "tempo", 3, "", null] }).lanesOpen).toEqual(["tempo"]);
  });
  it("a name that is too long is dropped", () => expect(normalizePrefs({ lanesOpen: ["tempo", "x".repeat(41)] }).lanesOpen).toEqual(["tempo"]));
  it("anything but a list gives the default", () => expect(normalizePrefs({ lanesOpen: "tempo" }).lanesOpen).toEqual([]));
  it("a list that is too long is cut", () => expect(normalizePrefs({ lanesOpen: Array.from({ length: 100 }, (_, i) => `l${i}`) }).lanesOpen.length).toBeLessThanOrEqual(20));
});

describe("setTempo on a segment that restates its tempo", () => {
  it("changes the whole segment, not only its first bar", () => {
    const bars: { tempo?: number }[] = [{ tempo: 120 }, {}, { tempo: 120 }, { tempo: 140 }];
    expect(setTempo(bars, 0, 100)).toBe(true);
    expect(tempoSegments(bars)).toEqual([{ fromBar: 0, toBar: 2, bpm: 100 }, { fromBar: 3, toBar: 3, bpm: 140 }]);
    expect(bars[2].tempo).toBeUndefined();
    expect(bars[3].tempo).toBe(140);
  });
  it("does not touch the bars after the segment", () => {
    const bars: { tempo?: number }[] = [{ tempo: 90 }, { tempo: 90 }, { tempo: 120 }, { tempo: 90 }];
    setTempo(bars, 0, 100);
    expect(bars.map(b => b.tempo)).toEqual([100, undefined, 120, 90]);
  });
});

type B = { tempo?: number; tempoRamp?: number; tempoUnit?: { d: 1 | 2 | 4 | 8 | 16 | 32 | 64; dots?: 0 | 1 } };
const eighth = { d: 8 as const }, dotQ = { d: 4 as const, dots: 1 as const };

describe("tempoSegments with ramps and units", () => {
  it("a ramp bar is a segment of its own, with its target", () => {
    const bars: B[] = [{ tempo: 100 }, { tempoRamp: 140 }, {}];
    expect(tempoSegments(bars)).toEqual([seg(0, 0, 100), { ...seg(1, 1, 100), rampTo: 140 }, seg(2, 2, 140)]);
  });
  it("the bar after a ramp continues from its target and merges with the next ones that repeat it", () => {
    expect(tempoSegments([{ tempo: 100 }, { tempoRamp: 140 }, {}, { tempo: 140 }])).toEqual([seg(0, 0, 100), { ...seg(1, 1, 100), rampTo: 140 }, seg(2, 3, 140)]);
  });
  it("two ramp bars in a row stay two segments, the second starts where the first ended", () => {
    expect(tempoSegments([{ tempo: 100 }, { tempoRamp: 120 }, { tempoRamp: 140 }])).toEqual([seg(0, 0, 100), { ...seg(1, 1, 100), rampTo: 120 }, { ...seg(2, 2, 120), rampTo: 140 }]);
  });
  it("a ramp to the same tempo is no ramp", () => expect(tempoSegments([{ tempo: 100 }, { tempoRamp: 100 }])).toEqual([seg(0, 1, 100)]));
  it("a small ramp is still a ramp", () => expect(tempoSegments([{ tempo: 100 }, { tempoRamp: 100.5 }])[1]).toEqual({ ...seg(1, 1, 100), rampTo: 100.5 }));
  it("a bar that restarts at the tempo a ramp began from does not join the ramp", () => {
    expect(tempoSegments([{ tempo: 100 }, { tempoRamp: 140 }, { tempo: 100 }])).toEqual([seg(0, 0, 100), { ...seg(1, 1, 100), rampTo: 140 }, seg(2, 2, 100)]);
  });
  it("a ramp that is not a positive number is no ramp", () => expect(tempoSegments([{ tempo: 100 }, { tempoRamp: 0 }, { tempoRamp: Number.NaN }])).toEqual([seg(0, 2, 100)]));
  it("the unit is carried by the segment and inherited by the bars that follow", () => {
    expect(tempoSegments([{ tempo: 90, tempoUnit: eighth }, {}, { tempo: 100 }])).toEqual([{ ...seg(0, 1, 90), unit: eighth }, seg(2, 2, 100)]);
  });
  it("a quarter written out is the same as no unit", () => expect(tempoSegments([{ tempo: 90, tempoUnit: { d: 4 } }, { tempo: 90 }])).toEqual([seg(0, 1, 90)]));
  it("the same number in another unit is another tempo", () => {
    expect(tempoSegments([{ tempo: 90 }, { tempo: 90, tempoUnit: eighth }])).toEqual([seg(0, 0, 90), { ...seg(1, 1, 90), unit: eighth }]);
  });
  it("a dotted quarter and a quarter of the same sound are still two segments, because the written number differs", () => {
    expect(tempoSegments([{ tempo: 120 }, { tempo: 80, tempoUnit: dotQ }])).toEqual([seg(0, 0, 120), { ...seg(1, 1, 80), unit: dotQ }]);
  });
  it("a ramp bar with a unit reads its numbers in that unit, and the bar after keeps it", () => {
    expect(tempoSegments([{ tempo: 60, tempoUnit: eighth }, { tempoRamp: 90, tempoUnit: eighth }, {}])).toEqual([{ ...seg(0, 0, 60), unit: eighth }, { ...seg(1, 1, 60), rampTo: 90, unit: eighth }, { ...seg(2, 2, 90), unit: eighth }]);
  });
  it("a bar that gets a ramp with no unit of its own reads it as quarters, like the player does", () => {
    const s = tempoSegments([{ tempo: 120, tempoUnit: eighth }, { tempoRamp: 130 }]);
    expect(s[1]).toEqual({ ...seg(1, 1, 60), rampTo: 130 });
  });
});

describe("segmentText and laneSummary with ramps and units", () => {
  it("a ramp shows where it goes", () => expect(segmentText({ ...seg(1, 1, 100), rampTo: 140 })).toBe("♩ = 100 → 140"));
  it("a unit shows its glyph", () => {
    expect(segmentText({ ...seg(0, 0, 90), unit: eighth })).toBe("♪ = 90");
    expect(segmentText({ ...seg(0, 0, 80), unit: dotQ })).toBe("♩. = 80");
    expect(segmentText({ ...seg(0, 0, 50), unit: { d: 2 } })).toBe("𝅗𝅥 = 50");
  });
  it("the summary counts the target of a ramp", () => expect(laneSummary([seg(0, 0, 100), { ...seg(1, 1, 100), rampTo: 140 }, seg(2, 2, 140)])).toBe("♩ = 100–140"));
  it("the summary keeps the glyph when every segment uses the same unit", () => expect(laneSummary([{ ...seg(0, 0, 80), unit: dotQ }, { ...seg(1, 1, 100), unit: dotQ }])).toBe("♩. = 80–100"));
  it("the summary talks in quarters when the units are mixed", () => expect(laneSummary([{ ...seg(0, 0, 80), unit: dotQ }, seg(1, 1, 100), { ...seg(2, 2, 60), unit: eighth }])).toBe("♩ = 30–120"));
});

describe("setTempo with units", () => {
  it("the new tempo of a segment in eighths stays in eighths", () => {
    const bars: B[] = [{ tempo: 90, tempoUnit: eighth }, {}, {}];
    expect(setTempo(bars, 0, 100)).toBe(true);
    expect(bars[0]).toEqual({ tempo: 100, tempoUnit: eighth });
  });
  it("a bar in the middle of such a segment gets the unit too, or the player would read quarters", () => {
    const bars: B[] = [{ tempo: 90, tempoUnit: eighth }, {}, {}];
    setTempo(bars, 1, 100);
    expect(bars[1]).toEqual({ tempo: 100, tempoUnit: eighth });
    expect(tempoSegments(bars)).toEqual([{ ...seg(0, 0, 90), unit: eighth }, { ...seg(1, 2, 100), unit: eighth }]);
  });
  it("the bars of the segment that restated the tempo lose the stale unit with it", () => {
    const bars: B[] = [{ tempo: 90, tempoUnit: eighth }, { tempo: 90, tempoUnit: eighth }];
    setTempo(bars, 0, 100);
    expect(bars[1]).toEqual({});
  });
});
