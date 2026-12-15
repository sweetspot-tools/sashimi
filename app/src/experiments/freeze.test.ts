import { beforeEach, describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song } from "../model";
import { markSaved, refresh, resetExperiments, st, undo } from "../state";
import { ensureIds } from "./ids";
import { createAlternative, createGroup, setActive } from "./lifecycle";
import { route } from "./route";
import { ex, runExperiment } from "./store";
import { FreezeError, canFreeze, freezeBars, freezeSections, isFrozen, unfreezeBars, unfreezeSections } from "./freeze";
import type { Experiments, Scope } from "./types";
import { workingView } from "./view";

const cell = (): Beat[][] => [[bt(4, "1/0"), bt(4), bt(4), bt(4)]];
const make = (): Song => { const s = songOf(Array.from({ length: 2 }, () => Array.from({ length: 10 }, () => cell()))); ensureIds(s); return s; };
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const rng = (s: Song, a: number, b: number): Scope => ({ kind: "measures", fromBar: s.bars[a].id!, toBar: s.bars[b].id!, tracks: "all" });
/** un gruppo con tre alternative A, B, C, la A attiva */
function three(s: Song) {
  let exp: Experiments = createGroup({ groups: [] }, s, rng(s, 2, 6));
  const gid = exp.groups[0].id, ids: string[] = [];
  for (let i = 0; i < 3; i++) { const r = createAlternative(exp, s, gid, "original"); exp = r.exp; ids.push(r.id); }
  return { exp: setActive(exp, gid, ids[0]), gid, ids };
}
const edited = (s: Song, exp: Experiments, bar: number, f: number) => {
  const before = workingView(s, exp), after = clone(before);
  after.tracks[0].bars[bar][0][0].notes[0].f = f;
  return { before, after };
};

describe("per-alternative freezing", () => {
  it("freezing in A does not freeze the same bar in Original, B or C", () => {
    const s = make(), { exp, gid, ids } = three(s), bar = s.bars[3].id!;
    const out = freezeBars(exp, gid, ids[0], [bar], "edit");
    expect(isFrozen(out, gid, ids[0], bar)).toBe(true);
    expect(isFrozen(out, gid, ids[1], bar)).toBe(false); expect(isFrozen(out, gid, ids[2], bar)).toBe(false);
    expect(s.bars[3].frozen).toBeUndefined();
    expect(exp.groups[0].alternatives[0].frozen.bars).toEqual([]); // l'argomento non cambia
  });
  it("a new alternative created from a frozen A starts editable", () => {
    const s = make(), { exp, gid, ids } = three(s), bar = s.bars[3].id!;
    const frozen = freezeBars(exp, gid, ids[0], [bar], "owner");
    const r = createAlternative(frozen, s, gid, ids[0]);
    expect(r.exp.groups[0].alternatives.at(-1)!.frozen).toEqual({ bars: [], sections: [] });
  });
  it("route rejects an edit to a bar frozen in the active alternative, naming the bar and the alternative", () => {
    const s = make(), { exp, gid, ids } = three(s), frozen = freezeBars(exp, gid, ids[0], [s.bars[3].id!], "edit");
    const hit = edited(s, frozen, 3, 7), r = route(s, frozen, hit.before, hit.after);
    expect(r).toEqual({ error: expect.stringContaining("battuta 4") });
    expect("error" in r && r.error).toContain("A");
    const free = edited(s, frozen, 4, 7);
    expect("original" in route(s, frozen, free.before, free.after)).toBe(true);
  });
  it("the same bar is not protected when another alternative is active, nor in the Original", () => {
    const s = make(), { exp, gid, ids } = three(s), frozen = freezeBars(exp, gid, ids[0], [s.bars[3].id!], "edit");
    const onB = setActive(frozen, gid, ids[1]), hit = edited(s, onB, 3, 7);
    expect("exp" in route(s, onB, hit.before, hit.after)).toBe(true);
    const off = setActive(frozen, gid, "original"), plain = edited(s, off, 3, 7);
    expect("original" in route(s, off, plain.before, plain.after)).toBe(true);
  });
  it("deleting or changing the meter of a frozen bar is refused too", () => {
    const s = make(), { exp, gid, ids } = three(s), frozen = freezeBars(exp, gid, ids[0], [s.bars[3].id!], "edit"), before = workingView(s, frozen);
    const gone = clone(before); gone.bars.splice(3, 1); gone.tracks.forEach(t => t.bars.splice(3, 1));
    expect("error" in route(s, frozen, before, gone, () => true)).toBe(true);
    const tempo = clone(before); tempo.bars[3].tempo = 99;
    expect("error" in route(s, frozen, before, tempo)).toBe(true);
  });
  it("frozen sections protect every bar of the section", () => {
    const s = make(); s.bars[2].section = "Ponte"; s.bars[5].section = "Fine";
    const { exp, gid, ids } = three(s), frozen = freezeSections(exp, gid, ids[0], ["Ponte"], "edit");
    const view = workingView(s, frozen);
    expect(isFrozen(frozen, gid, ids[0], s.bars[4].id!, view)).toBe(true); expect(isFrozen(frozen, gid, ids[0], s.bars[5].id!, view)).toBe(false);
    const hit = edited(s, frozen, 4, 7);
    expect("error" in route(s, frozen, hit.before, hit.after)).toBe(true);
    const out = unfreezeSections(frozen, gid, ids[0], ["Ponte"], "edit");
    expect(isFrozen(out, gid, ids[0], s.bars[4].id!, view)).toBe(false);
  });
  it("view and comment permissions cannot freeze or unfreeze", () => {
    const s = make(), { exp, gid, ids } = three(s), bar = s.bars[3].id!;
    for (const p of ["view", "comment"] as const) {
      expect(canFreeze(p)).toBe(false);
      expect(() => freezeBars(exp, gid, ids[0], [bar], p)).toThrow(FreezeError);
      expect(() => unfreezeBars(exp, gid, ids[0], [bar], p)).toThrow(FreezeError);
      expect(() => freezeSections(exp, gid, ids[0], ["x"], p)).toThrow(FreezeError);
    }
    expect(canFreeze("edit") && canFreeze("owner")).toBe(true);
  });
  it("unknown groups, alternatives and bars are errors, and repeating a freeze changes nothing", () => {
    const s = make(), { exp, gid, ids } = three(s), bar = s.bars[3].id!;
    expect(() => freezeBars(exp, "zz", ids[0], [bar], "edit")).toThrow(FreezeError);
    expect(() => freezeBars(exp, gid, "zz", [bar], "edit")).toThrow(FreezeError);
    expect(() => freezeBars(exp, gid, ids[0], ["zz"], "edit")).toThrow(FreezeError);
    const once = freezeBars(exp, gid, ids[0], [bar], "edit");
    expect(freezeBars(once, gid, ids[0], [bar], "edit")).toBe(once);
    expect(unfreezeBars(exp, gid, ids[0], [bar], "edit")).toBe(exp);
  });
  it("a bar the alternative inserted can be frozen", () => {
    const s = make(), { exp, gid, ids } = three(s);
    exp.groups[0].alternatives[0].changes = [{ op: "insertBar", after: s.bars[3].id!, bar: { id: "mia", ts: [4, 4], key: 0 }, cells: Object.fromEntries(s.tracks.map(t => [t.id, cell()])) }];
    expect(isFrozen(freezeBars(exp, gid, ids[0], ["mia"], "edit"), gid, ids[0], "mia")).toBe(true);
  });
});

describe("freezing in the editor", () => {
  beforeEach(() => {
    const s = make();
    st.song = s; st.undo = []; st.redo = []; st.anchor = null; st.structural = null; st.hint = ""; st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 0 };
    resetExperiments(); refresh(true); markSaved();
  });
  it("freeze and unfreeze are undoable via runExperiment and are not musical edits", () => {
    runExperiment("Crea", (o, e) => { const g = createGroup(e, o, rng(o, 2, 6)); return { original: o, exp: createAlternative(g, o, g.groups[0].id).exp }; });
    markSaved();
    const gid = ex.exp.groups[0].id, alt = ex.exp.groups[0].alternatives[0].id, bar = ex.original.bars[3].id!;
    expect(runExperiment("Blocca battute", (o, e) => ({ original: o, exp: freezeBars(e, gid, alt, [bar], "edit") }))).toBe(true);
    expect(isFrozen(ex.exp, gid, alt, bar)).toBe(true);
    undo();
    expect(isFrozen(ex.exp, gid, alt, bar)).toBe(false);
  });
});
