import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));

import { Player } from "./audio";
import { toOccurrences } from "./core/playback";
import { bt, songOf } from "./fixtures";
import { Q, setRepeat, type Song } from "./model";

type Snd = { at: number; len: number | null; midi: number; gain: number; kind: string; bends: [number, number][] };
type Inside = { scheduleBar: (o: unknown, at: number, from: number, launch?: unknown) => number; queue: Snd[]; seq: unknown[] };
const song = (): Song => songOf([Array.from({ length: 4 }, () => [[bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0")]])]);
let shots: { at: number; from: number; sounds: Snd[]; pass: number; bar: number }[];
const player = (s: Song) => {
  const p = new Player(() => s), i = p as unknown as Inside, real = i.scheduleBar.bind(p);
  i.scheduleBar = (o, at, from, launch) => { const n = i.queue.length, r = real(o, at, from, launch); shots.push({ at, from, sounds: i.queue.slice(n), pass: (o as { pass: number }).pass, bar: (o as { bar: number }).bar }); return r; };
  return p;
};
const start = async (p: Player, bar: number, tick: number, ms = 5) => { void p.play(bar, tick); await vi.advanceTimersByTimeAsync(ms); p.stop(); };
const base = (s: Song) => s.tracks[0].strings[0] + s.tracks[0].capo;

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("window", globalThis); vi.stubGlobal("document", { hidden: false }); shots = []; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("starting in the middle", () => {
  it("reattacks a note already sounding for the time it has left", async () => {
    const s = song(); s.tracks[0].bars[0] = [[{ d: 2, notes: [{ s: 0, f: 3 }] }, { d: 2, notes: [{ s: 0, f: 3, tie: true }] }]];
    await start(player(s), 0, Q);
    const first = shots.find(x => x.from === Q)!;
    const re = first.sounds.filter(x => x.midi === base(s) + 3);
    expect(re).toHaveLength(1);
    expect(re[0].at).toBe(first.at);
    expect(re[0].len).toBeCloseTo(1.5, 9);
    expect(re[0].gain).toBeCloseTo(0.8 * 0.6, 9);
  });
  it("a note tied across the bar line sounds once when playing starts at the next bar", async () => {
    const s = song();
    s.tracks[0].bars[0] = [[bt(4), bt(4), bt(4), { d: 4, notes: [{ s: 0, f: 5 }] }]];
    s.tracks[0].bars[1] = [[{ d: 2, notes: [{ s: 0, f: 5, tie: true }] }, bt(2)]];
    await start(player(s), 1, 0);
    const sounds = shots.find(x => x.from === 0)!.sounds.filter(x => x.midi === base(s) + 5);
    expect(sounds).toHaveLength(1);
    expect(sounds[0].len).toBeCloseTo(1, 9);
  });
  it("starting where nothing sounds reattacks nothing", async () => {
    const s = song(); s.tracks[0].bars[0] = [[bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0")]];
    await start(player(s), 0, 0);
    expect(shots.find(x => x.from === 0)!.sounds.filter(x => x.kind !== "click")).toHaveLength(4);
  });
  it("the reattack is made once, not again in the following bars", async () => {
    const s = song(); s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 3 }] }]];
    await start(player(s), 0, 2 * Q, 3000);
    expect(shots.length).toBeGreaterThan(3);
    expect(shots.filter(x => x.from === 2 * Q).every(x => x.sounds.filter(q => q.midi === base(s) + 3).length === 1)).toBe(true);
    expect(shots.filter(x => x.from !== 2 * Q).flatMap(x => x.sounds).filter(q => q.midi === base(s) + 3)).toHaveLength(0);
  });
  it("a bent note keeps its bend when it is reattacked", async () => {
    const s = song(); s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 3, bend: 2 }] }]];
    await start(player(s), 0, Q);
    const re = shots.find(x => x.from === Q)!.sounds.find(x => x.midi === base(s) + 3)!;
    expect(re.bends).toEqual([[0, 100]]);
  });
  it("a dead note is not reattacked", async () => {
    const s = song(); s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 3, dead: true }] }]];
    await start(player(s), 0, Q);
    expect(shots.find(x => x.from === Q)!.sounds.filter(x => x.midi === base(s) + 3)).toHaveLength(0);
  });
});

describe("the plan follows the song", () => {
  it("a second start after an edit reattacks the edited note", async () => {
    const s = song(); s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 3 }] }]];
    const p = player(s);
    await start(p, 0, Q);
    s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 4 }] }]];
    shots = [];
    await start(p, 0, Q);
    const sounds = shots.flatMap(x => x.sounds);
    expect(sounds.some(x => x.midi === base(s) + 4)).toBe(true);
    expect(sounds.some(x => x.midi === base(s) + 3)).toBe(false);
  });
});

describe("dynamics at the start of a bar", () => {
  it("follow the order in which bars play, not the written order", () => {
    const s = song(); setRepeat(s.bars, 0, 1, 2);
    s.tracks[0].bars[1] = [[{ d: 4, dyn: "ff", notes: [{ s: 0, f: 1 }] }, bt(4), bt(4), bt(4)]];
    const p = player(s), i = p as unknown as Inside, seq = toOccurrences(s);
    i.seq = seq;
    i.scheduleBar(seq[0], 10, 0);
    i.scheduleBar(seq[2], 20, 0);
    const first = (at: number) => shots.find(x => x.at === at)!.sounds.find(x => x.midi === base(s))!.gain;
    expect(first(10)).toBeCloseTo(0.8 * 0.6, 9);
    expect(first(20)).toBeCloseTo(1.2 * 0.6, 9);
  });
});

describe("choosing the pass", () => {
  const repeated = () => { const s = song(); setRepeat(s.bars, 0, 1, 2); return s; };
  const first = () => shots.find(x => x.from === 0)!;
  const run = async (sec: number) => { for (let t = 0; t < sec; t += 0.05) await vi.advanceTimersByTimeAsync(50); };

  it("starts at the first pass by default", async () => {
    await start(player(repeated()), 1, 0);
    expect([first().bar, first().pass]).toEqual([1, 1]);
  });
  it("starts at the pass asked for", async () => {
    const p = player(repeated());
    void p.play(1, 0, { pass: 2 }); await vi.advanceTimersByTimeAsync(5); p.stop();
    expect([first().bar, first().pass]).toEqual([1, 2]);
  });
  it("falls back to the first pass when the bar has no such pass", async () => {
    const p = player(repeated());
    void p.play(1, 0, { pass: 7 }); await vi.advanceTimersByTimeAsync(5); p.stop();
    expect([first().bar, first().pass]).toEqual([1, 1]);
  });
  it("while playing, a restart inside the repeat keeps the pass that is sounding", async () => {
    const p = player(repeated());
    void p.play(0, 0, { pass: 2 }); await run(0.5);
    shots = [];
    void p.play(1, 0); await vi.advanceTimersByTimeAsync(5); p.stop();
    expect([first().bar, first().pass]).toEqual([1, 2]);
  });
  it("an exact occurrence that no longer belongs to the bar is ignored", async () => {
    const p = player(repeated());
    void p.play(1, 0, { occ: 0 }); await vi.advanceTimersByTimeAsync(5); p.stop();
    expect([first().bar, first().pass]).toEqual([1, 1]);
  });
  it("while playing, a pass that does not exist falls back to the nearest occurrence", async () => {
    const p = player(repeated());
    void p.play(0, 0, { pass: 2 }); await run(0.5);
    shots = [];
    void p.play(1, 0, { pass: 7 }); await vi.advanceTimersByTimeAsync(5); p.stop();
    expect([first().bar, first().pass]).toEqual([1, 2]);
  });
  it("announces the pass again when the same occurrence is started again", async () => {
    const seen: [number, number][] = [], p = player(repeated());
    p.onPass = (pass, of) => { seen.push([pass, of]); };
    void p.play(0, 0); await run(0.5); p.stop();
    void p.play(0, 0); await run(0.5); p.stop();
    expect(seen).toEqual([[1, 2], [1, 2]]);
  });
  it("reports the pass in progress while playing and while paused, not after a stop", async () => {
    const p = player(repeated());
    expect(p.passNow).toBeNull();
    void p.play(0, 0, { pass: 2 }); await run(0.5);
    expect(p.passNow).toEqual({ pass: 2, of: 2 });
    p.pause();
    expect(p.passNow).toEqual({ pass: 2, of: 2 });
    p.stop();
    expect(p.passNow).toBeNull();
  });
  it("has no pass to report outside a repeat", async () => {
    const p = player(repeated());
    void p.play(2, 0); await run(0.5);
    expect(p.passNow).toBeNull();
    p.stop();
  });
  it("announces the pass and the count at each bar of a repeat", async () => {
    const seen: [number, number][] = [], p = player(repeated());
    p.onPass = (pass, of) => { seen.push([pass, of]); };
    void p.play(0, 0); await run(13); p.stop();
    expect(seen.slice(0, 6)).toEqual([[1, 2], [1, 2], [2, 2], [2, 2], [1, 1], [1, 1]]);
  });
  it("a pause on the second pass resumes on the second pass", async () => {
    const p = player(repeated());
    void p.play(0, 0, { pass: 2 }); await run(0.5);
    p.pause(); shots = [];
    void p.resume(); await vi.advanceTimersByTimeAsync(5); p.stop();
    expect([shots[0].bar, shots[0].pass]).toEqual([0, 2]);
  });
  it("stopping forgets the pass of a pause", async () => {
    const p = player(repeated());
    void p.play(0, 0, { pass: 2 }); await run(0.5);
    p.pause(); p.stop(); shots = [];
    void p.play(0, 0); await vi.advanceTimersByTimeAsync(5); p.stop();
    expect(first().pass).toBe(1);
  });
});
