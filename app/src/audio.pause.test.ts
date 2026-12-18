import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));

import { Player } from "./audio";
import { bt, songOf } from "./fixtures";
import { Song } from "./model";
import { ensureIds } from "./experiments/ids";

const make = (): Song => { const s = songOf([Array.from({ length: 8 }, () => [[bt(4, "1/0"), bt(4), bt(4), bt(4)]])]); ensureIds(s); return s; };
let song: Song, p: Player, stops: number, pauses: number, pos: { bar: number; tick: number }[], outputs: string[], from: { bar: number; from: number }[];
const internals = () => p as unknown as { scheduleBar: (o: { bar: number; start: number }, at: number, from: number) => number; fail: (e: unknown) => void };
const run = async (seconds: number) => { for (let t = 0; t < seconds; t += 0.05) await vi.advanceTimersByTimeAsync(50); };
const start = async (bar = 0, tick = 0) => { void p.play(bar, tick); await vi.advanceTimersByTimeAsync(5); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("document", { hidden: false });
  song = make(); stops = pauses = 0; pos = []; outputs = []; from = [];
  p = new Player(() => song);
  const real = internals().scheduleBar.bind(p);
  internals().scheduleBar = (o, at, f) => { if (at > 0) from.push({ bar: o.bar, from: f }); return real(o, at, f); };
  p.onStop = () => { stops++; };
  p.onPause = () => { pauses++; };
  p.onPosition = (bar, tick) => { pos.push({ bar, tick }); };
  p.onOutput = () => { outputs.push(p.output.audio); };
});
afterEach(() => { p.stop(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("pause", () => {
  it("stops the sound, keeps the position and does not report a stop", async () => {
    await start();
    await run(3);
    const last = pos[pos.length - 1];
    p.pause();
    expect(p.playing).toBe(false);
    expect(p.paused).toEqual({ bar: last.bar, tick: Math.floor(last.tick) });
    expect(p.paused!.bar).toBeGreaterThan(0);
    expect(pauses).toBe(1);
    expect(stops).toBe(0);
  });
  it("does nothing when nothing plays", () => {
    p.pause();
    expect(p.paused).toBeNull();
    expect(pauses).toBe(0);
  });
  it("resume plays from the paused position, not from the cursor", async () => {
    await start();
    await run(3);
    p.pause();
    const at = p.paused!;
    from.length = 0;
    void p.resume(); await vi.advanceTimersByTimeAsync(5);
    expect(p.playing).toBe(true);
    expect(p.paused).toBeNull();
    expect(from[0]).toEqual({ bar: at.bar, from: at.tick });
  });
  it("resume without a pause does nothing", async () => {
    await p.resume();
    expect(p.playing).toBe(false);
  });
  it("stop while paused forgets the position and reports the stop", async () => {
    await start();
    await run(2);
    p.pause();
    p.stop();
    expect(p.paused).toBeNull();
    expect(stops).toBe(1);
  });
  it("playing from somewhere else clears the pause", async () => {
    await start();
    await run(2);
    p.pause();
    await start(5);
    expect(p.paused).toBeNull();
  });
  it("pausing right after the start, before any position, resumes from the start", async () => {
    await start(2, 0);
    p.pause();
    expect(p.paused).toEqual({ bar: 2, tick: 0 });
  });
});

describe("output state", () => {
  it("starts ready with no MIDI and no external timeline", () => {
    expect(p.output).toEqual({ audio: "ready", midi: "none", external: "off" });
  });
  it("is starting until the engine answers, then ready", async () => {
    void p.play(0, 0);
    expect(p.output.audio).toBe("starting");
    await vi.advanceTimersByTimeAsync(5);
    expect(p.output.audio).toBe("ready");
    expect(outputs).toEqual(["starting", "ready"]);
  });
  it("tells nobody when the state does not change", () => {
    internals().fail("no device");
    internals().fail("no device");
    expect(outputs).toEqual(["error"]);
  });
  it("an engine failure shows as an audio error and a later start clears it", async () => {
    internals().fail("no device");
    expect(p.output.audio).toBe("error");
    await start();
    expect(p.output.audio).toBe("ready");
  });
});
