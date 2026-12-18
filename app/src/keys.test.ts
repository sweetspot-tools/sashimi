import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyKeys, cmd, commands, keyName, rebindKey, resetKeys } from "./commands";
import { prefs } from "./state";

vi.stubGlobal("localStorage", { setItem: () => {}, getItem: () => null });
const ev = (init: Partial<KeyboardEvent>) => ({ ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...init }) as KeyboardEvent;
beforeEach(() => { prefs.keys = {}; applyKeys(); });

describe("rebinding shortcuts", () => {
  it("gives a command the key the user chose and takes the old one away", () => {
    const before = cmd("search").key;
    expect(before).toBe("Ctrl+k");
    expect(rebindKey("search", "Ctrl+Shift+p")).toBeUndefined();
    expect(cmd("search").key).toBe("Ctrl+Shift+p");
    expect(commands.filter(c => c.key === "Ctrl+k")).toHaveLength(0);
    expect(prefs.keys).toEqual({ search: "Ctrl+Shift+p" });
  });
  it("refuses a key that belongs to another command and changes nothing", () => {
    const res = rebindKey("search", cmd("shortcuts").key!);
    expect(res).toEqual({ conflict: "shortcuts" });
    expect(cmd("search").key).toBe("Ctrl+k");
    expect(prefs.keys).toEqual({});
  });
  it("refuses a key the score uses", () => {
    expect(rebindKey("search", "ArrowLeft")).toEqual({ conflict: "ArrowLeft" });
    expect(cmd("search").key).toBe("Ctrl+k");
  });
  it("an empty key removes the shortcut", () => {
    expect(rebindKey("search", "")).toBeUndefined();
    expect(cmd("search").key).toBeUndefined();
  });
  it("restoring the original key drops the override", () => {
    rebindKey("search", "Ctrl+Shift+p");
    rebindKey("search", "Ctrl+k");
    expect(prefs.keys).toEqual({});
  });
  it("resetKeys brings every original back", () => {
    rebindKey("search", "Ctrl+Shift+p");
    rebindKey("shortcuts", "");
    resetKeys();
    expect([cmd("search").key, cmd("shortcuts").key]).toEqual(["Ctrl+k", "F1"]);
    expect(prefs.keys).toEqual({});
  });
  it("applies the stored choice when keys are applied again", () => {
    prefs.keys = { search: "Ctrl+Shift+p" };
    applyKeys();
    expect(cmd("search").key).toBe("Ctrl+Shift+p");
  });
});

describe("keyName", () => {
  it("writes modifiers in the order commands use", () => {
    expect(keyName(ev({ key: "K", ctrlKey: true, shiftKey: true }))).toBe("Ctrl+Shift+k");
    expect(keyName(ev({ key: "t", altKey: true }))).toBe("Alt+t");
    expect(keyName(ev({ key: "F1" }))).toBe("F1");
    expect(keyName(ev({ key: "F1", shiftKey: true }))).toBe("Shift+F1");
    expect(keyName(ev({ key: "m", metaKey: true }))).toBe("Ctrl+m");
  });
});
