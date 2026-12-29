import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectorConfig } from "./connector";
import { Preset } from "./modes";
import { configured, emptyConfig, loadConfig, parseConfig, removeConnector, removePreset, saveConfig, setFolderSuggestions, upsertConnector, upsertPreset } from "./config";

let mem: Record<string, string>;
beforeEach(() => {
  mem = {};
  vi.stubGlobal("localStorage", { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; }, removeItem: (k: string) => { delete mem[k]; } });
});
const local: ConnectorConfig = { id: "main", kind: "local", label: "Modello locale", baseUrl: "http://localhost:11434", model: "m" };
const cloud: ConnectorConfig = { id: "cloud", kind: "anthropic", label: "Anthropic", model: "claude-test" };
const preset: Preset = { name: "Basso essenziale", mode: "arrange", instructions: "Poche note" };

describe("assistant configuration", () => {
  it("nothing configured means no connector", () => {
    expect(loadConfig()).toEqual(emptyConfig());
    expect(configured()).toBe(false);
  });
  it("saves and loads connectors and presets", () => {
    saveConfig(upsertPreset(upsertConnector(upsertConnector(emptyConfig(), local), cloud), preset));
    const c = loadConfig();
    expect(c.connectors).toEqual([local, cloud]);
    expect(c.presets).toEqual([preset]);
    expect(configured()).toBe(true);
  });
  it("saved configuration holds no key", () => {
    saveConfig(upsertConnector(emptyConfig(), { ...cloud, key: "sk-secret-123456" } as ConnectorConfig));
    expect(mem["sashimi.assist.config"]).not.toContain("sk-secret");
    expect(mem["sashimi.assist.config"]).not.toMatch(/"key"/);
  });
  it("a connector with the same id is replaced, and one can be removed", () => {
    let c = upsertConnector(upsertConnector(emptyConfig(), local), { ...local, model: "altro" });
    expect(c.connectors).toEqual([{ ...local, model: "altro" }]);
    c = removeConnector(c, "main");
    expect(c.connectors).toEqual([]);
    expect(removeConnector(c, "nope")).toEqual(c);
  });
  it("a preset with the same name is replaced, an invalid one is refused", () => {
    let c = upsertPreset(upsertPreset(emptyConfig(), preset), { ...preset, instructions: "Altre" });
    expect(c.presets).toEqual([{ ...preset, instructions: "Altre" }]);
    expect(() => upsertPreset(c, { ...preset, name: " " })).toThrow(/nome/);
    expect(removePreset(c, preset.name).presets).toEqual([]);
  });
  it("an invalid connector is refused when it is added", () => {
    expect(() => upsertConnector(emptyConfig(), { ...local, id: "../x" })).toThrow(/nome/i);
    expect(() => upsertConnector(emptyConfig(), { ...local, baseUrl: "boh" })).toThrow(/indirizzo/i);
    expect(() => upsertConnector(emptyConfig(), { ...local, baseUrl: undefined })).toThrow(/indirizzo/i);
    expect(() => upsertConnector(emptyConfig(), { ...local, model: " " })).toThrow(/modello/i);
    expect(() => upsertConnector(emptyConfig(), { ...local, label: " " })).toThrow(/nome da mostrare/);
    expect(() => upsertConnector(emptyConfig(), { ...cloud, kind: "gopher" as never })).toThrow(/tipo/i);
  });
  it("damaged stored configuration is dropped entry by entry, never trusted", () => {
    const c = parseConfig(JSON.stringify({ version: 1, connectors: [local, { id: "bad id", kind: "local", label: "x", model: "m", baseUrl: "http://h" }, 3, null, { ...cloud, extra: "x" }], presets: [preset, { name: "", mode: "arrange", instructions: "x" }, "x"] }));
    expect(c.connectors.map(x => x.id)).toEqual(["main", "cloud"]);
    expect(c.connectors[1]).toEqual(cloud);
    expect(c.presets).toEqual([preset]);
    expect(parseConfig("{non json")).toEqual(emptyConfig());
    expect(parseConfig(JSON.stringify({ version: 2, connectors: [local], presets: [] }))).toEqual(emptyConfig());
    expect(parseConfig(null)).toEqual(emptyConfig());
  });
  it("folder suggestions are off until switched on, and the choice is kept", () => {
    expect(emptyConfig().folderSuggestions).toBe(false);
    expect(loadConfig().folderSuggestions).toBe(false);
    saveConfig(setFolderSuggestions(emptyConfig(), true));
    expect(loadConfig().folderSuggestions).toBe(true);
    saveConfig(setFolderSuggestions(loadConfig(), false));
    expect(loadConfig().folderSuggestions).toBe(false);
    expect(parseConfig(JSON.stringify({ version: 1, connectors: [], presets: [], folderSuggestions: "yes" })).folderSuggestions).toBe(false);
  });
});

describe("a key belongs to where it was given", () => {
  const a: ConnectorConfig = { id: "main", kind: "anthropic", label: "A", model: "m" };
  const local: ConnectorConfig = { id: "main", kind: "local", label: "L", baseUrl: "https://proxy.example/v1", model: "m" };
  it("the same destination keeps its key, another one does not", async () => {
    const { keepsKey } = await import("./config");
    expect(keepsKey(a, { ...a, label: "Altro nome", model: "n" })).toBe(true);
    expect(keepsKey(a, local)).toBe(false);
    expect(keepsKey(local, { ...local, baseUrl: "https://proxy.example/v2" })).toBe(true);
    expect(keepsKey(local, { ...local, baseUrl: "https://other.example/v1" })).toBe(false);
    expect(keepsKey(local, { ...local, baseUrl: "http://proxy.example/v1" })).toBe(false);
    expect(keepsKey(local, { ...local, baseUrl: "https://proxy.example:8443/v1" })).toBe(false);
    expect(keepsKey(undefined, a)).toBe(true);
  });
});
