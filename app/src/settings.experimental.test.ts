import { beforeEach, describe, expect, it, vi } from "vitest";
const saved: Record<string, string> = {};
vi.stubGlobal("localStorage", { setItem: (k: string, v: string) => { saved[k] = v; }, getItem: () => null });
const { prefs } = await import("./state");
const { setExperimental } = await import("./settings");

beforeEach(() => { prefs.experimentalWriters = false; for (const k of Object.keys(saved)) delete saved[k]; });

describe("turning experimental writers on is a deliberate choice", () => {
  it("is not turned on when the question is declined", async () => {
    const redraw = vi.fn(), ask = vi.fn(async () => false);
    await setExperimental(true, redraw, ask);
    expect(ask).toHaveBeenCalledOnce();
    expect(prefs.experimentalWriters).toBe(false);
    expect(redraw).toHaveBeenCalledOnce();
  });
  it("is turned on and kept when accepted", async () => {
    await setExperimental(true, vi.fn(), async () => true);
    expect(prefs.experimentalWriters).toBe(true);
    expect(saved["sashimi.prefs"]).toContain('"experimentalWriters":true');
  });
  it("turning it off asks nothing", async () => {
    prefs.experimentalWriters = true;
    const ask = vi.fn(async () => false), redraw = vi.fn();
    await setExperimental(false, redraw, ask);
    expect(ask).not.toHaveBeenCalled();
    expect(prefs.experimentalWriters).toBe(false);
    expect(redraw).toHaveBeenCalledOnce();
  });
});
