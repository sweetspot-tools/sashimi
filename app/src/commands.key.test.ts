import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { setItem: () => {}, getItem: () => null });
const h = vi.hoisted(() => ({
  answer: {} as Record<string, string>,
  forms: [] as { title: string; fields: { id: string; value: string; options?: [string, string][] }[] }[],
}));
vi.mock("./dialogs", async orig => ({ ...(await orig<typeof import("./dialogs")>()), form: (title: string, fields: { id: string; value: string; options?: [string, string][] }[], cb: (v: Record<string, string>) => void) => { h.forms.push({ title, fields }); cb(h.answer); } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));

import { applyKeys, cmd } from "./commands";
import { bt, songOf } from "./fixtures";
import { prefs, st, undo } from "./state";

const fresh = () => songOf([Array.from({ length: 8 }, () => [[bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0")]])]);
beforeEach(() => {
  prefs.keys = {}; applyKeys();
  st.song = fresh(); st.cur = { track: 0, bar: 2, voice: 0, beat: 0, s: 5 }; st.anchor = null; st.structural = null; st.hint = ""; st.mode = "written"; st.undo = []; st.redo = [];
  h.forms.length = 0; h.answer = {};
});

describe("key command", () => {
  it("offers the key and, separately, the assistant scale", () => {
    cmd("key").run!();
    expect(h.forms[0].fields.map(f => f.id)).toEqual(["k", "s"]);
    expect(h.forms[0].fields[1].options!.map(o => o[0])).toEqual(["", "major", "minor-natural"]);
  });
  it("by default the scale is set together with the key, as the spec says of normal key selection", () => {
    cmd("key").run!();
    expect(h.forms[0].fields[1].value).toBe("major");
  });
  it("the minor choice declares natural minor on the relative tonic", () => {
    h.answer = { k: "2", s: "minor-natural" }; cmd("key").run!();
    expect(st.song.bars[2].key).toBe(2);
    expect(st.song.bars[2].scale).toEqual({ tonic: 11, id: "minor-natural" });
    h.answer = { k: "-3", s: "minor-natural" }; cmd("key").run!();
    expect(st.song.bars[2].scale).toEqual({ tonic: 0, id: "minor-natural" });
  });
  it("without the scale choice it writes only the key, as before", () => {
    h.answer = { k: "2", s: "" }; cmd("key").run!();
    expect(st.song.bars.map(b => b.key)).toEqual([0, 0, 2, 2, 2, 2, 2, 2]);
    expect(st.song.bars.every(b => !b.scale)).toBe(true);
  });
  it("a missing scale answer is the same as none", () => {
    h.answer = { k: "2" }; cmd("key").run!();
    expect(st.song.bars.every(b => !b.scale)).toBe(true);
  });
  it("with the scale choice it also declares the matching major scale at the cursor bar, in one step", () => {
    h.answer = { k: "2", s: "major" }; cmd("key").run!();
    expect(st.song.bars[2].key).toBe(2);
    expect(st.song.bars[2].scale).toEqual({ tonic: 2, id: "major" });
    expect(st.song.bars[3].scale).toBeUndefined();
    expect(st.undo).toHaveLength(1);
    undo();
    expect(st.song.bars[2].scale).toBeUndefined();
    expect(st.song.bars[2].key).toBe(0);
  });
  it("a flat key names its major tonic", () => {
    h.answer = { k: "-3", s: "major" }; cmd("key").run!();
    expect(st.song.bars[2].scale).toEqual({ tonic: 3, id: "major" });
  });
});
