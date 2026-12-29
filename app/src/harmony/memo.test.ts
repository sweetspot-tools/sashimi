import { describe, expect, it, vi } from "vitest";
import { lastResult } from "./memo";

describe("lastResult", () => {
  it("recomputes when not asked to reuse", () => {
    const make = vi.fn((a: number) => ({ a })), f = lastResult(make);
    const x = f(false, 1), y = f(false, 1);
    expect(make).toHaveBeenCalledTimes(2);
    expect(x).not.toBe(y);
  });
  it("reuses while the key is the same", () => {
    const make = vi.fn((a: number, b: object) => ({ a, b })), f = lastResult(make), o = {};
    const x = f(true, 1, o);
    expect(f(true, 1, o)).toBe(x);
    expect(make).toHaveBeenCalledTimes(1);
  });
  it("recomputes when any part of the key changes, objects by identity", () => {
    const make = vi.fn((a: number, b: object) => ({ a, b })), f = lastResult(make), o = {};
    const x = f(true, 1, o);
    expect(f(true, 2, o)).not.toBe(x);
    expect(f(true, 2, {})).not.toBe(x);
    expect(make).toHaveBeenCalledTimes(3);
  });
  it("reset forgets", () => {
    const make = vi.fn((a: number) => ({ a })), f = lastResult(make);
    f(true, 1); f.reset(); f(true, 1);
    expect(make).toHaveBeenCalledTimes(2);
  });
  it("a reuse request on a changed key still stores the new one", () => {
    const make = vi.fn((a: number) => ({ a })), f = lastResult(make);
    f(true, 1); const y = f(true, 2);
    expect(f(true, 2)).toBe(y);
  });
});
