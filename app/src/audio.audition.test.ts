import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn(async (cmd: string, _args?: unknown) => (cmd === "audio_play" ? { time: 0, delay: 0 } : undefined)));
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));

import { Player } from "./audio";
import { bt, songOf } from "./fixtures";
import { newTrack } from "./model";

beforeEach(() => { invoke.mockClear(); invoke.mockImplementation(async (cmd: string, _args?: unknown) => (cmd === "audio_play" ? { time: 0, delay: 0 } : undefined)); });

describe("Player.audition", () => {
  it("plays one short sound per pitch, now, through the track's instrument", () => {
    const p = new Player(() => songOf([[[[bt(4)]]]]));
    const t = newTrack("electric", "G", 1, "#000");
    p.audition(t, 2, [60, 64]);
    const play = invoke.mock.calls.find(c => c[0] === "audio_play")!;
    const sounds = (play[1] as { sounds: { midi: number; at: number | null; len: number | null; track: number; kind: string }[] }).sounds;
    expect(sounds.map(s => s.midi)).toEqual([60, 64]);
    expect(sounds.every(s => s.at === null && s.len !== null && s.len <= 1 && s.track === 2 && s.kind === "electric")).toBe(true);
  });
  it("does nothing with no pitch", () => {
    const p = new Player(() => songOf([[[[bt(4)]]]]));
    p.audition(newTrack("electric", "G", 1, "#000"), 0, []);
    expect(invoke).not.toHaveBeenCalled();
  });
  it("does nothing while the transport plays", () => {
    const p = new Player(() => songOf([[[[bt(4)]]]]));
    p.playing = true;
    p.audition(newTrack("electric", "G", 1, "#000"), 0, [60]);
    expect(invoke).not.toHaveBeenCalled();
  });
  it("does not move the position or start the transport", () => {
    const p = new Player(() => songOf([[[[bt(4)]]]]));
    p.audition(newTrack("electric", "G", 1, "#000"), 0, [60]);
    expect(p.playing).toBe(false);
    expect(p.paused).toBeNull();
  });
  it("a failing engine reports through onAuditionFail", async () => {
    invoke.mockImplementation(async (cmd: string, _args?: unknown) => { if (cmd === "audio_play") throw new Error("device gone"); });
    const p = new Player(() => songOf([[[[bt(4)]]]]));
    let failed = 0;
    p.onAuditionFail = () => { failed++; };
    p.audition(newTrack("electric", "G", 1, "#000"), 0, [60]);
    await new Promise(r => setTimeout(r, 0));
    expect(failed).toBe(1);
  });
  it("clamps pitches to the MIDI range", () => {
    const p = new Player(() => songOf([[[[bt(4)]]]]));
    p.audition(newTrack("electric", "G", 1, "#000"), 0, [-5, 300]);
    const sounds = (invoke.mock.calls.find(c => c[0] === "audio_play")![1] as { sounds: { midi: number }[] }).sounds;
    expect(sounds.map(s => s.midi)).toEqual([0, 127]);
  });
});

describe("Player.release", () => {
  it("halts the engine when nothing plays", () => {
    const p = new Player(() => songOf([[[[bt(4)]]]]));
    p.release();
    expect(invoke).toHaveBeenCalledWith("audio_halt");
  });
  it("leaves the transport alone while it plays", () => {
    const p = new Player(() => songOf([[[[bt(4)]]]]));
    p.playing = true;
    p.release();
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("panic", () => {
  it("tells the audition to let go", () => {
    const p = new Player(() => songOf([[[[bt(4)]]]]));
    let n = 0;
    p.onRelease = () => { n++; };
    p.panic();
    expect(n).toBe(1);
  });
});
