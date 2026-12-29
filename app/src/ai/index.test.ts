import { beforeEach, describe, expect, it, vi } from "vitest";
vi.stubGlobal("localStorage", (() => { const m: Record<string, string> = {}; return { getItem: (k: string) => m[k] ?? null, setItem: (k: string, v: string) => { m[k] = v; }, removeItem: (k: string) => { delete m[k]; } }; })());
const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a), isTauri: () => false }));
import { Command, commands, enabled } from "../commands";
import { saveConfig, emptyConfig, upsertConnector } from "./config";
import { registerAssistant } from "./index";

const fresh = () => { const l: Command[] = []; registerAssistant(l); return l; };
const get = (l: Command[], id: string) => l.find(c => c.id === id)!;
beforeEach(() => { invoke.mockClear(); localStorage.removeItem("sashimi.assist.config"); });

describe("registerAssistant", () => {
  it("assistant command is registered with a keyboard shortcut", () => {
    const l = fresh();
    expect(get(l, "ai").key).toBe("Ctrl+Shift+i");
    expect(get(l, "ai").label).toBe("Assistente…");
    expect(get(l, "aiWholeSong").label).toBe("Revisione dell'intero brano…");
    expect(get(l, "aiSettings")).toBeTruthy();
    expect(l.every(c => c.group === "Assistente")).toBe(true);
  });
  it("the shortcut is not used by another command", () => {
    expect(commands.filter(c => c.key === "Ctrl+Shift+i")).toEqual([]);
  });
  it("no connector configured disables the command with a reason", () => {
    const l = fresh();
    for (const id of ["ai", "aiWholeSong"]) {
      expect(get(l, id).off!()).toBe(true);
      expect(enabled(get(l, id))).toBe(false);
      expect(get(l, id).soon).toMatch(/connessione/i);
    }
  });
  it("settings stay available without a connector so one can be added", () => {
    const l = fresh();
    expect(enabled(get(l, "aiSettings"))).toBe(true);
    expect(get(l, "aiSettings").soon).toBeUndefined();
  });
  it("a configured connector enables the command and clears the reason", () => {
    saveConfig(upsertConnector(emptyConfig(), { id: "main", kind: "local", label: "Locale", baseUrl: "http://localhost:11434", model: "m" }));
    const l = fresh();
    expect(get(l, "ai").off!()).toBe(false);
    expect(enabled(get(l, "ai"))).toBe(true);
    expect(get(l, "ai").soon).toBeUndefined();
    expect(enabled(get(l, "aiWholeSong"))).toBe(true);
  });
  it("ordinary commands keep their enabled state whatever the assistant does", () => {
    const before = ["undo", "redo", "paste", "copy"].map(id => [id, enabled(commands.find(c => c.id === id)!)]);
    fresh();
    expect(["undo", "redo", "paste", "copy"].map(id => [id, enabled(commands.find(c => c.id === id)!)])).toEqual(before);
    expect(commands.some(c => c.id.startsWith("ai"))).toBe(false);
  });
  it("removing the module leaves the app complete", () => {
    expect(commands.length).toBeGreaterThan(50);
    expect(commands.filter(c => c.id.startsWith("ai"))).toEqual([]);
  });
  it("assistant never initiates a request", async () => {
    const l = fresh();
    for (const c of l) { c.off?.(); void c.soon; }
    await Promise.resolve();
    expect(invoke).not.toHaveBeenCalled();
  });
});
