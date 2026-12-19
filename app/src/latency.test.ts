import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
import { LEAD_S, compensate, destinationsOf, loadProfiles, saveProfile, secondsToAudible } from "./latency";

beforeEach(() => store.clear());

describe("compensate", () => {
  it("delays faster destinations to align with the slowest", () => {
    const m = compensate([{ id: "int", latencyMs: 10, calibrated: true }, { id: "usb", latencyMs: 40, calibrated: true }], 1.0);
    expect(m.get("usb")).toBeCloseTo(1.0, 6); expect(m.get("int")).toBeCloseTo(1.03, 6);
  });
  it("an uncalibrated destination is still scheduled", () => expect(compensate([{ id: "a", latencyMs: 20, calibrated: false }], 2).get("a")).toBeCloseTo(2, 6));
  it("no destinations yields an empty map", () => expect(compensate([], 1).size).toBe(0));
  it("equal latencies send at the same time", () => {
    const m = compensate([{ id: "a", latencyMs: 12, calibrated: true }, { id: "b", latencyMs: 12, calibrated: true }], 3);
    expect([m.get("a"), m.get("b")]).toEqual([3, 3]);
  });
  it("a negative or broken latency counts as zero", () => {
    const m = compensate([{ id: "a", latencyMs: -50, calibrated: true }, { id: "b", latencyMs: NaN, calibrated: true }, { id: "c", latencyMs: 20, calibrated: true }], 0);
    expect(m.get("a")).toBeCloseTo(0.02, 6); expect(m.get("b")).toBeCloseTo(0.02, 6); expect(m.get("c")).toBeCloseTo(0, 6);
  });
});

describe("secondsToAudible", () => {
  it("the metronome and cursor use the slowest latency as the reference", () => expect(secondsToAudible([{ id: "a", latencyMs: 5, calibrated: false }, { id: "b", latencyMs: 25, calibrated: true }])).toBeCloseTo(0.025, 6));
  it("no destinations means no shift", () => expect(secondsToAudible([])).toBe(0));
  it("an impossible latency is capped at half a second", () => expect(secondsToAudible([{ id: "a", latencyMs: 9000, calibrated: true }])).toBe(0.5));
  it("broken values never move the cursor backwards", () => expect(secondsToAudible([{ id: "a", latencyMs: -9, calibrated: true }, { id: "b", latencyMs: Infinity, calibrated: true }])).toBe(0));
});

describe("profiles stay on this machine", () => {
  it("round trip", () => {
    saveProfile("usb", 38.5);
    expect(loadProfiles()).toEqual({ usb: { latencyMs: 38.5, calibrated: true } });
  });
  it("a second save replaces the first", () => {
    saveProfile("usb", 38.5); saveProfile("usb", 20);
    expect(loadProfiles().usb.latencyMs).toBe(20);
  });
  it("a refused value is not stored", () => {
    for (const bad of [-1, NaN, Infinity, 5000]) saveProfile("usb", bad);
    expect(loadProfiles()).toEqual({});
    expect(store.has("sashimi.latency")).toBe(false);
  });
  it("a stored value out of range is ignored on load", () => {
    store.set("sashimi.latency", JSON.stringify({ a: { latencyMs: 9000 }, b: { latencyMs: -3 }, c: { latencyMs: 500 } }));
    expect(Object.keys(loadProfiles())).toEqual(["c"]);
  });
  it("broken storage gives no profiles", () => {
    store.set("sashimi.latency", "{not json"); expect(loadProfiles()).toEqual({});
    store.set("sashimi.latency", JSON.stringify({ a: { latencyMs: "x" }, b: { latencyMs: 9 }, c: 4, __proto__: { latencyMs: 3 } }));
    expect(Object.keys(loadProfiles())).toEqual(["b"]);
  });
  it("a destination without a profile is listed as uncalibrated with the default", () => {
    saveProfile("usb", 30);
    expect(destinationsOf(["usb", "int"])).toEqual([{ id: "usb", latencyMs: 30, calibrated: true }, { id: "int", latencyMs: 0, calibrated: false }]);
  });
  it("an id that is a name from the object prototype is just uncalibrated", () => {
    expect(destinationsOf(["constructor", "toString"]).map(d => d.calibrated)).toEqual([false, false]);
  });
  it("the start lead stays what it was before", () => expect(LEAD_S).toBe(0.015));
});
