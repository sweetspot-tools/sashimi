import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song } from "../model";
import { ensureIds } from "./ids";
import { createAlternative, createGroup, setActive } from "./lifecycle";
import type { Experiments, Op, Scope } from "./types";
import { ViewError, activeCombination, conflicts, touchedIds, workingView } from "./view";

const cell = (f = 0): Beat[][] => [[bt(4, `1/${f}`), bt(4), bt(4), bt(4)]];
const make = (): Song => { const s = songOf(Array.from({ length: 2 }, () => Array.from({ length: 12 }, () => cell()))); ensureIds(s); return s; };
const rng = (s: Song, a: number, b: number): Scope => ({ kind: "measures", fromBar: s.bars[a].id!, toBar: s.bars[b].id!, tracks: "all" });
const cellOp = (s: Song, bar: number, track: number, f: number): Op => ({ op: "cell", bar: s.bars[bar].id!, track: s.tracks[track].id, cell: cell(f) });
/** aggiunge un gruppo con la sua alternativa A attiva e le modifiche date */
function add(exp: Experiments, s: Song, scope: Scope, changes: Op[]) {
  const withG = createGroup(exp, s, scope), gid = withG.groups.at(-1)!.id, r = createAlternative(withG, s, gid);
  r.exp.groups.at(-1)!.alternatives[0].changes = changes;
  return { exp: r.exp, gid, alt: r.id };
}
const fret = (s: Song, bar: string, track = 0) => s.tracks[track].bars[s.bars.findIndex(b => b.id === bar)][0][0].notes[0].f;
const none: Experiments = { groups: [] };

describe("workingView", () => {
  it("with no active alternative it is the Original itself", () => {
    const s = make();
    expect(workingView(s, none)).toBe(s);
    const { exp, gid } = add(none, s, rng(s, 1, 2), [cellOp(s, 1, 0, 5)]);
    expect(workingView(s, setActive(exp, gid, "original"))).toBe(s);
  });
  it("two groups on different bars both render, and the Original is not touched", () => {
    const s = make(), before = JSON.stringify(s);
    let { exp } = add(none, s, rng(s, 0, 1), [cellOp(s, 0, 0, 5)]);
    exp = add(exp, s, rng(s, 8, 9), [cellOp(s, 8, 0, 6)]).exp;
    const v = workingView(s, exp);
    expect(fret(v, s.bars[0].id!)).toBe(5); expect(fret(v, s.bars[8].id!)).toBe(6); expect(fret(v, s.bars[4].id!)).toBe(0);
    expect(JSON.stringify(s)).toBe(before);
  });
  it("overlapping scopes that edit different tracks combine", () => {
    const s = make();
    let { exp } = add(none, s, rng(s, 4, 8), [cellOp(s, 6, 0, 5)]);
    const two = add(exp, s, rng(s, 6, 10), [cellOp(s, 6, 1, 7)]);
    expect(conflicts(s, two.exp, { groupId: two.gid, altId: two.alt })).toEqual([]);
    const v = workingView(s, two.exp);
    expect(fret(v, s.bars[6].id!, 0)).toBe(5); expect(fret(v, s.bars[6].id!, 1)).toBe(7);
  });
  it("two groups editing the same cell conflict, and the view refuses to combine them", () => {
    const s = make();
    const a = add(none, s, rng(s, 4, 8), [cellOp(s, 6, 0, 5)]), b = add(a.exp, s, rng(s, 6, 10), [cellOp(s, 6, 0, 7)]);
    const c = conflicts(s, b.exp, { groupId: b.gid, altId: b.alt });
    expect(c).toHaveLength(1); expect(c[0].groupId).toBe(a.gid); expect(c[0].why).toBeTruthy();
    expect(() => workingView(s, b.exp)).toThrow(ViewError);
  });
  it("two groups both changing bar 5's meter conflict; visual overlap alone does not", () => {
    const s = make(), meter: Op = { op: "barProps", bar: s.bars[5].id!, patch: { ts: [3, 4] } };
    const a = add(none, s, rng(s, 4, 6), [meter]), b = add(a.exp, s, rng(s, 5, 7), [meter]);
    expect(conflicts(s, b.exp, { groupId: b.gid, altId: b.alt })).toHaveLength(1);
    const edit = add(a.exp, s, rng(s, 4, 6), [cellOp(s, 4, 0, 3)]);
    expect(conflicts(s, edit.exp, { groupId: edit.gid, altId: edit.alt }).map(x => x.groupId)).toEqual([]); // cella di una battuta che a non tocca
  });
  it("a cell edit on a bar whose length or existence another group changes conflicts", () => {
    const s = make();
    const meter = add(none, s, rng(s, 4, 6), [{ op: "barProps", bar: s.bars[5].id!, patch: { ts: [3, 4] } }]);
    const onIt = add(meter.exp, s, rng(s, 5, 7), [cellOp(s, 5, 1, 4)]);
    expect(conflicts(s, onIt.exp, { groupId: onIt.gid, altId: onIt.alt })).toHaveLength(1);
    const del = add(none, s, rng(s, 4, 6), [{ op: "deleteBar", bar: s.bars[5].id! }]);
    const onDeleted = add(del.exp, s, rng(s, 5, 7), [cellOp(s, 5, 1, 4)]);
    expect(conflicts(s, onDeleted.exp, { groupId: onDeleted.gid, altId: onDeleted.alt })).toHaveLength(1);
    const tempo = add(meter.exp, s, rng(s, 5, 7), [{ op: "barProps", bar: s.bars[5].id!, patch: { tempo: 90 } }]);
    expect(conflicts(s, tempo.exp, { groupId: tempo.gid, altId: tempo.alt })).toHaveLength(1);
  });
  it("two structural groups with intersecting bars conflict, with disjoint bars they combine", () => {
    const s = make(), ins = (after: number, id: string): Op => ({ op: "insertBar", after: s.bars[after].id!, bar: { id, ts: [4, 4], key: 0 }, cells: Object.fromEntries(s.tracks.map(t => [t.id, cell(2)])) });
    const a = add(none, s, rng(s, 2, 4), [ins(2, "na")]), same = add(a.exp, s, rng(s, 3, 5), [ins(3, "nb")]);
    expect(conflicts(s, same.exp, { groupId: same.gid, altId: same.alt })).toHaveLength(1);
    const far = add(a.exp, s, rng(s, 8, 10), [ins(8, "nb")]);
    expect(conflicts(s, far.exp, { groupId: far.gid, altId: far.alt })).toEqual([]);
    expect(workingView(s, far.exp).bars.map(b => b.id)).toContain("na");
    expect(workingView(s, far.exp).bars).toHaveLength(14);
  });
  it("the same track property changed by two groups conflicts", () => {
    const s = make(), vol = (v: number): Op => ({ op: "trackProps", track: s.tracks[0].id, patch: { volume: v } });
    const a = add(none, s, rng(s, 0, 1), [vol(10)]), b = add(a.exp, s, rng(s, 5, 6), [vol(20)]);
    expect(conflicts(s, b.exp, { groupId: b.gid, altId: b.alt })).toHaveLength(1);
  });
  it("conflicts never picks a winner: it is read only and leaves every group active", () => {
    const s = make();
    const a = add(none, s, rng(s, 4, 8), [cellOp(s, 6, 0, 5)]), b = add(a.exp, s, rng(s, 6, 10), [cellOp(s, 6, 0, 7)]);
    const before = JSON.stringify(b.exp);
    conflicts(s, b.exp, { groupId: b.gid, altId: b.alt });
    expect(JSON.stringify(b.exp)).toBe(before);
    expect(activeCombination(b.exp)).toEqual({ [a.gid]: a.alt, [b.gid]: b.alt });
  });
  it("only the candidate is compared with groups that are active, never with 'original'", () => {
    const s = make();
    const a = add(none, s, rng(s, 4, 8), [cellOp(s, 6, 0, 5)]), b = add(a.exp, s, rng(s, 6, 10), [cellOp(s, 6, 0, 7)]);
    expect(conflicts(s, b.exp, { groupId: b.gid, altId: "original" })).toEqual([]);
    expect(conflicts(s, setActive(b.exp, a.gid, "original"), { groupId: b.gid, altId: b.alt })).toEqual([]);
  });
  it("a structural insert in one group and a cell edit after the insert point in another combine by ids", () => {
    const s = make();
    const ins: Op = { op: "insertBar", after: s.bars[4].id!, bar: { id: "nuova", ts: [4, 4], key: 0 }, cells: Object.fromEntries(s.tracks.map(t => [t.id, cell(9)])) };
    const a = add(none, s, rng(s, 3, 5), [ins]), b = add(a.exp, s, rng(s, 6, 8), [cellOp(s, 7, 0, 4)]);
    expect(conflicts(s, b.exp, { groupId: b.gid, altId: b.alt })).toEqual([]);
    const v = workingView(s, b.exp);
    expect(v.bars).toHaveLength(13); expect(v.bars[5].id).toBe("nuova");
    expect(fret(v, s.bars[7].id!)).toBe(4); expect(v.bars[8].id).toBe(s.bars[7].id);
    for (const t of v.tracks) expect(t.bars).toHaveLength(13);
  });
  it("is order independent for compatible groups", () => {
    const s = make(), ins: Op = { op: "insertBar", after: s.bars[1].id!, bar: { id: "n", ts: [4, 4], key: 0 }, cells: Object.fromEntries(s.tracks.map(t => [t.id, cell(9)])) };
    let { exp } = add(none, s, rng(s, 0, 2), [ins, { op: "barProps", bar: s.bars[0].id!, patch: { tempo: 80 } }]);
    exp = add(exp, s, rng(s, 5, 7), [cellOp(s, 6, 1, 3), { op: "trackProps", track: s.tracks[1].id, patch: { volume: 33 } }]).exp;
    exp = add(exp, s, rng(s, 9, 11), [{ op: "deleteBar", bar: s.bars[10].id! }, cellOp(s, 9, 0, 8)]).exp;
    const a = workingView(s, exp), b = workingView(s, { groups: [...exp.groups].reverse() }), c = workingView(s, { groups: [exp.groups[1], exp.groups[2], exp.groups[0]] });
    expect(b).toEqual(a); expect(c).toEqual(a);
    expect(a.bars).toHaveLength(12);
  });
  it("untouched cells in the scope follow the Original, touched ones keep the alternative's version", () => {
    const s = make(), { exp } = add(none, s, rng(s, 4, 8), [cellOp(s, 6, 0, 5)]);
    s.tracks[0].bars[7][0][0].notes[0].f = 11; s.tracks[0].bars[6][0][0].notes[0].f = 12;
    const v = workingView(s, exp);
    expect(fret(v, s.bars[7].id!)).toBe(11); expect(fret(v, s.bars[6].id!)).toBe(5);
  });
  it("a bar the Original has since deleted does not break the view", () => {
    const s = make(), { exp } = add(none, s, rng(s, 4, 8), [cellOp(s, 6, 0, 5), cellOp(s, 5, 0, 6)]);
    s.bars.splice(6, 1); s.tracks.forEach(t => t.bars.splice(6, 1));
    const v = workingView(s, exp);
    expect(fret(v, s.bars[5].id!)).toBe(6); expect(v.bars).toHaveLength(11);
  });
});

describe("linked sections", () => {
  const linked = (): Song => {
    const s = make();
    for (const i of [0, 4]) { s.bars[i].section = "A"; s.bars[i].link = "k"; }
    s.bars[2].section = "B"; s.bars[6].section = "C";
    return s;
  };
  it("an alternative over a linked definition shows its result in every linked occurrence", () => {
    const s = linked(), sc: Scope = { kind: "section", fromBar: s.bars[0].id!, toBar: s.bars[1].id!, tracks: "all" };
    const { exp } = add(none, s, sc, [cellOp(s, 1, 0, 5)]);
    const v = workingView(s, exp);
    expect(fret(v, s.bars[1].id!)).toBe(5); expect(fret(v, s.bars[5].id!)).toBe(5);
    expect(fret(s, s.bars[5].id!)).toBe(0);
    expect(v.bars.map(b => b.id)).toEqual(s.bars.map(b => b.id)); // le battute restano le stesse
    expect(v.bars.map(b => b.link)).toEqual(s.bars.map(b => b.link));
  });
  it("a plain measures scope inside a linked section does the same: the link is never broken silently", () => {
    const s = linked(), { exp } = add(none, s, rng(s, 0, 1), [cellOp(s, 0, 1, 8)]);
    const v = workingView(s, exp);
    expect(fret(v, s.bars[4].id!, 1)).toBe(8);
  });
  it("without links nothing changes", () => {
    const s = make(), { exp } = add(none, s, rng(s, 0, 1), [cellOp(s, 0, 1, 8)]);
    expect(fret(workingView(s, exp), s.bars[4].id!, 1)).toBe(0);
  });
});

describe("touchedIds", () => {
  it("lists cells, bars, tracks and whether the alternative is structural", () => {
    const s = make();
    const meter: Op = { op: "barProps", bar: s.bars[2].id!, patch: { ts: [3, 4] } };
    const { exp, alt } = add(none, s, rng(s, 0, 4), [cellOp(s, 1, 0, 5), meter, { op: "barProps", bar: s.bars[3].id!, patch: { tempo: 9 } }, { op: "trackProps", track: s.tracks[1].id, patch: { volume: 1 } }]);
    const t = touchedIds(exp.groups[0], alt);
    expect(t.cells).toHaveLength(1); expect(t.bars.sort()).toEqual([s.bars[2].id, s.bars[3].id].sort());
    expect(t.tracks).toEqual([s.tracks[1].id]); expect(t.structural).toBe(true);
    const calm = add(none, s, rng(s, 0, 4), [cellOp(s, 1, 0, 5)]);
    expect(touchedIds(calm.exp.groups[0], calm.alt).structural).toBe(false);
  });
  it("an unknown alternative touches nothing", () => {
    const s = make(), { exp } = add(none, s, rng(s, 0, 4), [cellOp(s, 1, 0, 5)]);
    expect(touchedIds(exp.groups[0], "zz")).toMatchObject({ cells: [], bars: [], tracks: [], structural: false });
  });
});
