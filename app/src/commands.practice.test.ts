import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", (() => { const m = new Map<string, string>(); return { setItem: (k: string, v: string) => void m.set(k, v), getItem: (k: string) => m.get(k) ?? null, removeItem: (k: string) => void m.delete(k) }; })());
const h = vi.hoisted(() => ({ answer: {} as Record<string, string>, forms: [] as { title: string; fields: { id: string; value: string }[] }[] }));
vi.mock("./dialogs", async orig => ({ ...(await orig<typeof import("./dialogs")>()), form: (title: string, fields: { id: string; value: string }[], cb: (v: Record<string, string>) => void) => { h.forms.push({ title, fields }); cb(h.answer); } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));

import { applyKeys, cmd, commands } from "./commands";
import { bt, songOf } from "./fixtures";
import { player } from "./player";
import { endPractice, loadConfig, practiceNow } from "./practicemode";
import { prefs, st } from "./state";
import { transport } from "./transport";

const full = [bt(4, "6/0")];
let play: ReturnType<typeof vi.spyOn>, stop: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  prefs.keys = {}; applyKeys(); localStorage.removeItem("sashimi.practice");
  st.song = songOf([[[full], [full], [full], [full]]]);
  st.cur = { track: 0, bar: 1, voice: 0, beat: 0, s: 5 }; st.anchor = null; st.structural = null; st.hint = ""; st.mode = "written";
  h.forms.length = 0; h.answer = { start: "50", max: "100", step: "25", unit: "pct", loops: "2", precount: "1", pause: "0" };
  player.loop = null; player.speed = 1; player.precount = 0;
  play = vi.spyOn(player, "play").mockResolvedValue(undefined as never);
  stop = vi.spyOn(player, "stop").mockImplementation(() => {});
});
afterEach(() => { endPractice(); vi.restoreAllMocks(); });

describe("practice commands", () => {
  it("the four commands exist, in the sound group, with a keyboard route", () => {
    for (const id of ["practice", "practicePause", "practicePrevious", "practiceStop"]) {
      expect(commands.filter(c => c.id === id)).toHaveLength(1);
      expect(cmd(id).run).toBeTypeOf("function");
      expect(cmd(id).soon).toBeUndefined();
    }
  });
  it("the form starts from the stored choices", () => {
    cmd("practice").run!();
    expect(h.forms[0].fields.map(f => [f.id, f.value])).toEqual([["start", "60"], ["max", "100"], ["step", "10"], ["unit", "pct"], ["loops", "2"], ["precount", "0"], ["pause", "0"]]);
  });
  it("without a loop or selection the current bar loops, from its start, at the chosen speed", () => {
    cmd("practice").run!();
    expect(player.loop).toEqual([1, 1]);
    expect(player.speed).toBe(0.5);
    expect(player.precount).toBe(1);
    expect(play).toHaveBeenCalledWith(1, 0, { until: null });
    expect(practiceNow()).not.toBeNull();
  });
  it("a selection is the stretch, whatever the direction", () => {
    st.anchor = { bar: 3, beat: 0 }; st.cur.bar = 2;
    cmd("practice").run!();
    expect(player.loop).toEqual([2, 3]);
    expect(play).toHaveBeenCalledWith(2, 0, { until: null });
  });
  it("a loop already set wins over the selection", () => {
    player.loop = [0, 1]; st.anchor = { bar: 3, beat: 0 };
    cmd("practice").run!();
    expect(player.loop).toEqual([0, 1]);
  });
  it("the answers are saved for next time, and a step in bpm is kept as bpm", () => {
    h.answer = { ...h.answer, step: "5", unit: "bpm", loops: "3" };
    cmd("practice").run!();
    expect(loadConfig()).toMatchObject({ start: 0.5, max: 1, stepBpm: 5, loopsPerStep: 3, precountBars: 1, pauseSeconds: 0 });
    expect(loadConfig()).not.toHaveProperty("stepPct");
  });
  it("the pause between loops is kept and stored", () => {
    h.answer = { ...h.answer, pause: "4" };
    cmd("practice").run!();
    expect(practiceNow()!.config.pauseSeconds).toBe(4);
    expect(loadConfig().pauseSeconds).toBe(4);
  });
  it("previous goes back one level at once", () => {
    cmd("practice").run!();
    practiceNow()!.onLoopComplete(); practiceNow()!.onLoopComplete();
    player.speed = practiceNow()!.speed;
    expect(player.speed).toBe(0.75);
    cmd("practicePrevious").run!();
    expect(player.speed).toBe(0.5);
  });
  it("a blank or broken field falls back to the default instead of becoming zero", () => {
    h.answer = { ...h.answer, start: "", loops: "abc" };
    cmd("practice").run!();
    expect(loadConfig()).toMatchObject({ start: 0.6, loopsPerStep: 2 });
  });
  it("it stops what was playing before starting, and opens the transport at the loop start", () => {
    const begin = vi.spyOn(transport, "begin");
    cmd("practice").run!();
    expect(stop.mock.invocationCallOrder[0]).toBeLessThan(play.mock.invocationCallOrder[0]);
    expect(begin).toHaveBeenCalledWith({ from: { bar: 1, tick: 0 }, to: null });
  });
  it("the step in bpm uses the tempo of the first bar of the stretch", () => {
    h.answer = { ...h.answer, step: "10", unit: "bpm", start: "50", max: "100" };
    st.song.bars[1].tempo = 100;
    cmd("practice").run!();
    expect(practiceNow()!.config.stepBpm).toBe(10);
    const r = practiceNow()!.onLoopComplete(); expect(r.speed).toBe(0.5);
    const r2 = practiceNow()!.onLoopComplete(); expect(r2.speed).toBeCloseTo(0.6, 6);
  });
  it("the step in bpm is read in the unit the tempo is written in", () => {
    h.answer = { ...h.answer, step: "10", unit: "bpm", start: "50", max: "100", loops: "1" };
    st.song.bars[1].tempo = 100; st.song.bars[1].tempoUnit = { d: 4, dots: 1 };
    cmd("practice").run!();
    expect(practiceNow()!.onLoopComplete().speed).toBeCloseTo(0.6, 6);
  });
  it("pause, previous and stop are off with no practice", () => {
    for (const id of ["practicePause", "practicePrevious", "practiceStop"]) expect(cmd(id).off!()).toBe(true);
    cmd("practice").run!();
    for (const id of ["practicePause", "practicePrevious", "practiceStop"]) expect(cmd(id).off!()).toBe(false);
  });
  it("stop ends the practice, stops the player and gives back the speed", () => {
    player.speed = 0.9; cmd("practice").run!();
    expect(player.speed).toBe(0.5);
    cmd("practiceStop").run!();
    expect(practiceNow()).toBeNull();
    expect(player.speed).toBe(0.9);
    expect(stop).toHaveBeenCalledTimes(2);
  });
  it("pause toggles and the command reports it as on while paused", () => {
    vi.spyOn(player, "pause").mockImplementation(() => {});
    vi.spyOn(player, "resume").mockResolvedValue(undefined as never);
    cmd("practice").run!();
    expect(cmd("practicePause").on!()).toBe(false);
    cmd("practicePause").run!();
    expect(practiceNow()!.paused).toBe(true);
    expect(cmd("practicePause").on!()).toBe(true);
    cmd("practicePause").run!();
    expect(practiceNow()!.paused).toBe(false);
  });
});
