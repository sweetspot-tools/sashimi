import { describe, expect, it } from "vitest";
import { bt, songOf } from "./fixtures";
import { Q, demoSong, emptySong, setRepeat } from "./model";
import { PPQ, compilePlay, secondsAt, timeline, toPpq } from "./perfplan";

const quarter = (f: number) => ({ d: 4 as const, notes: [{ s: 0, f }] });

describe("compilePlay", () => {
  it("unrolls the demo song to 20 occurrences in written order", () => {
    const p = compilePlay(demoSong());
    expect(p.occurrences.map(o => o.bar)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    expect(p.occurrences.map(o => o.pass).slice(4, 12)).toEqual([1, 1, 1, 1, 2, 2, 2, 2]);
    expect(p.durationTicks).toBe(20 * 4 * Q);
  });
  it("secondsAt follows the tempo change", () => {
    const p = compilePlay(demoSong());
    expect(secondsAt(p, 12 * 4 * Q)).toBeCloseTo((12 * 4 * 60) / 108, 6);
    expect(secondsAt(p, p.durationTicks)).toBeCloseTo((12 * 4 * 60) / 108 + (8 * 4 * 60) / 116, 6);
  });
  it("unrolls endings and keeps end-of-track equal to the sum of occurrences", () => {
    const s = emptySong(); setRepeat(s.bars, 0, 2, 2); s.bars[2].ending = [1]; s.bars[3].ending = [2];
    const p = compilePlay(s);
    expect(p.occurrences.map(o => o.bar)).toEqual([0, 1, 2, 0, 1, 3, 4, 5, 6, 7]);
    expect(p.durationTicks).toBe(p.occurrences.reduce((a, o) => a + o.len, 0));
  });
  it("section names repeat without numeric suffixes", () => {
    const p = compilePlay(demoSong());
    expect(p.marks.filter(m => m.kind === "section").map(m => m.name)).toEqual(["Intro", "Strofa", "Strofa", "Ritornello", "Solo"]);
  });
  it("pickup silence applies once before the first occurrence", () => {
    const s = emptySong(); s.bars[0].pickup = true; s.tracks[0].bars[0] = [[quarter(0)]];
    setRepeat(s.bars, 0, 1, 2);
    const p = compilePlay(s);
    expect(p.leadTicks).toBe(3 * Q);
    expect(p.occurrences[2].start).toBe(Q + 4 * Q);
  });
  it("overfull bar notes are skipped and flagged without a toast", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 0 }] }, quarter(1)]];
    const p = compilePlay(s);
    expect(p.notes.filter(n => n.src.bar === 0)).toHaveLength(1);
    const d = p.diagnostics.find(x => x.code === "bar.overfull")!;
    expect(d).toMatchObject({ scope: "bar 1", material: false });
    expect(d.text).toBe("Bar 1 holds more than its meter: the extra notes are not played");
  });
  it("a range marker produces a single start mark", () => {
    const s = emptySong(); s.bars[1].marker = "Hook"; s.bars[1].markerEnd = 3;
    const m = compilePlay(s).marks.filter(x => x.name === "Hook");
    expect(m).toEqual([{ at: 4 * Q, name: "Hook", kind: "marker" }]);
  });
});

describe("tempo", () => {
  it("normalizes a unit and carries it to bars without a tempo", () => {
    const s = emptySong(); s.bars[0].tempo = 80; s.bars[0].tempoUnit = { d: 4, dots: 1 };
    const p = timeline(s);
    expect(p.tempo).toEqual([{ at: 0, len: 8 * 4 * Q, bpm: 120, unit: { d: 4, dots: 1 } }]);
  });
  it("a ramp runs from the effective tempo to its target and the next bar continues from the target", () => {
    const s = emptySong(); s.bars[1].tempoRamp = 160;
    const p = timeline(s);
    expect(p.tempo.map(x => [x.at / (4 * Q), x.bpm, x.rampTo])).toEqual([[0, 120, undefined], [1, 120, 160], [2, 160, undefined]]);
  });
  it("a ramp integrates in closed form and reaches both endpoints exactly", () => {
    const s = emptySong(); s.bars[1].tempoRamp = 240;
    const p = timeline(s);
    expect(secondsAt(p, 4 * Q)).toBeCloseTo(2, 9);
    expect(secondsAt(p, 8 * Q)).toBeCloseTo(2 + (240 / (240 - 120)) * Math.log(2), 9);
    expect(secondsAt(p, 6 * Q)).toBeCloseTo(2 + 2 * Math.log(1.5), 9);
  });
  it("a repeated ramp bar restarts from its own tempo on every pass", () => {
    const s = emptySong(); s.bars[0].tempo = 100; s.bars[0].tempoRamp = 200; setRepeat(s.bars, 0, 0, 2);
    const o = timeline(s).occurrences.slice(0, 3);
    expect(o.map(x => [x.bar, x.bpm, x.rampTo])).toEqual([[0, 100, 200], [0, 100, 200], [1, 200, undefined]]);
  });
  it("starts at 120 when no bar names a tempo", () => {
    const s = emptySong(); delete s.bars[0].tempo;
    expect(timeline(s).tempo[0]).toMatchObject({ at: 0, bpm: 120 });
  });
  it("a ramp to the starting tempo is not a ramp", () => {
    const s = emptySong(); s.bars[1].tempoRamp = 120;
    const t = timeline(s);
    expect(t.tempo).toHaveLength(1);
    expect(t.occurrences[1].rampTo).toBeUndefined();
  });
  it("keeps segments apart when the written unit changes at the same tempo", () => {
    const s = emptySong(); s.bars[1].tempo = 60; s.bars[1].tempoUnit = { d: 2 };
    expect(timeline(s).tempo.map(x => [x.bpm, x.unit.d])).toEqual([[120, 4], [120, 2]]);
  });
  it("keeps segments apart when only the dots of the unit differ", () => {
    const s = emptySong(); s.bars[0].tempo = 80; s.bars[0].tempoUnit = { d: 4, dots: 1 }; s.bars[1].tempo = 120; s.bars[1].tempoUnit = { d: 4 };
    expect(timeline(s).tempo.map(x => [x.bpm, x.unit.dots ?? 0])).toEqual([[120, 1], [120, 0]]);
  });
  it("merges adjacent bars at the same tempo into one segment", () => {
    expect(timeline(emptySong()).tempo).toHaveLength(1);
  });
  it("secondsAt clamps outside the timeline", () => {
    const p = timeline(emptySong());
    expect(secondsAt(p, -5)).toBe(0);
    expect(secondsAt(p, p.durationTicks + 99999)).toBeCloseTo(8 * 2, 9);
  });
});

describe("meters, keys and conversion", () => {
  it("records a meter and key change once, at the occurrence where it starts", () => {
    const s = emptySong(); s.bars[2].ts = [3, 4]; s.bars[3].ts = [3, 4]; for (let i = 4; i < 8; i++) s.bars[i].key = 2;
    const p = timeline(s);
    expect(p.meters).toEqual([{ at: 0, ts: [4, 4] }, { at: 8 * Q, ts: [3, 4] }, { at: 8 * Q + 6 * Q, ts: [4, 4] }]);
    expect(p.keys).toEqual([{ at: 0, key: 0 }, { at: 14 * Q, key: 2 }]);
  });
  it("a meter change that keeps the numerator is still a change", () => {
    const s = emptySong(); s.bars[2].ts = [4, 8];
    expect(timeline(s).meters.map(m => m.ts)).toEqual([[4, 4], [4, 8], [4, 4]]);
  });
  it("reports a malformed repeat as a material problem on its bar", () => {
    const s = emptySong(); s.bars[2].repeatEnd = 2.5;
    expect(timeline(s).diagnostics).toContainEqual(expect.objectContaining({ code: "FLOW_MALFORMED", scope: "bar 3", material: true }));
  });
  it("converts ticks to 960 PPQ", () => {
    expect(PPQ).toBe(960);
    expect(toPpq(Q)).toBe(960);
    expect(toPpq(Q / 2)).toBe(480);
  });
});

describe("notes", () => {
  it("merges a tie across the bar line and across the repeat jump into the first note", () => {
    const s = emptySong(); setRepeat(s.bars, 0, 1, 2);
    s.tracks[0].bars[1] = [[{ d: 4, notes: [{ s: 0, f: 5 }] }, { d: 4, notes: [{ s: 0, f: 5, tie: true }] }, { d: 4, notes: [] }, { d: 4, notes: [{ s: 0, f: 7 }] }]];
    s.tracks[0].bars[0] = [[quarter(0), quarter(0), quarter(0), { d: 4, notes: [{ s: 0, f: 3 }] }]];
    const p = compilePlay(s);
    const tied = p.notes.filter(n => n.src.bar === 1 && n.src.beat === 0);
    expect(tied.map(n => n.len)).toEqual([2 * Q, 2 * Q]);
    expect(p.notes.some(n => n.src.beat === 1 && n.src.bar === 1)).toBe(false);
  });
  it("carries the dynamic of the previous bar and applies accent and ghost", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[{ d: 4, dyn: "f", notes: [{ s: 0, f: 0 }] }]];
    s.tracks[0].bars[1] = [[{ d: 4, notes: [{ s: 0, f: 0, accent: "accent" }, { s: 1, f: 0, ghost: true }] }]];
    const [a, b, c] = compilePlay(s).notes;
    expect(a.vel).toBe(1);
    expect(b.vel).toBeCloseTo(1.25, 9);
    expect(c.vel).toBeCloseTo(0.5, 9);
  });
  it("pitch includes capo, tuning and harmonics", () => {
    const s = emptySong(); s.tracks[0].capo = 2;
    s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 7, harmonic: "natural" }] }, quarter(3)]];
    const p = compilePlay(s);
    expect(p.notes[0].midi).toBe(s.tracks[0].strings[0] + 2 + 7 + 12);
    expect(p.notes[1].midi).toBe(s.tracks[0].strings[0] + 2 + 3);
  });
  it("a tie continues across the written bar line", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[quarter(0), quarter(0), quarter(0), { d: 4, notes: [{ s: 0, f: 5 }] }]];
    s.tracks[0].bars[1] = [[{ d: 2, notes: [{ s: 0, f: 5, tie: true }] }, { d: 2, notes: [] }]];
    expect(compilePlay(s).notes.find(n => n.src.bar === 0 && n.src.beat === 3)!.len).toBe(Q + 2 * Q);
  });
  it("a tie does not continue past a beat that breaks the chain inside its own bar", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 5 }] }, { d: 4, notes: [] }, { d: 4, notes: [] }, { d: 4, notes: [] }]];
    s.tracks[0].bars[1] = [[{ d: 4, notes: [{ s: 0, f: 5, tie: true }] }, { d: 4, notes: [] }, { d: 4, notes: [] }, { d: 4, notes: [] }]];
    expect(compilePlay(s).notes[0].len).toBe(Q);
  });
  it("a tie chain ends in the first bar that does not use up its voice", () => {
    const s = emptySong();
    const tie = { d: 4 as const, notes: [{ s: 0, f: 5, tie: true }] }, rest = { d: 4 as const, notes: [] };
    s.tracks[0].bars[0] = [[rest, rest, rest, { d: 4, notes: [{ s: 0, f: 5 }] }]];
    s.tracks[0].bars[1] = [[tie, rest, rest, rest]];
    s.tracks[0].bars[2] = [[tie, rest, rest, rest]];
    expect(compilePlay(s).notes[0].len).toBe(2 * Q);
  });
  it("a tie follows the repeat jump to the bar that plays next, not the next written bar", () => {
    const s = emptySong(); setRepeat(s.bars, 0, 1, 2);
    s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 5, tie: true }] }, { d: 2, dots: 1, notes: [] }]];
    s.tracks[0].bars[1] = [[{ d: 2, notes: [] }, { d: 4, notes: [] }, { d: 4, notes: [{ s: 0, f: 5 }] }]];
    const n = compilePlay(s).notes.filter(x => x.src.bar === 1);
    expect(n.map(x => [x.occ, x.len])).toEqual([[1, 2 * Q], [3, Q]]);
  });
  it("a chain of ties stops after sixteen bars", () => {
    const s = songOf([Array.from({ length: 20 }, (_, i) => [[{ ...bt(1, "1/0"), notes: [{ s: 0, f: 0, ...(i ? { tie: true } : {}) }] }]])]);
    expect(compilePlay(s).notes[0].len).toBe(17 * 4 * Q);
  });
  it("a drum hit that runs past the bar end is cut at the bar end", () => {
    const s = emptySong(); s.tracks[0].kind = "drums";
    s.tracks[0].bars[0] = [[{ d: 2, notes: [] }, { d: 1, notes: [{ s: 0, f: 38 }] }]];
    expect(compilePlay(s).notes[0]).toMatchObject({ midi: 38, at: 2 * Q, len: 2 * Q });
  });
  it("drum notes keep their key and a beat length", () => {
    const s = emptySong(); s.tracks[0].kind = "drums";
    s.tracks[0].bars[0] = [[{ d: 8, notes: [{ s: 0, f: 36 }] }]];
    expect(compilePlay(s).notes[0]).toMatchObject({ midi: 36, len: Q / 2 });
  });
});
