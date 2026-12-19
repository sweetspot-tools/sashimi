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
