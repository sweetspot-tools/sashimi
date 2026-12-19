import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn(async (cmd: string) => (cmd === "audio_play" ? { time: 0, delay: 0 } : undefined)));
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));

import { Player } from "./audio";
import { bt, songOf } from "./fixtures";

beforeEach(() => { invoke.mockClear(); });

describe("panic", () => {
  it("silences the engine even when nothing is playing", () => {
    const p = new Player(() => songOf([[[[bt(4)]]]]));
    p.panic();
    expect(invoke).toHaveBeenCalledWith("audio_halt");
  });
  it("stops playback and reports the stop", async () => {
    vi.useFakeTimers(); vi.stubGlobal("window", globalThis); vi.stubGlobal("document", { hidden: false });
    try {
      const p = new Player(() => songOf([[[[bt(4, "1/0")]]]])); let stops = 0;
      p.onStop = () => { stops++; };
      void p.play(0, 0); await vi.advanceTimersByTimeAsync(50);
      expect(p.playing).toBe(true);
      invoke.mockClear();
      p.panic();
      expect(p.playing).toBe(false);
      expect(stops).toBe(1);
      expect(invoke).toHaveBeenCalledWith("audio_halt");
    } finally { vi.useRealTimers(); vi.unstubAllGlobals(); }
  });
  it("forgets a pause", async () => {
    vi.useFakeTimers(); vi.stubGlobal("window", globalThis); vi.stubGlobal("document", { hidden: false });
    try {
      const p = new Player(() => songOf([[[[bt(4, "1/0")]]]]));
      void p.play(0, 0); await vi.advanceTimersByTimeAsync(50);
      p.pause();
      expect(p.paused).not.toBeNull();
      p.panic();
      expect(p.paused).toBeNull();
    } finally { vi.useRealTimers(); vi.unstubAllGlobals(); }
  });
});
