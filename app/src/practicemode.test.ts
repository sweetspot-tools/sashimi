import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));

import { DEFAULT_CONFIG, afterStop, endPractice, hooks, loadConfig, practiceNow, practiceStatus, previousLevel, saveConfig, startPractice, togglePracticePause } from "./practicemode";
import { player } from "./player";
import type { PracticeConfig } from "./practice";

const cfg = (o: Partial<PracticeConfig> = {}): PracticeConfig => ({ start: 0.5, max: 1, stepPct: 10, loopsPerStep: 1, precountBars: 0, pauseSeconds: 0, ...o });
let speeds: number[], changes: number, pause: ReturnType<typeof vi.spyOn>, resume: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  endPractice(); store.clear();
  player.speed = 1; player.precount = 0; player.loop = null; player.onLoop = () => 0;
  speeds = []; changes = 0;
  hooks.speed = s => void speeds.push(s); hooks.change = () => void changes++;
  pause = vi.spyOn(player, "pause").mockImplementation(() => {});
  resume = vi.spyOn(player, "resume").mockResolvedValue(undefined);
  vi.spyOn(player, "paused", "get").mockReturnValue(null);
});

describe("practice on the player", () => {
  it("starts at the starting speed on the chosen loop, with the practice precount", () => {
    startPractice(cfg({ precountBars: 2 }), [1, 2], 100);
    expect(player.speed).toBe(0.5);
    expect(player.loop).toEqual([1, 2]);
    expect(player.precount).toBe(2);
    expect(speeds).toEqual([0.5]);
    expect(practiceNow()).not.toBeNull();
  });
  it("the loop is a copy", () => {
    const loop: [number, number] = [0, 1];
    startPractice(cfg(), loop, 100);
    loop[0] = 5;
    expect(player.loop).toEqual([0, 1]);
  });
  it("each completed loop counts, and the speed goes up when the loops are done", () => {
    startPractice(cfg({ loopsPerStep: 2 }), [0, 1], 100);
    expect(player.onLoop()).toBe(0);
    expect(player.speed).toBe(0.5);
    player.onLoop();
    expect(player.speed).toBeCloseTo(0.6, 6);
    expect(speeds.at(-1)).toBeCloseTo(0.6, 6);
  });
  it("the pause between loops is what the hook gives back", () => {
    startPractice(cfg({ pauseSeconds: 2.5 }), [0, 1], 100);
    expect(player.onLoop()).toBe(2.5);
  });
  it("at the end the loop is cleared so the last pass plays out, and stopping then restores the player", () => {
    player.speed = 0.8; player.precount = 3;
    startPractice(cfg({ start: 1, precountBars: 1 }), [0, 1], 100);
    expect(player.onLoop()).toBe(0);
    expect(player.loop).toBeNull();
    expect(practiceNow()!.done).toBe(true);
    expect(practiceStatus()).toContain("done");
    afterStop();
    expect(practiceNow()).toBeNull();
    expect(player.speed).toBe(0.8);
    expect(player.precount).toBe(3);
    expect(speeds.at(-1)).toBe(0.8);
  });
  it("a stop that is not a pause ends the practice", () => {
    startPractice(cfg(), [0, 1], 100);
    afterStop();
    expect(practiceNow()).toBeNull();
    expect(player.speed).toBe(1);
    expect(player.loop).toEqual([0, 1]);
  });
  it("a stop that is a pause keeps it", () => {
    startPractice(cfg(), [0, 1], 100);
    vi.spyOn(player, "paused", "get").mockReturnValue({ bar: 0, tick: 0 });
    afterStop();
    expect(practiceNow()).not.toBeNull();
  });
  it("afterStop with no practice does nothing", () => {
    player.speed = 0.7;
    afterStop();
    expect(player.speed).toBe(0.7);
  });
  it("previous level takes the speed back at once", () => {
    startPractice(cfg(), [0, 1], 100);
    player.onLoop(); player.onLoop();
    expect(player.speed).toBeCloseTo(0.7, 6);
    previousLevel();
    expect(player.speed).toBeCloseTo(0.6, 6);
    expect(speeds.at(-1)).toBeCloseTo(0.6, 6);
  });
  it("previous level without practice does nothing", () => {
    previousLevel();
    expect(player.speed).toBe(1);
    expect(speeds).toEqual([]);
  });
  it("pause stops the music and the counting, resume goes on", () => {
    startPractice(cfg(), [0, 1], 100);
    togglePracticePause();
    expect(pause).toHaveBeenCalledTimes(1);
    expect(practiceNow()!.paused).toBe(true);
    expect(practiceStatus()).toContain("paused");
    togglePracticePause();
    expect(resume).toHaveBeenCalledTimes(1);
    expect(practiceNow()!.paused).toBe(false);
    expect(practiceStatus()).not.toContain("paused");
  });
  it("pause without practice does nothing", () => {
    togglePracticePause();
    expect(pause).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
  });
  it("ending restores the speed and the precount that were there before", () => {
    player.speed = 0.9; player.precount = 2;
    startPractice(cfg(), [0, 1], 100);
    player.onLoop();
    endPractice();
    expect(player.speed).toBe(0.9);
    expect(player.precount).toBe(2);
    expect(player.onLoop()).toBe(0);
    player.onLoop();
    expect(player.speed).toBe(0.9);
    expect(practiceStatus()).toBe("");
    expect(changes).toBeGreaterThan(0);
  });
  it("starting again leaves the first practice and remembers the real previous speed", () => {
    player.speed = 0.9;
    startPractice(cfg(), [0, 1], 100);
    startPractice(cfg({ start: 0.7 }), [2, 3], 100);
    expect(player.speed).toBe(0.7);
    expect(player.loop).toEqual([2, 3]);
    endPractice();
    expect(player.speed).toBe(0.9);
  });
  it("the status line speaks in words", () => {
    startPractice(cfg({ loopsPerStep: 2 }), [0, 1], 100);
    expect(practiceStatus()).toBe("Practice: 50 percent of the tempo, 2 loops before the next step");
  });
});

describe("saved choices", () => {
  it("come back as they were saved", () => {
    saveConfig(cfg({ start: 0.7, stepBpm: 4, stepPct: undefined, loopsPerStep: 3, precountBars: 1, pauseSeconds: 2 }));
    expect(loadConfig()).toEqual({ start: 0.7, max: 1, stepBpm: 4, loopsPerStep: 3, precountBars: 1, pauseSeconds: 2 });
    saveConfig(cfg({ stepPct: 15 }));
    expect(loadConfig()).toMatchObject({ stepPct: 15 });
    expect(loadConfig()).not.toHaveProperty("stepBpm");
  });
  it("start from the defaults when nothing is saved or the text is broken", () => {
    expect(loadConfig()).toEqual(DEFAULT_CONFIG);
    store.set("sashimi.practice", "{nope");
    expect(loadConfig()).toEqual(DEFAULT_CONFIG);
    for (const raw of ["null", "3", '"x"', "[]"]) { store.set("sashimi.practice", raw); expect(loadConfig()).toEqual(DEFAULT_CONFIG); }
  });
  it("a hand-edited file with both steps keeps the one the practice would use, the bpm step", () => {
    store.set("sashimi.practice", JSON.stringify({ stepPct: 20, stepBpm: 5 }));
    expect(loadConfig()).toMatchObject({ stepBpm: 5 });
    expect(loadConfig()).not.toHaveProperty("stepPct");
  });
  it("a field of the wrong type falls back alone", () => {
    store.set("sashimi.practice", JSON.stringify({ start: "x", max: 1.2, loopsPerStep: null, precountBars: 2, pauseSeconds: NaN, stepPct: "a" }));
    expect(loadConfig()).toEqual({ start: DEFAULT_CONFIG.start, max: 1.2, loopsPerStep: DEFAULT_CONFIG.loopsPerStep, precountBars: 2, pauseSeconds: DEFAULT_CONFIG.pauseSeconds, stepPct: DEFAULT_CONFIG.stepPct });
  });
  it("a storage that refuses does not break saving or loading", () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); } });
    expect(() => saveConfig(cfg())).not.toThrow();
    expect(loadConfig()).toEqual(DEFAULT_CONFIG);
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
  });
});
