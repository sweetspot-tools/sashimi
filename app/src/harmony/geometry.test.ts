import { describe, expect, it } from "vitest";
import { emptySong } from "../model";
import { DEFAULT_PREFS } from "../workspace";
import { GUIDE_DEFAULT, GuideState, MIN_H, MIN_W, clampGeometry, migrateDockedGuide, nudge, normalizeGuide, tabOrder } from "./geometry";

const vp = { w: 1280, h: 800 };

describe("guide defaults", () => {
  it("default is closed with chord overlay off and insert mode", () => expect(GUIDE_DEFAULT).toMatchObject({ open: false, chord: false, mode: "insert" }));
  it("the default geometry is already inside a normal window", () => expect(clampGeometry(GUIDE_DEFAULT, vp)).toEqual(GUIDE_DEFAULT));
  it("panel state is personal: it is not part of the song", () => expect(JSON.stringify(emptySong())).not.toMatch(/guide/));
  it("it is part of the preferences, closed", () => expect(DEFAULT_PREFS.guide).toEqual(GUIDE_DEFAULT));
});

describe("clampGeometry", () => {
  it("clamps a panel dragged off screen", () => {
    const g = clampGeometry({ ...GUIDE_DEFAULT, x: -900, y: 5000, w: 600, h: 200 }, vp);
    expect(g.x).toBeGreaterThanOrEqual(-g.w + 48);
    expect(g.y).toBeLessThanOrEqual(800 - 32);
    expect(g.x).toBe(-552);
    expect(g.y).toBe(768);
  });
  it("keeps a grab handle inside on the right and the top too", () => {
    const g = clampGeometry({ ...GUIDE_DEFAULT, x: 9000, y: -50 }, vp);
    expect(g.x).toBe(1280 - 48);
    expect(g.y).toBe(0);
  });
  it("enforces a minimum size", () => expect(clampGeometry({ ...GUIDE_DEFAULT, w: 10, h: 10 }, vp)).toMatchObject({ w: MIN_W, h: MIN_H }));
  it("the minimum is 320 by 140", () => expect([MIN_W, MIN_H]).toEqual([320, 140]));
  it("never grows past the window", () => expect(clampGeometry({ ...GUIDE_DEFAULT, w: 9000, h: 9000 }, vp)).toMatchObject({ w: 1280, h: 800 }));
  it("a window smaller than the minimum still gets the minimum", () => expect(clampGeometry({ ...GUIDE_DEFAULT }, { w: 200, h: 100 })).toMatchObject({ w: MIN_W, h: MIN_H }));
  it("keeps the other fields as they were", () => {
    const g = clampGeometry({ ...GUIDE_DEFAULT, open: true, view: "keyboard", mode: "audition", chord: true, x: -9000 }, vp);
    expect(g).toMatchObject({ open: true, view: "keyboard", mode: "audition", chord: true });
  });
  it("rounds to whole pixels and survives non-finite numbers", () => {
    const g = clampGeometry({ ...GUIDE_DEFAULT, x: 10.6, y: NaN, w: Infinity, h: -Infinity }, vp);
    expect(Number.isInteger(g.x)).toBe(true);
    expect(g.y).toBe(GUIDE_DEFAULT.y);
    expect(g.w).toBe(GUIDE_DEFAULT.w);
    expect(g.h).toBe(GUIDE_DEFAULT.h);
  });
  it("does not change its input", () => {
    const g = { ...GUIDE_DEFAULT, x: -9999 };
    clampGeometry(g, vp);
    expect(g.x).toBe(-9999);
  });
});

describe("tabOrder", () => {
  it("is spatial: low string first, nut to last fret", () => expect(tabOrder(2, 2)).toEqual([[1, 0], [1, 1], [1, 2], [0, 0], [0, 1], [0, 2]]));
  it("covers every position once", () => {
    const o = tabOrder(6, 24);
    expect(o).toHaveLength(6 * 25);
    expect(new Set(o.map(p => p.join(","))).size).toBe(150);
  });
  it("no strings gives nothing", () => expect(tabOrder(0, 24)).toEqual([]));
});

describe("nudge", () => {
  it("moves by a step and clamps", () => {
    expect(nudge(GUIDE_DEFAULT, "move", "ArrowRight", false, vp).x).toBe(GUIDE_DEFAULT.x + 16);
    expect(nudge(GUIDE_DEFAULT, "move", "ArrowUp", false, vp).y).toBe(GUIDE_DEFAULT.y - 16);
    expect(nudge({ ...GUIDE_DEFAULT, y: 0 }, "move", "ArrowUp", false, vp).y).toBe(0);
  });
  it("a larger step with Shift", () => expect(nudge(GUIDE_DEFAULT, "move", "ArrowLeft", true, vp).x).toBe(GUIDE_DEFAULT.x - 64));
  it("resizes from the bottom right corner and respects the minimum", () => {
    expect(nudge(GUIDE_DEFAULT, "resize", "ArrowRight", false, vp).w).toBe(GUIDE_DEFAULT.w + 16);
    expect(nudge(GUIDE_DEFAULT, "resize", "ArrowDown", false, vp).h).toBe(GUIDE_DEFAULT.h + 16);
    expect(nudge({ ...GUIDE_DEFAULT, w: MIN_W }, "resize", "ArrowLeft", false, vp).w).toBe(MIN_W);
  });
  it("ignores other keys", () => expect(nudge(GUIDE_DEFAULT, "move", "a", false, vp)).toEqual(GUIDE_DEFAULT));
});

describe("normalizeGuide", () => {
  it("anything unreadable gives the default", () => {
    for (const bad of [null, undefined, 3, "x", [], { open: "yes", x: "a" }]) expect(normalizeGuide(bad)).toEqual(GUIDE_DEFAULT);
  });
  it("keeps what is valid and drops the rest", () => {
    const g = normalizeGuide({ open: true, x: 50, y: 60, w: 500, h: 300, view: "keyboard", mode: "audition", chord: true, evil: 1 });
    expect(g).toEqual({ open: true, x: 50, y: 60, w: 500, h: 300, view: "keyboard", mode: "audition", chord: true });
  });
  it("a bad view or mode falls back, and numbers out of range are clamped to a sane size", () => {
    const g = normalizeGuide({ view: "roll", mode: "x", w: 99999, h: 1 });
    expect(g.view).toBe(GUIDE_DEFAULT.view);
    expect(g.mode).toBe(GUIDE_DEFAULT.mode);
    expect(g.w).toBeLessThanOrEqual(4000);
    expect(g.h).toBeGreaterThanOrEqual(MIN_H);
  });
  it("positions far outside any screen are brought back to a bounded range", () => {
    const g = normalizeGuide({ x: 9e6, y: -9e6 });
    expect(g.x).toBe(8000);
    expect(g.y).toBe(-4000);
  });
  it("is stable", () => {
    const once = normalizeGuide({ open: true, x: -5000, w: 10 });
    expect(normalizeGuide(once)).toEqual(once);
  });
});

describe("migrateDockedGuide", () => {
  const p = (panel: string, guide: GuideState = GUIDE_DEFAULT) => ({ panel, guide }) as { panel: "none" | "instrument" | "keyboard" | "roll"; guide: GuideState };
  it("a docked fretboard becomes an open floating fretboard", () => {
    const x = p("instrument"); migrateDockedGuide(x);
    expect(x.panel).toBe("none");
    expect(x.guide).toMatchObject({ open: true, view: "fretboard" });
  });
  it("a docked keyboard becomes an open floating keyboard", () => {
    const x = p("keyboard"); migrateDockedGuide(x);
    expect(x.guide).toMatchObject({ open: true, view: "keyboard" });
  });
  it("the piano roll and a closed panel are left alone", () => {
    for (const k of ["roll", "none"]) { const x = p(k); migrateDockedGuide(x); expect(x.panel).toBe(k); expect(x.guide.open).toBe(false); }
  });
});
