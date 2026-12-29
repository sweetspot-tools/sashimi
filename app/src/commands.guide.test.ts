import { beforeEach, describe, expect, it, vi } from "vitest";

const saved: string[] = [];
vi.stubGlobal("localStorage", { setItem: (_k: string, v: string) => { saved.push(v); }, getItem: () => null });
vi.mock("./dialogs", async orig => ({ ...(await orig<typeof import("./dialogs")>()) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));

import { applyKeys, commands, cmd } from "./commands";
import { bt, songOf } from "./fixtures";
import { guideHooks } from "./guideapi";
import { GUIDE_DEFAULT } from "./harmony/geometry";
import { prefs, refresh, st } from "./state";

beforeEach(() => {
  prefs.keys = {}; applyKeys();
  prefs.guide = { ...GUIDE_DEFAULT }; prefs.panel = "none";
  st.song = songOf([[[[bt(4, "1/0")]]]]); st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 }; st.undo = []; st.redo = [];
  saved.length = 0;
});

describe("guide commands", () => {
  it("every command the plan names exists with a label and palette words, and a key where it has one", () => {
    for (const id of ["guideToggle", "guideMove", "guideResize", "guideView", "guideChord", "guideInsert", "guideAudition", "guideRelease", "guideWhole", "guideNext", "guidePrev"]) {
      const c = cmd(id);
      expect(c, id).toBeDefined();
      expect(c.label.length, id).toBeGreaterThan(3);
    }
    expect(cmd("guideToggle").key).toBeTruthy();
    expect(cmd("guideToggle").words).toBeTruthy();
  });
  it("no two commands share a key", () => {
    const keys = commands.filter(c => c.key).map(c => c.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it("toggle opens and closes, saves the preference, and leaves the song and the history alone", () => {
    refresh(true); // la prima ridisegnata dà gli identificativi alle battute: il confronto parte da lì
    const before = JSON.stringify(st.song);
    cmd("guideToggle").run!();
    expect(prefs.guide.open).toBe(true);
    expect(saved.at(-1)).toContain('"open":true');
    cmd("guideToggle").run!();
    expect(prefs.guide.open).toBe(false);
    expect(JSON.stringify(st.song)).toBe(before);
    expect(st.undo).toHaveLength(0);
  });
  it("toggle reports its state", () => {
    expect(cmd("guideToggle").on!()).toBe(false);
    cmd("guideToggle").run!();
    expect(cmd("guideToggle").on!()).toBe(true);
  });
  it("view alternates between fretboard and keyboard and opens the panel", () => {
    cmd("guideView").run!();
    expect(prefs.guide).toMatchObject({ open: true, view: "keyboard" });
    cmd("guideView").run!();
    expect(prefs.guide.view).toBe("fretboard");
  });
  it("chord overlay toggles, off by default", () => {
    expect(prefs.guide.chord).toBe(false);
    cmd("guideChord").run!();
    expect(prefs.guide.chord).toBe(true);
    expect(prefs.guide.open).toBe(true);
    cmd("guideChord").run!();
    expect(prefs.guide.chord).toBe(false);
  });
  it("insert and audition select the mode", () => {
    cmd("guideAudition").run!();
    expect(prefs.guide).toMatchObject({ open: true, mode: "audition" });
    expect(cmd("guideAudition").on!()).toBe(true);
    expect(cmd("guideInsert").on!()).toBe(false);
    cmd("guideInsert").run!();
    expect(prefs.guide.mode).toBe("insert");
    expect(cmd("guideInsert").on!()).toBe(true);
  });
  it("release, move, resize and the proposal steps go through the registered hooks", () => {
    const calls: string[] = [];
    guideHooks.release = () => calls.push("release");
    guideHooks.focus = w => calls.push(`focus:${w}`);
    guideHooks.step = d => calls.push(`step:${d}`);
    guideHooks.whole = () => calls.push("whole");
    cmd("guideRelease").run!(); cmd("guideMove").run!(); cmd("guideResize").run!(); cmd("guideWhole").run!(); cmd("guideNext").run!(); cmd("guidePrev").run!();
    expect(calls).toEqual(["release", "focus:move", "focus:resize", "whole", "step:1", "step:-1"]);
  });
  it("the docked instrument and keyboard commands now open the floating guide with that view and close it when repeated", () => {
    cmd("panel-instrument").run!();
    expect(prefs.guide).toMatchObject({ open: true, view: "fretboard" });
    expect(prefs.panel).toBe("none");
    expect(cmd("panel-instrument").on!()).toBe(true);
    cmd("panel-keyboard").run!();
    expect(prefs.guide).toMatchObject({ open: true, view: "keyboard" });
    expect(cmd("panel-instrument").on!()).toBe(false);
    cmd("panel-keyboard").run!();
    expect(prefs.guide.open).toBe(false);
  });
  it("the piano roll stays docked", () => {
    cmd("panel-roll").run!();
    expect(prefs.panel).toBe("roll");
    expect(prefs.guide.open).toBe(false);
  });
});
