import { describe, expect, it } from "vitest";
import { type PracticeConfig, MAX_SPEED, MIN_SPEED, Practice, describePractice } from "./practice";

const cfg = (o: Partial<PracticeConfig> = {}): PracticeConfig => ({ start: 0.5, max: 1, stepPct: 10, loopsPerStep: 1, precountBars: 0, pauseSeconds: 0, ...o });

describe("Practice", () => {
  it("advances only after the configured number of completed loops", () => {
    const p = new Practice({ start: 0.6, max: 1, stepPct: 10, loopsPerStep: 2, precountBars: 0, pauseSeconds: 0 }, 100);
    expect(p.onLoopComplete().speed).toBeCloseTo(0.6, 6);
    expect(p.onLoopComplete().speed).toBeCloseTo(0.7, 6);
  });
  it("a bpm step is converted against the base tempo", () => {
    const p = new Practice({ start: 0.5, max: 1, stepBpm: 5, loopsPerStep: 1, precountBars: 0, pauseSeconds: 0 }, 100);
    p.onLoopComplete(); expect(p.speed).toBeCloseTo(0.55, 6);
    const q = new Practice(cfg({ stepBpm: 5 }), 50);
    q.onLoopComplete(); expect(q.speed).toBeCloseTo(0.6, 6);
  });
  it("never exceeds the maximum and reports done", () => {
    const p = new Practice({ start: 0.9, max: 1, stepPct: 50, loopsPerStep: 1, precountBars: 0, pauseSeconds: 0 }, 100);
    expect(p.onLoopComplete().done).toBe(false);
    expect(p.speed).toBe(1);
    expect(p.onLoopComplete().done).toBe(true);
    expect(p.speed).toBe(1);
  });
  it("previous level goes back one step and pause does not count a loop", () => {
    const p = new Practice({ start: 0.5, max: 1, stepPct: 10, loopsPerStep: 1, precountBars: 0, pauseSeconds: 0 }, 100);
    p.onLoopComplete(); p.onLoopComplete(); p.pause(); p.previous(); expect(p.speed).toBeCloseTo(0.6, 6);
  });
  it("starts at the starting speed, not done", () => {
    const p = new Practice(cfg({ start: 0.7 }), 100);
    expect(p.speed).toBe(0.7);
    expect(p.done).toBe(false);
    expect(p.paused).toBe(false);
  });
  it("the loops counted toward a level reset when the level changes", () => {
    const p = new Practice(cfg({ loopsPerStep: 3 }), 100);
    p.onLoopComplete(); p.onLoopComplete();
    expect(p.speed).toBeCloseTo(0.5, 6);
    expect(p.onLoopComplete().speed).toBeCloseTo(0.6, 6);
    p.onLoopComplete(); p.onLoopComplete();
    expect(p.speed).toBeCloseTo(0.6, 6);
    expect(p.loopsLeft).toBe(1);
  });
  it("a loop finished while paused is not counted", () => {
    const p = new Practice(cfg(), 100);
    p.pause();
    expect(p.onLoopComplete()).toEqual({ speed: 0.5, done: false });
    p.resume();
    expect(p.onLoopComplete().speed).toBeCloseTo(0.6, 6);
  });
  it("pause keeps the loops already counted for the level", () => {
    const p = new Practice(cfg({ loopsPerStep: 2 }), 100);
    p.onLoopComplete();
    p.pause(); p.resume();
    expect(p.loopsLeft).toBe(1);
    expect(p.onLoopComplete().speed).toBeCloseTo(0.6, 6);
  });
  it("previous goes back along the steps, even when the last one was cut at the maximum", () => {
    const p = new Practice(cfg({ start: 0.9, stepPct: 50 }), 100);
    p.onLoopComplete();
    expect(p.speed).toBe(1);
    expect(p.previous()).toBeCloseTo(0.9, 6);
    expect(p.done).toBe(false);
  });
  it("previous stops at the starting speed and forgets the loops of the level", () => {
    const p = new Practice(cfg({ loopsPerStep: 2 }), 100);
    p.onLoopComplete();
    expect(p.previous()).toBe(0.5);
    expect(p.previous()).toBe(0.5);
    expect(p.loopsLeft).toBe(2);
  });
  it("previous after done reopens the practice", () => {
    const p = new Practice(cfg({ start: 1 }), 100);
    expect(p.onLoopComplete().done).toBe(true);
    p.previous();
    expect(p.done).toBe(true);
    const q = new Practice(cfg({ start: 0.9, stepPct: 10 }), 100);
    q.onLoopComplete(); q.onLoopComplete();
    expect(q.done).toBe(true);
    expect(q.previous()).toBeCloseTo(0.9, 6);
    expect(q.done).toBe(false);
  });
  it("after done the loops keep reporting done at the maximum", () => {
    const p = new Practice(cfg({ start: 1 }), 100);
    p.onLoopComplete();
    expect(p.onLoopComplete()).toEqual({ speed: 1, done: true });
  });
  it("reset goes back to the start", () => {
    const p = new Practice(cfg(), 100);
    p.onLoopComplete(); p.onLoopComplete(); p.pause();
    p.reset();
    expect(p.speed).toBe(0.5);
    expect(p.paused).toBe(false);
    expect(p.done).toBe(false);
    expect(p.loopsLeft).toBe(1);
  });
  it("reset also forgets a finished run and the loops already counted", () => {
    const p = new Practice(cfg({ start: 1 }), 100);
    p.onLoopComplete();
    expect(p.done).toBe(true);
    p.reset();
    expect(p.done).toBe(false);
    const q = new Practice(cfg({ loopsPerStep: 3 }), 100);
    q.onLoopComplete(); q.onLoopComplete();
    q.reset();
    expect(q.loopsLeft).toBe(3);
  });
  it("steps of a tenth never leave a floating point tail", () => {
    const p = new Practice(cfg({ start: 0.55, max: 1.5, stepPct: 5 }), 100);
    const seen: number[] = [];
    for (let i = 0; i < 7; i++) { p.onLoopComplete(); seen.push(p.speed); }
    expect(seen).toEqual([0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9]);
  });
  it("a repeating decimal step does not drift", () => {
    const p = new Practice(cfg({ start: 0.5, max: 1.5, stepPct: 5, loopsPerStep: 1 }), 100);
    for (let i = 0; i < 10; i++) p.onLoopComplete();
    expect(p.speed).toBe(1);
  });
  it("the percentage step is in points of the base tempo, the bpm step wins when both are given", () => {
    const p = new Practice(cfg({ stepPct: 20, stepBpm: 5 }), 100);
    p.onLoopComplete();
    expect(p.speed).toBeCloseTo(0.55, 6);
  });
  it("keeps the speed inside what the player can play", () => {
    expect(new Practice(cfg({ start: 0.01 }), 100).speed).toBe(MIN_SPEED);
    expect(new Practice(cfg({ start: 9, max: 9 }), 100).speed).toBe(MAX_SPEED);
    const low = new Practice(cfg({ start: 0.8, max: 0.6 }), 100);
    expect(low.speed).toBe(0.6);
    expect(low.max).toBe(0.6);
    expect(low.config.start).toBe(0.6);
  });
  it("sets sensible values for settings that make no sense", () => {
    for (const bad of [{ stepPct: 0 }, { stepPct: -5 }, { stepPct: NaN }, { stepPct: undefined, stepBpm: undefined }, { stepBpm: 0, stepPct: undefined }]) {
      const p = new Practice(cfg(bad as Partial<PracticeConfig>), 100);
      p.onLoopComplete();
      expect(p.speed).toBeGreaterThan(0.5);
    }
    const n = new Practice(cfg({ loopsPerStep: 0 }), 100);
    expect(n.loopsLeft).toBe(1);
    expect(n.onLoopComplete().speed).toBeCloseTo(0.6, 6);
    const f = new Practice(cfg({ loopsPerStep: 2.9 }), 100);
    f.onLoopComplete(); expect(f.speed).toBe(0.5);
    f.onLoopComplete(); expect(f.speed).toBeCloseTo(0.6, 6);
    const z = new Practice(cfg({ stepBpm: 5, stepPct: undefined }), 0);
    z.onLoopComplete(); expect(z.speed).toBeCloseTo(0.6, 6);
    expect(new Practice(cfg({ precountBars: 99 }), 100).config.precountBars).toBe(8);
    expect(new Practice(cfg({ precountBars: -1 }), 100).config.precountBars).toBe(0);
    expect(new Practice(cfg({ precountBars: 1.7 }), 100).config.precountBars).toBe(1);
    expect(new Practice(cfg({ pauseSeconds: 999 }), 100).config.pauseSeconds).toBe(60);
    expect(new Practice(cfg({ pauseSeconds: -3 }), 100).config.pauseSeconds).toBe(0);
    expect(new Practice(cfg({ pauseSeconds: NaN }), 100).config.pauseSeconds).toBe(0);
  });
  it("keeps what the user asked for, as given", () => {
    const p = new Practice(cfg({ precountBars: 2, pauseSeconds: 1.5 }), 100);
    expect(p.config).toMatchObject({ start: 0.5, max: 1, precountBars: 2, pauseSeconds: 1.5 });
  });
  it("loopsLeft counts down to the next step", () => {
    const p = new Practice(cfg({ loopsPerStep: 3 }), 100);
    expect(p.loopsLeft).toBe(3);
    p.onLoopComplete();
    expect(p.loopsLeft).toBe(2);
  });
});

describe("describePractice", () => {
  it("says the speed, the loops left and the state in words", () => {
    const p = new Practice(cfg({ loopsPerStep: 2 }), 100);
    expect(describePractice(p)).toBe("Practice: 50 percent of the tempo, 2 loops before the next step");
    p.onLoopComplete();
    expect(describePractice(p)).toBe("Practice: 50 percent of the tempo, 1 loop before the next step");
    p.pause();
    expect(describePractice(p)).toBe("Practice paused: 50 percent of the tempo, 1 loop before the next step");
  });
  it("says when the maximum has been played", () => {
    const p = new Practice(cfg({ start: 1 }), 100);
    p.onLoopComplete();
    expect(describePractice(p)).toBe("Practice done: 100 percent of the tempo");
  });
});
