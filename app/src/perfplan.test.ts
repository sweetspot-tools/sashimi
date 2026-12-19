import { describe, expect, it } from "vitest";
import { bt, songOf } from "./fixtures";
import { Q, demoSong, emptySong, setRepeat } from "./model";
import { type PlayPlan, PPQ, boundPlan, compilePlay, pickOccurrence, secondsAt, stateAt, timeline, toPpq } from "./perfplan";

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
  it("a pickup that is not the first occurrence writes its own short meter and gives the written one back after", () => {
    const s = emptySong(); s.bars[2].section = "B"; s.bars[2].pickup = true; s.tracks[0].bars[2] = [[quarter(0)]];
    const p = compilePlay(s), at = (bar: number) => p.occurrences.find(o => o.bar === bar)!.start;
    const where = (bar: number) => p.meters.filter(m => m.at <= at(bar)).at(-1)!.ts;
    expect(where(1)).toEqual([4, 4]);
    expect(where(2)).toEqual([1, 4]);
    expect(where(3)).toEqual([4, 4]);
    expect(p.meters.map(m => m.at)).toEqual([0, at(2), at(3)]);
  });
  it("the same pickup as the first bar keeps the written meter, the lead covers it", () => {
    const s = emptySong(); s.bars[0].pickup = true; s.tracks[0].bars[0] = [[quarter(0)]];
    expect(compilePlay(s).meters).toEqual([{ at: 0, ts: [4, 4] }]);
  });
  it("a pickup on its second pass in a repeat is short on that pass too", () => {
    const s = emptySong(); s.bars[0].pickup = true; s.tracks[0].bars[0] = [[quarter(0)]];
    setRepeat(s.bars, 0, 1, 2);
    const p = compilePlay(s);
    expect(p.meters.map(m => [m.at, m.ts])).toEqual([[0, [4, 4]], [5 * Q, [1, 4]], [6 * Q, [4, 4]]]);
  });
  it("a pickup with content that is not a whole number of beats still gets a meter that fits", () => {
    const s = emptySong(); s.bars[2].section = "B"; s.bars[2].pickup = true; s.tracks[0].bars[2] = [[{ d: 8, notes: [{ s: 0, f: 0 }] }, { d: 16, notes: [{ s: 0, f: 0 }] }]];
    const m = compilePlay(s).meters.find(x => x.ts[0] !== 4 || x.ts[1] !== 4)!;
    expect(m.ts).toEqual([3, 16]);
  });
  it("bars after the last ending play once and show no pass count", () => {
    const s = emptySong(); setRepeat(s.bars, 0, 2, 2); s.bars[2].ending = [1]; s.bars[3].ending = [2];
    const p = compilePlay(s), of = (bar: number) => p.occurrences.filter(o => o.bar === bar).map(o => o.of);
    expect(of(0)).toEqual([2, 2]);
    expect(of(2)).toEqual([2]);
    expect(of(3)).toEqual([2]);
    for (const bar of [4, 5, 6, 7]) expect(of(bar)).toEqual([undefined]);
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

describe("boundPlan occurrence cut", () => {
  it("says how much of a clipped occurrence was cut off in front", () => {
    const p = boundPlan(compilePlay(emptySong()), Q + 5, 3 * Q);
    expect(p.occurrences[0]).toMatchObject({ bar: 0, start: 0, len: 2 * Q - 5, cut: Q + 5 });
  });
  it("an occurrence that is whole or only cut at the end has no cut", () => {
    const p = boundPlan(compilePlay(emptySong()), 4 * Q, 10 * Q);
    expect(p.occurrences).toHaveLength(2);
    expect(p.occurrences[0].cut).toBeUndefined();
    expect(p.occurrences[1].cut).toBeUndefined();
    expect(p.occurrences[1].len).toBe(2 * Q);
  });
  it("counts the cut from the start of that occurrence, not of the song", () => {
    expect(boundPlan(compilePlay(emptySong()), 5 * Q, 10 * Q).occurrences[0]).toMatchObject({ bar: 1, cut: Q, len: 3 * Q });
  });
  it("a range inside one bar cuts the front only", () => {
    const p = boundPlan(compilePlay(emptySong()), Q, 2 * Q);
    expect(p.occurrences).toHaveLength(1);
    expect(p.occurrences[0]).toMatchObject({ start: 0, len: Q, cut: Q });
  });
});

describe("boundPlan", () => {
  it("reattacks a tied note crossing the range start for its remaining length", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[{ d: 2, notes: [{ s: 0, f: 3 }] }, { d: 2, notes: [{ s: 0, f: 3, tie: true }] }]];
    const p = boundPlan(compilePlay(s), Q, 4 * Q);
    const n = p.notes.filter(x => x.src.bar === 0);
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ at: 0, len: 3 * Q, reattack: true });
  });
  it("reattacks a note that began in the previous bar once, at the range start", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[quarter(0), quarter(0), quarter(0), { d: 4, notes: [{ s: 0, f: 5 }] }]];
    s.tracks[0].bars[1] = [[{ d: 4, notes: [{ s: 0, f: 5, tie: true }] }, { d: 4, notes: [] }, { d: 4, notes: [] }, { d: 4, notes: [] }]];
    const p = boundPlan(compilePlay(s), 4 * Q, 8 * Q);
    expect(p.notes.filter(x => x.src.s === 0 && x.src.bar === 0 && x.reattack)).toEqual([expect.objectContaining({ at: 0, len: Q, reattack: true })]);
    expect(p.notes.filter(x => x.reattack)).toHaveLength(1);
  });
  it("does not reattack a percussion hit that began before the start", () => {
    const s = emptySong(); s.tracks[0].kind = "drums";
    s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 38 }] }]];
    expect(boundPlan(compilePlay(s), Q, 4 * Q).notes).toHaveLength(0);
  });
  it("truncates a tail crossing the range end at the boundary", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 0 }] }]];
    const p = boundPlan(compilePlay(s), 0, 2 * Q);
    expect(p.notes[0].len).toBe(2 * Q);
    expect(p.durationTicks).toBe(2 * Q);
  });
  it("keeps notes inside the range and moves them so the start becomes zero", () => {
    const s = emptySong(); s.tracks[0].bars[1] = [[quarter(2), quarter(3), quarter(4), quarter(5)]];
    const p = boundPlan(compilePlay(s), 4 * Q + Q, 8 * Q);
    expect(p.notes.filter(n => n.src.bar === 1).map(n => [n.at, n.len, n.reattack ?? false])).toEqual([[0, Q, false], [Q, Q, false], [2 * Q, Q, false]]);
  });
  it("clips and re-bases occurrences, tempo, meters, keys and marks", () => {
    const s = demoSong();
    const p = boundPlan(compilePlay(s), 11 * 4 * Q + 2 * Q, 13 * 4 * Q + 2 * Q);
    expect(p.occurrences.map(o => [o.bar, o.start, o.len])).toEqual([[7, 0, 2 * Q], [8, 2 * Q, 4 * Q], [9, 6 * Q, 2 * Q]]);
    expect(p.tempo.map(x => [x.at, x.len, x.bpm])).toEqual([[0, 2 * Q, 108], [2 * Q, 6 * Q, 116]]);
    expect(p.meters).toEqual([{ at: 0, ts: [4, 4] }]);
    expect(p.marks).toEqual([{ at: 2 * Q, name: "Ritornello", kind: "section" }]);
    expect(p.durationTicks).toBe(8 * Q);
    expect(p.leadTicks).toBe(0);
  });
  it("clips a ramp to the tempo reached at each cut", () => {
    const s = emptySong(); s.bars[1].tempoRamp = 240;
    const p = boundPlan(compilePlay(s), 4 * Q + 2 * Q, 4 * Q + 3 * Q);
    expect(p.tempo[0].bpm).toBeCloseTo(180, 9);
    expect(p.tempo[0].rampTo).toBeCloseTo(210, 9);
    expect(p.occurrences[0].bpm).toBeCloseTo(180, 9);
    expect(p.occurrences[0].rampTo).toBeCloseTo(210, 9);
  });
  it("carries the meter and key in force at the start to the start", () => {
    const s = emptySong(); s.bars[2].ts = [3, 4]; s.bars[3].ts = [3, 4]; s.bars[2].key = 3;
    const p = boundPlan(compilePlay(s), 8 * Q + Q, 14 * Q);
    expect(p.meters).toEqual([{ at: 0, ts: [3, 4] }]);
    expect(p.keys).toEqual([{ at: 0, key: 3 }, { at: 3 * Q - Q, key: 0 }]);
  });
  it("a negative start is clamped to the beginning", () => {
    const p = boundPlan(compilePlay(emptySong()), -5 * Q, 4 * Q);
    expect(p.durationTicks).toBe(4 * Q);
    expect(p.occurrences.map(o => [o.start, o.len])).toEqual([[0, 4 * Q]]);
  });
  it("an empty range in the middle of a sounding note carries no note", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 0 }] }]];
    expect(boundPlan(compilePlay(s), Q, Q).notes).toEqual([]);
  });
  it("numbers occurrences from the first kept one, also for a note that began before the range", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[quarter(0), quarter(0), quarter(0), { d: 4, notes: [{ s: 0, f: 5 }] }]];
    s.tracks[0].bars[1] = [[{ d: 4, notes: [{ s: 0, f: 5, tie: true }] }, quarter(1), quarter(2), quarter(3)]];
    s.tracks[0].bars[2] = [[quarter(9), quarter(9), quarter(9), quarter(9)]];
    const p = boundPlan(compilePlay(s), 4 * Q, 12 * Q);
    expect(p.notes.filter(n => n.src.bar === 0).map(n => [n.occ, n.reattack ?? false])).toEqual([[0, true]]);
    expect(p.notes.filter(n => n.src.bar === 2).every(n => n.occ === 1)).toBe(true);
    expect(p.notes.filter(n => n.src.bar === 1).every(n => n.occ === 0)).toBe(true);
  });
  it("steady tempo segments stay steady", () => {
    const p = boundPlan(compilePlay(emptySong()), 2 * Q, 6 * Q);
    expect(p.tempo[0]).not.toHaveProperty("rampTo");
    expect(p.occurrences[0]).not.toHaveProperty("rampTo");
  });
  it("starting exactly on a meter change, a key change or a mark does not duplicate it", () => {
    const s = emptySong(); s.bars[2].ts = [3, 4]; s.bars[2].key = 2; s.bars[2].marker = "Here";
    const p = boundPlan(compilePlay(s), 8 * Q, 16 * Q);
    expect(p.meters).toEqual([{ at: 0, ts: [3, 4] }, { at: 3 * Q, ts: [4, 4] }]);
    expect(p.keys).toEqual([{ at: 0, key: 2 }, { at: 3 * Q, key: 0 }]);
    expect(p.marks).toEqual([{ at: 0, name: "Here", kind: "marker" }]);
  });
  it("leaves out events and dynamics at or after the end", () => {
    const s = emptySong(); s.bars[1].marker = "Late"; s.bars[1].ts = [3, 4];
    s.tracks[0].bars[1] = [[{ d: 4, dyn: "ff", notes: [] }, quarter(0), quarter(0), quarter(0)]];
    const p = boundPlan(compilePlay(s), 0, 4 * Q);
    expect(p.marks).toEqual([]);
    expect(p.meters).toEqual([{ at: 0, ts: [4, 4] }]);
    expect(p.dyns).toEqual([{ at: 0, track: 0, level: 0.8 }]);
  });
  it("keeps structural problems of the flow whatever the range", () => {
    const s = emptySong(); s.bars[6].repeatEnd = 2.5;
    expect(boundPlan(compilePlay(s), 0, 4 * Q).diagnostics.map(d => d.code)).toContain("FLOW_MALFORMED");
  });
  it("a pickup start is not carried into a bounded plan", () => {
    const s = emptySong(); s.bars[0].pickup = true; s.tracks[0].bars[0] = [[quarter(0)]];
    expect(compilePlay(s).leadTicks).toBe(3 * Q);
    expect(boundPlan(compilePlay(s), 0, 4 * Q).leadTicks).toBe(0);
  });
  it("an empty range yields a plan with zero notes and zero duration", () => {
    expect(boundPlan(compilePlay(emptySong()), 5, 5).durationTicks).toBe(0);
    expect(boundPlan(compilePlay(emptySong()), 9 * Q, 2 * Q)).toMatchObject({ durationTicks: 0, notes: [], occurrences: [] });
  });
  it("a range past the end is clamped to the plan", () => {
    const p = boundPlan(compilePlay(emptySong()), 6 * 4 * Q, 99 * 4 * Q);
    expect(p.durationTicks).toBe(2 * 4 * Q);
  });
  it("keeps the overfull flag only for bars inside the range", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 0 }] }, quarter(1)]];
    expect(boundPlan(compilePlay(s), 0, 4 * Q).diagnostics.map(d => d.code)).toContain("bar.overfull");
    expect(boundPlan(compilePlay(s), 4 * Q, 8 * Q).diagnostics.map(d => d.code)).not.toContain("bar.overfull");
  });
});

describe("stateAt", () => {
  it("reconstructs tempo and dynamics before the start", () => {
    const p = compilePlay(demoSong());
    const st = stateAt(p, 12 * 4 * Q);
    expect(st.bpm).toBe(116);
    expect(st.dyn[0]).toBeGreaterThan(0);
  });
  it("follows the ramp, the meter, the key and the dynamics by track", () => {
    const s = emptySong(); s.bars[1].tempoRamp = 240; s.bars[2].ts = [3, 4]; s.bars[2].key = 2;
    s.tracks[0].bars[0] = [[{ d: 4, dyn: "pp", notes: [] }, { d: 4, dyn: "ff", notes: [] }, quarter(0), quarter(0)]];
    const p = compilePlay(s);
    expect(stateAt(p, 6 * Q).bpm).toBeCloseTo(180, 9);
    expect(stateAt(p, 8 * Q)).toMatchObject({ bpm: 240, ts: [3, 4], key: 2 });
    expect(stateAt(p, 0).dyn[0]).toBe(0.35);
    expect(stateAt(p, Q).dyn[0]).toBe(1.2);
    expect(stateAt(p, 4 * Q + 5).dyn[0]).toBe(1.2);
  });
  it("a repeat jump restores the dynamic that was playing at the end of the repeated passage", () => {
    const s = emptySong(); setRepeat(s.bars, 0, 1, 2);
    s.tracks[0].bars[0] = [[{ d: 4, dyn: "pp", notes: [] }, quarter(0), quarter(0), quarter(0)]];
    s.tracks[0].bars[1] = [[{ d: 4, dyn: "ff", notes: [] }, quarter(0), quarter(0), quarter(0)]];
    const p = compilePlay(s);
    const second = p.occurrences[2].start;
    expect(stateAt(p, second - 1).dyn[0]).toBe(1.2);
    expect(stateAt(p, second).dyn[0]).toBe(0.35);
  });
  it("emits one dynamic event per track when nothing changes it", () => {
    expect(compilePlay(emptySong()).dyns).toEqual([{ at: 0, track: 0, level: 0.8 }]);
  });
  it("a dynamic on a beat that is skipped as overfull does not change the state", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 0 }] }, { d: 4, dyn: "fff", notes: [{ s: 0, f: 1 }] }]];
    expect(stateAt(compilePlay(s), 4 * Q).dyn[0]).toBe(0.8);
  });
  it("the dynamic in force at the next bar is the latest in time across voices", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[{ d: 2, notes: [] }, { d: 2, dyn: "ff", notes: [] }], [{ d: 4, notes: [] }, { d: 4, dyn: "pp", notes: [] }, { d: 2, notes: [] }]];
    const p = compilePlay(s);
    expect(stateAt(p, 4 * Q).dyn[0]).toBe(1.2);
    expect(p.notes.length).toBe(0);
  });
  it("notes take the dynamic of the latest mark at or before them, in any voice", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[{ d: 4, dyn: "pp", notes: [] }, { d: 4, notes: [] }, { d: 4, notes: [{ s: 0, f: 1 }] }, quarter(2)], [{ d: 2, notes: [{ s: 1, f: 0 }] }, { d: 2, dyn: "ff", notes: [{ s: 1, f: 1 }] }]];
    const byFret = Object.fromEntries(compilePlay(s).notes.map(n => [`${n.src.voice}:${n.src.s}:${n.src.beat}`, n.vel]));
    expect(byFret["0:0:2"]).toBe(1.2);
    expect(byFret["1:1:0"]).toBe(0.35);
    expect(byFret["1:1:1"]).toBe(1.2);
  });
  it("before the first event the state is the first one", () => {
    const s = emptySong(); s.bars[0].tempo = 100; s.bars[0].tempoRamp = 200; s.bars[0].ts = [3, 4]; s.bars[0].key = 2;
    expect(stateAt(compilePlay(s), -4 * Q)).toMatchObject({ bpm: 100, ts: [3, 4], key: 2 });
  });
  it("is defined past both ends of the plan", () => {
    const p = compilePlay(emptySong());
    expect(stateAt(p, -10).bpm).toBe(120);
    expect(stateAt(p, 999 * Q)).toMatchObject({ bpm: 120, ts: [4, 4], key: 0 });
  });
});

describe("pickOccurrence", () => {
  const withEnding = () => { const s = emptySong(); setRepeat(s.bars, 0, 2, 2); s.bars[2].ending = [1]; s.bars[3].ending = [2]; return s; };
  it("starting inside a repeat picks the first occurrence", () => expect(pickOccurrence(compilePlay(demoSong()), 5)).toBe(5));
  it("with a structural context it picks the nearest occurrence", () => expect(pickOccurrence(compilePlay(demoSong()), 5, { fromOcc: 9 })).toBe(9));
  it("an explicit pass overrides both", () => {
    expect(pickOccurrence(compilePlay(demoSong()), 5, { pass: 2 })).toBe(9);
    expect(pickOccurrence(compilePlay(demoSong()), 5, { pass: 1, fromOcc: 11 })).toBe(5);
  });
  it("a tie between two equally near occurrences takes the one in the same pass as the context", () => {
    expect(pickOccurrence(compilePlay(demoSong()), 5, { fromOcc: 7 })).toBe(5);
    expect(pickOccurrence(compilePlay(demoSong()), 6, { fromOcc: 8 })).toBe(10);
  });
  it("a tie with no same-pass candidate takes the earlier occurrence", () => {
    const occurrences = [{ bar: 0, pass: 1 }, { bar: 9, pass: 3 }, { bar: 0, pass: 2 }] as PlayPlan["occurrences"];
    expect(pickOccurrence({ occurrences }, 0, { fromOcc: 1 })).toBe(0);
  });
  it("the nearest occurrence is measured both ways", () => expect(pickOccurrence(compilePlay(demoSong()), 5, { fromOcc: 8 })).toBe(9));
  it("a bar that is never played with that pass yields -1", () => {
    expect(pickOccurrence(compilePlay(withEnding()), 3, { pass: 1 })).toBe(-1);
    expect(pickOccurrence(compilePlay(withEnding()), 3, { pass: 2 })).toBe(compilePlay(withEnding()).occurrences.findIndex(o => o.bar === 3));
  });
  it("a bar that is never played at all yields -1", () => {
    const s = emptySong(); setRepeat(s.bars, 0, 1, 2); s.bars[1].ending = [1]; s.bars[2].ending = [1];
    expect(pickOccurrence(compilePlay(s), 2)).toBe(-1);
    expect(pickOccurrence(compilePlay(s), 99)).toBe(-1);
  });
});

describe("pass count", () => {
  it("names how many passes a repeated bar has", () => {
    const o = compilePlay(demoSong()).occurrences;
    expect(o[5]).toMatchObject({ pass: 1, of: 2 });
    expect(o[9]).toMatchObject({ pass: 2, of: 2 });
  });
  it("leaves bars that play once without a count", () => {
    expect(compilePlay(demoSong()).occurrences[0]).not.toHaveProperty("of");
  });
  it("a closing bar that plays only on the first pass still knows the count", () => {
    const s = emptySong(); setRepeat(s.bars, 0, 2, 3); s.bars[2].ending = [1, 2]; s.bars[3].ending = [3];
    expect(compilePlay(s).occurrences.find(o => o.bar === 2)).toMatchObject({ of: 3 });
    expect(compilePlay(s).occurrences.find(o => o.bar === 3)).toMatchObject({ pass: 3, of: 3 });
  });
});
