import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));

import { Player } from "./audio";
import { toOccurrences } from "./core/playback";
import { bt, songOf } from "./fixtures";
import { Q, type Song } from "./model";

type Inside = { scheduleBar: (o: unknown, at: number, from: number) => number; queue: { at: number; len: number | null; kind: string }[]; sched: { dur: number; ticks: number }[]; seq: unknown[] };
const song = (): Song => songOf([Array.from({ length: 3 }, () => [[bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0")]])]);
const at = (s: Song, bar: number, from = 0, metronome = false) => {
  const p = new Player(() => s), i = p as unknown as Inside, seq = toOccurrences(s), o = seq.find(x => x.bar === bar)!;
  i.seq = seq;
  p.metronome = metronome;
  const rest = i.scheduleBar(o, 10, from), notes = i.queue.filter(q => q.kind !== "click");
  return { rest, times: notes.map(q => q.at), lens: notes.map(q => q.len!), clicks: i.queue.filter(q => q.kind === "click").map(q => q.at), sched: i.sched[0] };
};

describe("scheduleBar", () => {
  it("places notes inside a ramp bar on the closed-form curve", () => {
    const s = song(); s.bars[0].tempo = 120; s.bars[1].tempoRamp = 240;
    const { times, rest } = at(s, 1);
    expect(times.map(x => x - 10)).toEqual([0, 1, 2, 3].map(k => expect.closeTo(2 * Math.log(1 + k / 4), 9)));
    expect(rest).toBeCloseTo(2 * Math.log(2), 9);
  });
  it("starting inside a ramp bar keeps the remaining time on the curve", () => {
    const s = song(); s.bars[1].tempoRamp = 240;
    const { rest, times } = at(s, 1, 2 * Q);
    expect(rest).toBeCloseTo(2 * Math.log(2) - 2 * Math.log(1.5), 9);
    expect(times[0]).toBeCloseTo(10, 9);
    expect(times[1] - 10).toBeCloseTo(2 * Math.log(1.75) - 2 * Math.log(1.5), 9);
  });
  it("note lengths and the scheduled duration follow the ramp", () => {
    const s = song(); s.bars[1].tempoRamp = 240;
    const { lens, sched } = at(s, 1);
    expect(lens[0]).toBeCloseTo(2 * Math.log(1.25), 9);
    expect(sched.dur).toBeCloseTo(2 * Math.log(2), 9);
  });
  it("a tie that leaves a ramp bar continues at the arrival tempo", () => {
    const s = song(); s.bars[1].tempoRamp = 240;
    s.tracks[0].bars[2] = [[{ d: 4, notes: [{ s: 0, f: 0, tie: true }] }, bt(4)]];
    const { lens } = at(s, 1);
    expect(lens[3]).toBeCloseTo(2 * Math.log(2) - 2 * Math.log(1.75) + 0.25, 9);
  });
  it("metronome clicks inside a ramp bar follow the ramp", () => {
    const s = song(); s.bars[1].tempoRamp = 240;
    const { clicks } = at(s, 1, 0, true);
    expect(clicks.map(x => x - 10)).toEqual([0, 1, 2, 3].map(k => expect.closeTo(2 * Math.log(1 + k / 4), 9)));
  });
  it("a bar without ramp keeps constant spacing", () => {
    const { times } = at(song(), 0);
    expect(times.map(x => x - 10)).toEqual([0, 0.5, 1, 1.5].map(v => expect.closeTo(v, 9)));
  });
  it("a pickup bar lasts as long as its content", () => {
    const s = song(); s.bars[0].pickup = true; s.tracks[0].bars[0] = [[bt(4, "1/0")]];
    const { rest, sched } = at(s, 0);
    expect(rest).toBeCloseTo(0.5, 9);
    expect(sched.ticks).toBe(Q);
    expect(sched.dur).toBeCloseTo(0.5, 9);
  });
});

describe("play", () => {
  it("a start tick beyond a pickup's content begins at the bar start", async () => {
    vi.useFakeTimers(); vi.stubGlobal("window", globalThis); vi.stubGlobal("document", { hidden: false });
    try {
      const s = song(); s.bars[0].pickup = true; s.tracks[0].bars[0] = [[bt(4, "1/0")]];
      const p = new Player(() => s), froms: number[] = [], i = p as unknown as { scheduleBar: (o: unknown, at: number, from: number) => number };
      const real = i.scheduleBar.bind(p);
      i.scheduleBar = (o, a, f) => { froms.push(f); return real(o, a, f); };
      void p.play(0, 2 * Q);
      await vi.advanceTimersByTimeAsync(5);
      expect(froms[0]).toBe(0);
      p.stop();
    } finally { vi.useRealTimers(); vi.unstubAllGlobals(); }
  });
});
