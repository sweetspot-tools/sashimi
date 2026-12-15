import { describe, expect, it } from "vitest";
import commandsText from "../commands.ts?raw";
import { bt, songOf } from "../fixtures";
import { Beat, Song } from "../model";
import { ensureIds } from "./ids";
import { createAlternative, createGroup, setActive } from "./lifecycle";
import { ACTIONS, focusAfter, groupsAt, indicator, selectorItems, step } from "./selector";
import type { Experiments, Scope } from "./types";

const cell = (): Beat[][] => [[bt(4, "1/0"), bt(4), bt(4), bt(4)]];
const make = (): Song => { const s = songOf([Array.from({ length: 12 }, cell), Array.from({ length: 12 }, cell)]); ensureIds(s); return s; };
const rng = (s: Song, a: number, b: number, tracks: Scope["tracks"] = "all"): Scope => ({ kind: "measures", fromBar: s.bars[a].id!, toBar: s.bars[b].id!, tracks });
const cur = (bar: number, track = 0) => ({ track, bar, voice: 0, beat: 0, s: 0 });
/** un gruppo sulle battute a..b con n alternative (A, B...) */
function group(exp: Experiments, s: Song, a: number, b: number, n: number, name = "G", tracks: Scope["tracks"] = "all") {
  let e = createGroup(exp, s, rng(s, a, b, tracks), name);
  const gid = e.groups[e.groups.length - 1].id, alts: string[] = [];
  for (let i = 0; i < n; i++) { const r = createAlternative(e, s, gid, "original"); e = r.exp; alts.push(r.id); }
  return { exp: e, gid, alts };
}

describe("indicator", () => {
  it("is hidden when the cursor is outside every scope", () => {
    const s = make(), g = group({ groups: [] }, s, 4, 6, 1);
    expect(indicator(s, g.exp, cur(8)).visible).toBe(false);
    expect(indicator(s, { groups: [] }, cur(5)).visible).toBe(false);
  });
  it("one group shows its active label, Original shows O", () => {
    const s = make(), g = group({ groups: [] }, s, 4, 6, 2); // la seconda creata è attiva: B
    expect(indicator(s, g.exp, cur(5))).toEqual({ visible: true, text: "B" });
    expect(indicator(s, setActive(g.exp, g.gid, "original"), cur(5))).toEqual({ visible: true, text: "O" });
  });
  it("two coincident groups show the count", () => {
    const s = make(), a = group({ groups: [] }, s, 4, 6, 1), b = group(a.exp, s, 5, 8, 1, "H");
    expect(indicator(s, b.exp, cur(5))).toEqual({ visible: true, text: "2" });
    expect(indicator(s, b.exp, cur(4)).text).toBe("A");
  });
  it("a track outside the scope does not show it", () => {
    const s = make(), g = group({ groups: [] }, s, 4, 6, 1, "G", [s.tracks[0].id]);
    expect(indicator(s, g.exp, cur(5, 0)).visible).toBe(true);
    expect(indicator(s, g.exp, cur(5, 1)).visible).toBe(false);
  });
});

describe("groupsAt", () => {
  it("lists the groups around the cursor, the narrowest first", () => {
    const s = make(), a = group({ groups: [] }, s, 2, 9, 1, "Largo"), b = group(a.exp, s, 4, 5, 1, "Stretto");
    expect(groupsAt(s, b.exp, cur(4)).map(g => g.name)).toEqual(["Stretto", "Largo"]);
    expect(groupsAt(s, b.exp, cur(8)).map(g => g.name)).toEqual(["Largo"]);
  });
});

describe("step", () => {
  it("wraps A -> B -> Original -> A and back", () => {
    const s = make(), g = group({ groups: [] }, s, 4, 6, 2), [A, B] = g.alts;
    const at = (id: string) => setActive(g.exp, g.gid, id);
    expect(step(at(A), g.gid, 1)).toBe(B);
    expect(step(at(B), g.gid, 1)).toBe("original");
    expect(step(at("original"), g.gid, 1)).toBe(A);
    expect(step(at(A), g.gid, -1)).toBe("original");
    expect(step(at("original"), g.gid, -1)).toBe(B);
    expect(step(at(B), g.gid, -1)).toBe(A);
  });
  it("with no alternative stays on Original", () => {
    const s = make(), g = group({ groups: [] }, s, 4, 6, 0);
    expect(step(g.exp, g.gid, 1)).toBe("original");
  });
});

describe("selectorItems", () => {
  it("lists Original, every alternative, then the actions, marking active and queued differently", () => {
    const s = make(), g = group({ groups: [] }, s, 4, 6, 2), [A, B] = g.alts;
    const items = selectorItems(setActive(g.exp, g.gid, B), g.gid, A);
    expect(items.slice(0, 3).map(i => [i.kind, i.id, i.label[0]])).toEqual([["original", "original", "O"], ["alternative", A, "A"], ["alternative", B, "B"]]);
    expect(items.filter(i => i.active).map(i => i.id)).toEqual([B]);
    expect(items.filter(i => i.queued).map(i => i.id)).toEqual([A]);
    expect(items.slice(3).every(i => i.kind === "action" && !i.active && !i.queued)).toBe(true);
  });
  it("shows a custom name next to the label", () => {
    const s = make(), g = group({ groups: [] }, s, 4, 6, 1);
    const named = { groups: g.exp.groups.map(x => ({ ...x, alternatives: x.alternatives.map(a => ({ ...a, name: "Ponte alto" })) })) };
    expect(selectorItems(named, g.gid, null)[1].label).toBe("A Ponte alto");
  });
  it("every action has a command", () => {
    const s = make(), g = group({ groups: [] }, s, 4, 6, 1), ids = [...commandsText.matchAll(/id: "(exp-[a-z]+)"/g)].map(m => m[1]);
    for (const i of selectorItems(g.exp, g.gid, null).filter(x => x.kind === "action")) expect(ids).toContain(i.id);
    for (const a of ACTIONS) expect(ids).toContain(a.id);
    for (const id of ["exp-new", "exp-next", "exp-prev", "exp-open", "exp-select", "exp-consolidate", "exp-originals", "exp-extend", "exp-apply"]) expect(ids).toContain(id);
  });
});

describe("focusAfter", () => {
  const s = make(), g = group({ groups: [] }, s, 4, 6, 2), items = selectorItems(g.exp, g.gid, null);
  it("Escape closes", () => expect(focusAfter("Escape", items, 1)).toEqual({ at: 1, close: true }));
  it("Enter closes on the item", () => expect(focusAfter("Enter", items, 2)).toEqual({ at: 2, close: true }));
  it("Tab out of the list closes", () => { expect(focusAfter("Tab", items, 0).close).toBe(true); expect(focusAfter("Shift+Tab", items, 0).close).toBe(true); });
  it("arrows move with wrap and stay open", () => {
    expect(focusAfter("ArrowDown", items, 0)).toEqual({ at: 1, close: false });
    expect(focusAfter("ArrowUp", items, 0)).toEqual({ at: items.length - 1, close: false });
    expect(focusAfter("ArrowDown", items, items.length - 1)).toEqual({ at: 0, close: false });
  });
  it("Home and End jump; other keys change nothing", () => {
    expect(focusAfter("End", items, 0)).toEqual({ at: items.length - 1, close: false });
    expect(focusAfter("Home", items, 3)).toEqual({ at: 0, close: false });
    expect(focusAfter("x", items, 2)).toEqual({ at: 2, close: false });
  });
});
