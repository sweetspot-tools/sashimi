import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));

import { Player } from "./audio";
import { bt, songOf } from "./fixtures";
import type { Song } from "./model";

type Inside = { scheduleBar: (o: unknown, at: number, from: number, launch?: unknown, end?: number) => number };
const song = (): Song => songOf([Array.from({ length: 4 }, () => [[bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0")]])]);
let shots: { at: number; bar: number }[];
const player = (s: Song) => {
  const p = new Player(() => s), i = p as unknown as Inside, real = i.scheduleBar.bind(p);
  i.scheduleBar = (o, at, from, launch, end) => { shots.push({ at, bar: (o as { bar: number }).bar }); return real(o, at, from, launch, end); };
  return p;
};
const run = async (sec: number) => { for (let t = 0; t < sec; t += 0.05) await vi.advanceTimersByTimeAsync(50); };
const starts = (bar: number) => shots.filter(x => x.at > 0 && x.bar === bar).map(x => x.at);

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("window", globalThis); vi.stubGlobal("document", { hidden: false }); shots = []; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const gaps = (xs: number[]) => xs.slice(1).map((x, i) => +(x - xs[i]).toFixed(6));

describe("Player.onLoop", () => {
  it("is called once each time the loop starts over, never for a plain playthrough", async () => {
    const p = player(song()); let n = 0;
    p.onLoop = () => { n++; return 0; };
    void p.play(0, 0); await run(9); p.stop();
    expect(n).toBe(0);
    shots = [];
    p.loop = [0, 1];
    void p.play(0, 0); await run(9); p.stop();
    expect(starts(0).length).toBeGreaterThanOrEqual(3);
    expect(n).toBe(starts(0).length - 1);
  });
  it("silence returned is left before the next loop starts", async () => {
    const a = player(song()); a.loop = [0, 1];
    void a.play(0, 0); await run(14); a.stop();
    const plain = gaps(starts(0));
    shots = [];
    const b = player(song()); b.loop = [0, 1]; let first = true;
    b.onLoop = () => { if (first) { first = false; return 1.5; } return 0; };
    void b.play(0, 0); await run(14); b.stop();
    const gapped = gaps(starts(0));
    expect(plain.length).toBeGreaterThanOrEqual(2);
    expect(gapped.length).toBeGreaterThanOrEqual(2);
    expect(gapped[0]).toBeCloseTo(plain[0] + 1.5, 6);
    expect(gapped[1]).toBeCloseTo(plain[1], 6);
  });
  it("the cursor waits at the start of the loop during the silence, and playing goes on afterwards", async () => {
    const p = player(song()); p.loop = [1, 2];
    const seen: { bar: number; tick: number; sec: number }[] = []; let first = true;
    p.onLoop = () => { if (first) { first = false; return 3; } return 0; };
    p.onPosition = (bar, tick, sec) => { seen.push({ bar, tick, sec }); };
    void p.play(1, 0); await run(9); p.stop();
    const at = starts(1);
    expect(at.length).toBeGreaterThanOrEqual(2);
    // bar 2 ends 4 s after the start, the silence lasts 3 s, then bar 1 starts again
    expect(at[1] - at[0]).toBeCloseTo(7, 6);
    const waiting = seen.filter(x => x.bar === 1 && x.tick === 0);
    expect(waiting.length).toBeGreaterThan(20);
    expect(Math.min(...waiting.map(x => x.sec))).toBeGreaterThanOrEqual(2 - 1e-6);
    expect(seen.at(-1)!.bar).toBeGreaterThanOrEqual(1);
  });
  it("a hook that clears the loop lets the last pass play out and ends there", async () => {
    const p = player(song()); p.loop = [0, 1]; let calls = 0, stopped = 0;
    p.onStop = () => { stopped++; };
    p.onLoop = () => { calls++; p.loop = null; return 5; };
    void p.play(0, 0); await run(14);
    expect(calls).toBe(1);
    expect(starts(0)).toHaveLength(1);
    expect(starts(1)).toHaveLength(1);
    expect(p.playing).toBe(false);
    expect(stopped).toBe(1);
  });
  it("a speed change made in the hook applies from the next loop", async () => {
    const p = player(song()); p.loop = [0, 1];
    p.onLoop = () => { p.speed = 2; return 0; };
    void p.play(0, 0); await run(8); p.stop();
    const one = starts(1), zero = starts(0);
    expect(one[0] - zero[0]).toBeCloseTo(2, 6);
    expect(zero[1] - one[0]).toBeCloseTo(2, 6);
    expect(one[1] - zero[1]).toBeCloseTo(1, 6);
  });
  it("a hook that gives nonsense leaves the timing alone", async () => {
    const plainP = player(song()); plainP.loop = [0, 1];
    void plainP.play(0, 0); await run(10); plainP.stop();
    const plain = gaps(starts(0));
    for (const v of [NaN, -3, Infinity]) {
      shots = [];
      const p = player(song()); p.loop = [0, 1]; p.onLoop = () => v;
      void p.play(0, 0); await run(10); p.stop();
      expect(gaps(starts(0)).slice(0, 1)).toEqual(plain.slice(0, 1));
    }
  });
});
