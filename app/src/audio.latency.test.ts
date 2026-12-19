import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));

import { Player } from "./audio";
import { bt, songOf } from "./fixtures";
import type { Destination } from "./latency";
import type { Song } from "./model";

const song = (): Song => songOf([Array.from({ length: 2 }, () => [[bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0")]])]);
const run = async (sec: number) => { for (let t = 0; t < sec; t += 0.01) await vi.advanceTimersByTimeAsync(10); };
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("window", globalThis); vi.stubGlobal("document", { hidden: false }); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** Quando (orologio finto, secondi) il cursore arriva sulla prima battuta e quando sulla seconda. */
async function arrival(dests: Destination[] | undefined) {
  const p = new Player(() => song()); if (dests) p.destinations = dests;
  const at: Record<number, number> = {}, start = performance.now() / 1000;
  p.onPosition = bar => { at[bar] ??= performance.now() / 1000 - start; };
  void p.play(0, 0); await run(5); p.stop();
  return at;
}

describe("Player latency reference", () => {
  it("with no destinations nothing moves", async () => {
    const a = await arrival(undefined), b = await arrival([]);
    expect(b[0] - a[0]).toBeCloseTo(0, 1);
  });
  it("the cursor waits for the slowest destination to be audible", async () => {
    const a = await arrival([]);
    const b = await arrival([{ id: "int", latencyMs: 20, calibrated: true }, { id: "usb", latencyMs: 300, calibrated: true }]);
    expect(b[0] - a[0]).toBeGreaterThan(0.25);
    expect(b[0] - a[0]).toBeLessThan(0.35);
    expect(b[1] - b[0]).toBeCloseTo(a[1] - a[0], 1);
  });
  it("the cursor never gets ahead of the sound when a destination is slower", async () => {
    const a = await arrival([]);
    const b = await arrival([{ id: "usb", latencyMs: 100, calibrated: false }]);
    expect(b[1]).toBeGreaterThan(a[1]);
  });
});
