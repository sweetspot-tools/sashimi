import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { setItem: () => {}, getItem: () => null });
const h = vi.hoisted(() => ({
  answer: {} as Record<string, string>, tauri: false,
  forms: [] as { title: string; fields: { id: string; value: string }[] }[],
  calls: [] as { kind: string; song: unknown; opts: Record<string, unknown>; deps: { io: unknown } }[],
}));
vi.mock("./dialogs", async orig => ({ ...(await orig<typeof import("./dialogs")>()), form: (title: string, fields: { id: string; value: string }[], cb: (v: Record<string, string>) => void) => { h.forms.push({ title, fields }); cb(h.answer); } }));
vi.mock("./midiexport", () => ({ nativeMidiIo: { native: true }, runExport: (kind: string, song: unknown, opts: Record<string, unknown>, deps: { io: unknown }) => { h.calls.push({ kind, song, opts, deps }); return Promise.resolve("done"); } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => h.tauri }));
const song = vi.hoisted(() => ({ title: "t", artist: "", bars: Array.from({ length: 8 }, () => ({ ts: [4, 4], key: 0 })), tracks: [] }));
vi.mock("./experiments/exportSource", () => ({ exportSource: () => song }));

import { applyKeys, cmd, commands } from "./commands";
import { ex, setHumanize, st } from "./state";

beforeEach(() => { applyKeys(); h.calls.length = 0; h.forms.length = 0; h.answer = { from: "1", to: "8", pct: "0" }; h.tauri = false; setHumanize(0); ex.exp = { groups: [] }; });

describe("midi export commands", () => {
  it("midi is a real command, no longer a stub", () => {
    expect(cmd("midi").soon).toBeUndefined();
    expect(cmd("midi").run).toBeTypeOf("function");
    expect(cmd("tempoMap").run).toBeTypeOf("function");
    expect(commands.filter(c => c.id === "midi")).toHaveLength(1);
  });
  it("the form starts from the whole song and no humanization", () => {
    cmd("midi").run!();
    expect(h.forms[0].fields.map(f => [f.id, f.value])).toEqual([["from", "1"], ["to", "8"], ["pct", "0"]]);
  });
  it("the whole song with no humanization sends no range and no percentage", () => {
    cmd("midi").run!();
    expect(h.calls[0]).toMatchObject({ kind: "midi", song, opts: { excludedExperiments: 0 } });
    expect(h.calls[0].opts).not.toHaveProperty("range");
    expect(h.calls[0].opts).not.toHaveProperty("humanizePct");
  });
  it("a range is sent as written bars from zero", () => {
    h.answer = { from: "3", to: "5", pct: "0" }; cmd("midi").run!();
    expect(h.calls[0].opts.range).toEqual({ fromBar: 2, toBar: 4 });
  });
  it("a range that touches only one end of the song is still a range", () => {
    h.answer = { from: "2", to: "8", pct: "0" }; cmd("midi").run!();
    expect(h.calls[0].opts.range).toEqual({ fromBar: 1, toBar: 7 });
    h.answer = { from: "1", to: "7", pct: "0" }; cmd("midi").run!();
    expect(h.calls[1].opts.range).toEqual({ fromBar: 0, toBar: 6 });
  });
  it("a reversed or out of range answer is put right", () => {
    h.answer = { from: "5", to: "3", pct: "0" }; cmd("midi").run!();
    expect(h.calls[0].opts.range).toEqual({ fromBar: 2, toBar: 4 });
    h.answer = { from: "-4", to: "99", pct: "0" }; cmd("midi").run!();
    expect(h.calls[1].opts).not.toHaveProperty("range");
    h.answer = { from: "x", to: "x", pct: "0" }; cmd("midi").run!();
    expect(h.calls[2].opts.range).toEqual({ fromBar: 0, toBar: 0 });
  });
  it("humanization goes in only when asked and stays within one hundred", () => {
    h.answer = { from: "1", to: "8", pct: "35" }; cmd("midi").run!();
    expect(h.calls[0].opts.humanizePct).toBe(35);
    h.answer = { from: "1", to: "8", pct: "900" }; cmd("midi").run!();
    expect(h.calls[1].opts.humanizePct).toBe(100);
    h.answer = { from: "1", to: "8", pct: "-5" }; cmd("midi").run!();
    expect(h.calls[2].opts).not.toHaveProperty("humanizePct");
    h.answer = { from: "1", to: "8", pct: "x" }; cmd("midi").run!();
    expect(h.calls[3].opts).not.toHaveProperty("humanizePct");
  });
  it("the player's own humanization setting is not used", () => {
    setHumanize(60);
    cmd("midi").run!();
    expect(h.forms[0].fields.find(f => f.id === "pct")!.value).toBe("0");
    expect(h.calls[0].opts).not.toHaveProperty("humanizePct");
  });
  it("counts the experiments that are not on Original", () => {
    ex.exp = { groups: [{ active: "a" }, { active: "original" }, { active: "b" }] } as never;
    cmd("midi").run!();
    expect(h.calls[0].opts.excludedExperiments).toBe(2);
  });
  it("tempoMap takes the Original and says how many active experiments were left out", () => {
    cmd("tempoMap").run!();
    expect(h.calls[0]).toMatchObject({ kind: "tempoMap", song, opts: { excludedExperiments: 0 } });
    ex.exp = { groups: [{ active: "a" }, { active: "original" }] } as never;
    cmd("tempoMap").run!();
    expect(h.calls[1].opts.excludedExperiments).toBe(1);
  });
  it("outside the app there is no io, inside it the native one", () => {
    cmd("midi").run!(); expect(h.calls[0].deps.io).toBeNull();
    h.tauri = true; cmd("midi").run!(); expect(h.calls[1].deps.io).toEqual({ native: true });
  });
  it("the status line gets the text the export gives", () => {
    cmd("midi").run!();
    const deps = h.calls[0].deps as unknown as { say: (t: string) => void; unavailable: (t: string) => void };
    deps.say("fatto"); expect(st.hint).toBe("fatto");
    deps.unavailable("no"); expect(st.hint).toBe("no");
  });
});
