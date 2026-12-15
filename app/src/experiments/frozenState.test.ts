import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song } from "../model";
import { parseExperiments } from "./parse";
import { ensureIds } from "./ids";
import { createAlternative, createGroup, setActive } from "./lifecycle";
import { freezeBars, freezeSections, isFrozen } from "./freeze";
import { route } from "./route";
import type { Experiments, Scope } from "./types";
import { workingView } from "./view";

// Un solo stato di blocco: Alternative.frozen. La vista di lavoro lo mostra come Bar.frozen e il comando Blocca lo scrive li.
const cell = (f = 0): Beat[][] => [[bt(4, `1/${f}`), bt(4), bt(4), bt(4)]];
const make = (): Song => { const s = songOf(Array.from({ length: 2 }, () => Array.from({ length: 10 }, () => cell()))); ensureIds(s); s.bars[2].section = "Strofa"; return s; };
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const scope = (s: Song, a: number, b: number): Scope => ({ kind: "measures", fromBar: s.bars[a].id!, toBar: s.bars[b].id!, tracks: "all" });
function active(s: Song) {
  const g0 = createGroup({ groups: [] }, s, scope(s, 2, 6)), gid = g0.groups[0].id, r = createAlternative(g0, s, gid, "original");
  r.exp.groups[0].alternatives[0].changes = [{ op: "cell", bar: s.bars[4].id!, track: s.tracks[0].id, cell: cell(9) }];
  return { exp: setActive(r.exp, gid, r.id), gid, alt: r.id };
}
const routed = (s: Song, exp: Experiments, edit: (after: Song) => void) => {
  const before = workingView(s, exp), after = clone(before); edit(after);
  const r = route(s, exp, before, after);
  if (!("original" in r)) throw new Error(JSON.stringify(r));
  return r;
};
const frozenOps = (exp: Experiments) => JSON.stringify(exp.groups[0].alternatives[0].changes).includes("frozen");

describe("one freeze state", () => {
  it("the working view shows the alternative's frozen bars and sections as Bar.frozen", () => {
    const s = make(), { exp, gid, alt } = active(s);
    const byBar = freezeBars(exp, gid, alt, [s.bars[5].id!], "edit"), v1 = workingView(s, byBar);
    expect(v1.bars[5].frozen).toBe(true); expect(v1.bars[4].frozen).toBeUndefined(); expect(s.bars[5].frozen).toBeUndefined();
    const bySection = freezeSections(exp, gid, alt, ["Strofa"], "edit"), v2 = workingView(s, bySection);
    expect(v2.bars[2].frozen).toBe(true); expect(v2.bars[3].frozen).toBeUndefined();
  });
  it("freezing in the working view lands in Alternative.frozen, not in the changes", () => {
    const s = make(), { exp, gid, alt } = active(s);
    const r = routed(s, exp, a => { a.bars[2].frozen = true; });
    expect(r.exp.groups[0].alternatives[0].frozen.bars).toEqual([s.bars[2].id!]);
    expect(frozenOps(r.exp)).toBe(false);
    expect(r.original.bars[2].frozen).toBeUndefined();
    expect(isFrozen(r.exp, gid, alt, s.bars[2].id!)).toBe(true);
    expect(workingView(r.original, r.exp).bars[2].frozen).toBe(true);
  });
  it("unfreezing in the working view takes the bar out of Alternative.frozen", () => {
    const s = make(), { exp } = active(s);
    const on = routed(s, exp, a => { a.bars[2].frozen = true; });
    const off = routed(on.original, on.exp, a => { delete a.bars[2].frozen; });
    expect(off.exp.groups[0].alternatives[0].frozen.bars).toEqual([]);
    expect(frozenOps(off.exp)).toBe(false);
    expect(workingView(off.original, off.exp).bars[2].frozen).toBeUndefined();
  });
  it("a freeze beside an ordinary edit keeps both", () => {
    const s = make(), { exp } = active(s);
    const r = routed(s, exp, a => { a.bars[2].frozen = true; a.bars[3].tempo = 90; });
    const alt = r.exp.groups[0].alternatives[0];
    expect(alt.frozen.bars).toEqual([s.bars[2].id!]);
    expect(JSON.stringify(alt.changes)).toContain("tempo"); expect(frozenOps(r.exp)).toBe(false);
  });
  it("a frozen bar still refuses edits and the unfreeze is not refused", () => {
    const s = make(), { exp } = active(s);
    const on = routed(s, exp, a => { a.bars[3].frozen = true; });
    const before = workingView(on.original, on.exp), after = clone(before);
    after.tracks[0].bars[3][0][0].notes[0].f = 5;
    expect("error" in route(on.original, on.exp, before, after)).toBe(true);
    const off = clone(before); delete off.bars[3].frozen;
    expect("original" in route(on.original, on.exp, before, off)).toBe(true);
  });
  it("unfreezing a bar the Original froze before the experiment is still an alternative change", () => {
    const s = make(); s.bars[3].frozen = true; s.bars[3].section = "Ponte";
    const { exp } = active(s);
    const off = routed(s, exp, a => { delete a.bars[3].frozen; });
    expect(workingView(off.original, off.exp).bars[3].frozen).toBeUndefined();
    expect(off.original.bars[3].frozen).toBe(true);
  });
  it("a bar inserted into a frozen section by the alternative is stored once and the document still parses", () => {
    const s = make(), { exp } = active(s);
    const r = routed(s, exp, a => { a.bars[2].frozen = true; });
    const parsed = parseExperiments(JSON.parse(JSON.stringify(r.exp)), r.original);
    expect(parsed.ok).toBe(true);
  });
  it("named section freezes survive an unrelated edit", () => {
    const s = make(); s.bars[5].section = "Ponte";
    const { exp, gid, alt } = active(s), withSection = freezeSections(exp, gid, alt, ["Strofa"], "edit");
    const r = routed(s, withSection, a => { a.bars[6].tempo = 80; });
    expect(r.exp.groups[0].alternatives[0].frozen.sections).toEqual(["Strofa"]);
    expect(r.exp.groups[0].alternatives[0].frozen.bars).toEqual([]);
    expect(frozenOps(r.exp)).toBe(false);
  });
});
