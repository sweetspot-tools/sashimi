import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { setItem: () => {}, getItem: () => null });
const h = vi.hoisted(() => ({
  answer: {} as Record<string, string>,
  forms: [] as { title: string; fields: { id: string; value: string; options?: [string, string][] }[] }[],
}));
vi.mock("./dialogs", async orig => ({ ...(await orig<typeof import("./dialogs")>()), form: (title: string, fields: { id: string; value: string; options?: [string, string][] }[], cb: (v: Record<string, string>) => void) => { h.forms.push({ title, fields }); cb(h.answer); } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));

import { applyKeys, cmd, commands } from "./commands";
import { bt, songOf } from "./fixtures";
import { prefs, st } from "./state";

const fresh = () => songOf([Array.from({ length: 8 }, () => [[bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0")]])]);
beforeEach(() => {
  prefs.keys = {}; applyKeys();
  st.song = fresh(); st.cur = { track: 0, bar: 1, voice: 0, beat: 0, s: 5 }; st.anchor = null; st.structural = null; st.hint = ""; st.mode = "written";
  h.forms.length = 0; h.answer = {};
});

describe("bar field commands", () => {
  it("exist once each and are real commands", () => {
    for (const id of ["tempo", "tempoRamp", "pickup", "marker"]) { expect(commands.filter(c => c.id === id)).toHaveLength(1); expect(cmd(id).run).toBeTypeOf("function"); expect(cmd(id).soon).toBeUndefined(); }
  });
});

describe("tempo command with a unit", () => {
  it("offers the unit in force and the number as written", () => {
    st.song.bars[0].tempo = 90; st.song.bars[0].tempoUnit = { d: 8 };
    cmd("tempo").run!();
    expect(h.forms[0].fields.map(f => [f.id, f.value])).toEqual([["t", "90"], ["u", "8"]]);
  });
  it("a plain song offers quarters at 120", () => {
    cmd("tempo").run!();
    expect(h.forms[0].fields.map(f => [f.id, f.value])).toEqual([["t", "120"], ["u", "4"]]);
  });
  it("writes the tempo and a unit that is not the quarter", () => {
    h.answer = { t: "80", u: "4." }; cmd("tempo").run!();
    expect(st.song.bars[1]).toMatchObject({ tempo: 80, tempoUnit: { d: 4, dots: 1 } });
  });
  it("keeps the bar clean with the quarter", () => {
    st.song.bars[1].tempo = 70; st.song.bars[1].tempoUnit = { d: 8 };
    h.answer = { t: "80", u: "4" }; cmd("tempo").run!();
    expect(st.song.bars[1].tempo).toBe(80);
    expect(st.song.bars[1]).not.toHaveProperty("tempoUnit");
  });
  it("is a single undo step", () => {
    h.answer = { t: "80", u: "8" }; cmd("tempo").run!();
    cmd("undo").run!();
    expect(st.song.bars[1].tempo).toBeUndefined();
    expect(st.song.bars[1]).not.toHaveProperty("tempoUnit");
  });
});

describe("tempoRamp command", () => {
  it("starts from the tempo in force and offers this bar as the last", () => {
    st.song.bars[0].tempo = 100; h.answer = { to: "3", bpm: "100" };
    cmd("tempoRamp").run!();
    expect(h.forms[0].fields.map(f => [f.id, f.value])).toEqual([["to", "2"], ["bpm", "100"]]);
  });
  it("writes the ramp from the cursor bar to the chosen one, the bars being counted from one", () => {
    st.song.bars[0].tempo = 100; h.answer = { to: "4", bpm: "130" }; cmd("tempoRamp").run!();
    expect(st.song.bars.map(b => b.tempoRamp)).toEqual([undefined, 110, 120, 130, undefined, undefined, undefined, undefined]);
  });
  it("a last bar before the cursor is refused and says why", () => {
    h.answer = { to: "1", bpm: "130" }; cmd("tempoRamp").run!();
    expect(st.song.bars.some(b => b.tempoRamp !== undefined)).toBe(false);
    expect(st.hint).toMatch(/not in the score/);
  });
  it("a tempo out of range is refused and says why", () => {
    h.answer = { to: "2", bpm: "9" }; cmd("tempoRamp").run!();
    expect(st.song.bars[1].tempoRamp).toBeUndefined();
    expect(st.hint).toMatch(/between 20 and 400/);
  });
  it("an empty tempo is refused too", () => {
    h.answer = { to: "2", bpm: "  " }; cmd("tempoRamp").run!();
    expect(st.song.bars[1].tempoRamp).toBeUndefined();
    expect(st.hint).toMatch(/between 20 and 400/);
  });
  it("an empty last bar means only this bar", () => {
    st.song.bars[0].tempo = 100; h.answer = { to: "", bpm: "140" }; cmd("tempoRamp").run!();
    expect(st.song.bars.map(b => b.tempoRamp)).toEqual([undefined, 140, undefined, undefined, undefined, undefined, undefined, undefined]);
  });
  it("is on while the bar has a ramp, and the form then offers its target", () => {
    expect(cmd("tempoRamp").on!()).toBe(false);
    st.song.bars[1].tempoRamp = 150; h.answer = { to: "2", bpm: "150" };
    expect(cmd("tempoRamp").on!()).toBe(true);
    cmd("tempoRamp").run!();
    expect(h.forms[0].fields[1].value).toBe("150");
  });
  it("one undo takes the whole ramp away", () => {
    st.song.bars[0].tempo = 100; h.answer = { to: "4", bpm: "130" }; cmd("tempoRamp").run!();
    cmd("undo").run!();
    expect(st.song.bars.some(b => b.tempoRamp !== undefined)).toBe(false);
  });
  it("a ramp that is refused leaves no step in the history", () => {
    h.answer = { to: "2", bpm: "9" }; cmd("tempoRamp").run!();
    cmd("undo").run!();
    expect(st.song.bars[1].tempoRamp).toBeUndefined();
  });
});

describe("pickup command", () => {
  it("toggles on the first bar", () => {
    st.cur.bar = 0;
    expect(cmd("pickup").on!()).toBe(false);
    cmd("pickup").run!();
    expect(st.song.bars[0].pickup).toBe(true);
    expect(cmd("pickup").on!()).toBe(true);
    cmd("pickup").run!();
    expect(st.song.bars[0]).not.toHaveProperty("pickup");
  });
  it("refuses a bar in the middle and says why", () => {
    cmd("pickup").run!();
    expect(st.song.bars[1].pickup).toBeUndefined();
    expect(st.hint).toMatch(/first bar of the piece or of a section/);
  });
  it("refuses a section start inside a repeat and says why", () => {
    st.song.bars[0].repeatStart = true; st.song.bars[3].repeatEnd = 2; st.song.bars[1].section = "B";
    cmd("pickup").run!();
    expect(st.song.bars[1].pickup).toBeUndefined();
    expect(st.hint).toMatch(/middle of a repeat/);
  });
  it("is a single undo step", () => {
    st.cur.bar = 0; cmd("pickup").run!(); cmd("undo").run!();
    expect(st.song.bars[0]).not.toHaveProperty("pickup");
  });
});

describe("marker command", () => {
  it("offers the current name and range", () => {
    st.song.bars[1].marker = "Solo"; st.song.bars[1].markerEnd = 3; h.answer = { name: "Solo", end: "4" };
    cmd("marker").run!();
    expect(h.forms[0].fields.map(f => [f.id, f.value])).toEqual([["name", "Solo"], ["end", "4"]]);
  });
  it("names the bar", () => {
    h.answer = { name: "Chorus", end: "2" }; cmd("marker").run!();
    expect(st.song.bars[1].marker).toBe("Chorus");
    expect(st.song.bars[1]).not.toHaveProperty("markerEnd");
  });
  it("names a range, bars counted from one", () => {
    h.answer = { name: "Solo", end: "5" }; cmd("marker").run!();
    expect(st.song.bars[1]).toMatchObject({ marker: "Solo", markerEnd: 4 });
  });
  it("an empty name removes it", () => {
    st.song.bars[1].marker = "x"; st.song.bars[1].markerEnd = 3;
    h.answer = { name: "", end: "4" }; cmd("marker").run!();
    expect(st.song.bars[1]).not.toHaveProperty("marker");
    expect(st.song.bars[1]).not.toHaveProperty("markerEnd");
  });
  it("an end before the bar is refused and says why", () => {
    h.answer = { name: "x", end: "1" }; cmd("marker").run!();
    expect(st.song.bars[1].marker).toBeUndefined();
    expect(st.hint).toMatch(/end on or after its first bar/);
  });
  it("is on when the bar has a marker", () => {
    expect(cmd("marker").on!()).toBe(false);
    st.song.bars[1].marker = "x";
    expect(cmd("marker").on!()).toBe(true);
  });
});
