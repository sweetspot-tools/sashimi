import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));

import { Player } from "./audio";
import { toOccurrences } from "./core/playback";
import { bt, songOf } from "./fixtures";
import { Q, type Song } from "./model";

type Snd = { at: number; midi: number; gain: number; kind: string };
type Inside = { scheduleBar: (o: unknown, at: number, from: number) => number; queue: Snd[]; seq: unknown[]; click: (at: number, accent: string) => void };
const song = (): Song => songOf([Array.from({ length: 3 }, () => [[bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0")]])]);
const clicksOf = (s: Song, bar = 0, o: { clickGain?: number; from?: number } = {}) => {
  const p = new Player(() => s), i = p as unknown as Inside, seq = toOccurrences(s);
  i.seq = seq; p.metronome = true;
  if (o.clickGain !== undefined) p.clickGain = o.clickGain;
  i.scheduleBar(seq.find(x => x.bar === bar)!, 10, o.from ?? 0);
  return i.queue.filter(q => q.kind === "click").map(q => ({ at: +(q.at - 10).toFixed(6), midi: q.midi, gain: q.gain }));
};
const SIX8 = () => { const s = songOf([[[[bt(8, "1/0"), bt(8), bt(8), bt(8), bt(8), bt(8)]]]]); s.bars[0].ts = [6, 8]; return s; };

describe("metronome accents", () => {
  it("4/4 clicks strong on one and weak on the other beats", () => {
    expect(clicksOf(song()).map(c => [c.midi, c.gain])).toEqual([[1, 1], [0, 1], [0, 1], [0, 1]]);
  });
  it("6/8 clicks every eighth, strong, medium on the second group, weak elsewhere", () => {
    const c = clicksOf(SIX8());
    expect(c.map(x => x.midi)).toEqual([1, 0, 0, 1, 0, 0]);
    expect(c.map(x => x.gain)).toEqual([1, 1, 1, 0.6, 1, 1]);
    expect(c.map(x => x.at)).toEqual([0, 0.25, 0.5, 0.75, 1, 1.25]);
  });
  it("the click level is independent and scales every accent", () => {
    expect(clicksOf(SIX8(), 0, { clickGain: 0.5 }).map(x => x.gain)).toEqual([0.5, 0.5, 0.5, 0.3, 0.5, 0.5]);
  });
  it("starting mid-bar skips the clicks already past", () => {
    expect(clicksOf(song(), 0, { from: 2 * Q }).map(c => c.at)).toEqual([0, 0.5]);
  });
  it("a pickup clicks on the last beats of the measure it completes", () => {
    const s = song(); s.bars[0].pickup = true; s.tracks[0].bars[0] = [[bt(4, "1/0"), bt(4, "1/0")]];
    const c = clicksOf(s);
    expect(c.map(x => x.at)).toEqual([0, 0.5]);
    expect(c.map(x => x.midi)).toEqual([0, 0]);
  });
  it("a pickup whose content starts on a strong beat keeps the strong click", () => {
    const s = song(); s.bars[0].pickup = true; s.tracks[0].bars[0] = [[bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0")]];
    expect(clicksOf(s).map(x => x.midi)).toEqual([1, 0, 0, 0]);
  });
});

describe("precount", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("window", globalThis); vi.stubGlobal("document", { hidden: false }); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const count = async (s: Song, o: { bars: number; speed?: number; bar?: number }) => {
    const p = new Player(() => s), i = p as unknown as Inside, calls: { at: number; accent: string }[] = [];
    const real = i.click.bind(p);
    i.click = (at, accent) => { calls.push({ at, accent }); real(at, accent); };
    p.precount = o.bars;
    if (o.speed) p.speed = o.speed;
    void p.play(o.bar ?? 0, 0); await vi.advanceTimersByTimeAsync(5); p.stop();
    return calls;
  };
  it("defaults to no precount", () => expect(new Player(() => song()).precount).toBe(0));
  it("zero bars gives no click", async () => expect(await count(song(), { bars: 0 })).toEqual([]));
  it("two bars give eight clicks spaced by the beat, one strong per bar", async () => {
    const c = await count(song(), { bars: 2 });
    expect(c).toHaveLength(8);
    expect(c.map(x => x.accent)).toEqual(["strong", "weak", "weak", "weak", "strong", "weak", "weak", "weak"]);
    expect(c.slice(1).map((x, k) => +(x.at - c[k].at).toFixed(6))).toEqual(Array(7).fill(0.5));
  });
  it("follows the playing speed", async () => {
    const c = await count(song(), { bars: 1, speed: 2 });
    expect(+(c[1].at - c[0].at).toFixed(6)).toBe(0.25);
  });
  it("uses the written meter of the start bar", async () => {
    const s = song(); s.bars[1].ts = [6, 8];
    const c = await count(s, { bars: 1, bar: 1 });
    expect(c.map(x => x.accent)).toEqual(["strong", "weak", "weak", "medium", "weak", "weak"]);
  });
  it("a pickup start gives whole bars of the written meter", async () => {
    const s = song(); s.bars[0].pickup = true; s.tracks[0].bars[0] = [[bt(4, "1/0")]];
    expect(await count(s, { bars: 1 })).toHaveLength(4);
  });
  it("the music starts after the precount", async () => {
    const first = async (bars: number) => {
      const s = song(), p = new Player(() => s), i = p as unknown as Inside, seen: number[] = [], real = i.scheduleBar.bind(p);
      i.scheduleBar = (o, at, from) => { seen.push(at); return real(o, at, from); };
      const t = performance.now() / 1000; p.precount = bars; void p.play(0, 0); await vi.advanceTimersByTimeAsync(bars * 2000 + 500); p.stop();
      return seen[1] - t;
    };
    expect(await first(0)).toBeGreaterThan(0);
    expect((await first(1)) - (await first(0))).toBeCloseTo(2, 1);
    expect((await first(3)) - (await first(0))).toBeCloseTo(6, 1);
  });
});
