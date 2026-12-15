import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song } from "../model";
import { eq } from "./changes";
import { ensureIds } from "./ids";
import { createAlternative, createGroup, setActive } from "./lifecycle";
import { route } from "./route";
import type { Experiments, Op, Scope } from "./types";
import { workingView } from "./view";

const cell = (f = 0): Beat[][] => [[bt(4, `1/${f}`), bt(4), bt(4), bt(4)]];
const make = (): Song => { const s = songOf(Array.from({ length: 2 }, () => Array.from({ length: 12 }, () => cell()))); ensureIds(s); return s; };
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const rng = (s: Song, a: number, b: number, tracks: Scope["tracks"] = "all", kind: Scope["kind"] = "measures"): Scope => ({ kind, fromBar: s.bars[a].id!, toBar: s.bars[b].id!, tracks });
const cellOp = (s: Song, bar: number, track: number, f: number): Op => {
  const c = clone(s.tracks[track].bars[bar]); c[0][0].notes[0].f = f; // la cella di un'alternativa nasce dalla cella che c'era, con le sue identità
  return { op: "cell", bar: s.bars[bar].id!, track: s.tracks[track].id, cell: c };
};
function add(exp: Experiments, s: Song, scope: Scope, changes: Op[] = []) {
  const g = createGroup(exp, s, scope), gid = g.groups.at(-1)!.id, r = createAlternative(g, s, gid);
  r.exp.groups.at(-1)!.alternatives[0].changes = changes;
  return { exp: r.exp, gid, alt: r.id };
}
const none: Experiments = { groups: [] };
const fret = (s: Song, bar: number, track = 0) => s.tracks[track].bars[bar][0][0].notes[0].f;
/** la vista di lavoro prima e dopo che l'utente ha scritto `f` nella nota della battuta */
const edited = (s: Song, exp: Experiments, bar: number, f: number, track = 0) => {
  const before = workingView(s, exp), after = clone(before);
  after.tracks[track].bars[bar][0][0].notes[0].f = f;
  return { before, after };
};
/** il risultato deve riprodurre esattamente ciò che l'utente ha scritto */
const reproduces = (r: ReturnType<typeof route>, after: Song) => {
  if (!("original" in r)) throw new Error("atteso un nuovo stato: " + JSON.stringify(r).slice(0, 200));
  const seen = workingView(r.original, r.exp);
  expect(eq(seen.bars, after.bars)).toBe(true); expect(eq(seen.tracks, after.tracks)).toBe(true);
  return r;
};

describe("route: ordinary edits", () => {
  it("a note edited inside the active scope changes the alternative, not the Original", () => {
    const s = make(), { exp } = add(none, s, rng(s, 2, 4)), { before, after } = edited(s, exp, 3, 7);
    const r = reproduces(route(s, exp, before, after), after);
    expect(r.original).toBe(s);
    expect(r.exp.groups[0].alternatives[0].changes).toEqual([{ op: "cell", bar: s.bars[3].id, track: s.tracks[0].id, cell: after.tracks[0].bars[3] }]);
  });
  it("the same edit outside every active scope changes the Original", () => {
    const s = make(), { exp } = add(none, s, rng(s, 2, 4)), { before, after } = edited(s, exp, 8, 7);
    const r = reproduces(route(s, exp, before, after), after);
    expect(r.exp).toBe(exp);
    expect(fret(r.original, 8)).toBe(7); expect(fret(s, 8)).toBe(0);
  });
  it("a track outside a track-limited scope goes to the Original", () => {
    const s = make(), one = add(none, s, rng(s, 2, 4, [s.tracks[0].id])), { before, after } = edited(s, one.exp, 3, 7, 1);
    const r = reproduces(route(s, one.exp, before, after), after);
    expect(r.exp).toBe(one.exp); expect(fret(r.original, 3, 1)).toBe(7);
  });
  it("with no active alternative in the group an edit in scope goes to the Original", () => {
    const s = make(), { exp, gid } = add(none, s, rng(s, 2, 4)), off = setActive(exp, gid, "original");
    const before = workingView(s, off), after = clone(before); after.tracks[0].bars[3][0][0].notes[0].f = 7;
    const r = reproduces(route(s, off, before, after), after);
    expect(fret(r.original, 3)).toBe(7); expect(r.exp).toBe(off);
  });
  it("an edit in an alternative leaves the other alternatives and the Original byte identical", () => {
    const s = make(), a = add(none, s, rng(s, 2, 4), [cellOp(s, 2, 1, 4)]);
    const b = createAlternative(a.exp, s, a.gid, "original"), both = setActive(b.exp, a.gid, a.alt);
    const snapB = JSON.stringify(both.groups[0].alternatives[1]), snapO = JSON.stringify(s);
    const { before, after } = edited(s, both, 3, 9);
    const r = reproduces(route(s, both, before, after), after);
    expect(JSON.stringify(r.exp.groups[0].alternatives[1])).toBe(snapB);
    expect(JSON.stringify(r.original)).toBe(snapO);
    expect(r.exp.groups[0].alternatives[0].changes).toHaveLength(2);
  });
  it("a second edit of a cell the alternative already changed rewrites that op, not adds one", () => {
    const s = make(), { exp } = add(none, s, rng(s, 2, 4), [cellOp(s, 3, 0, 5)]), { before, after } = edited(s, exp, 3, 6);
    const r = reproduces(route(s, exp, before, after), after);
    expect(r.exp.groups[0].alternatives[0].changes).toHaveLength(1);
  });
  it("undoing an edit back to the base removes the op", () => {
    const s = make(), { exp } = add(none, s, rng(s, 2, 4), [cellOp(s, 3, 0, 5)]), { before, after } = edited(s, exp, 3, 0);
    const r = reproduces(route(s, exp, before, after), after);
    expect(r.exp.groups[0].alternatives[0].changes).toEqual([]);
  });
  it("the title goes to the Original even with an alternative active", () => {
    const s = make(), { exp } = add(none, s, rng(s, 2, 4), [cellOp(s, 3, 0, 5)]), before = workingView(s, exp), after = { ...clone(before), title: "Nuovo" };
    const r = route(s, exp, before, after);
    expect("original" in r && r.original.title).toBe("Nuovo");
  });
  it("a change that adds or reorders tracks, or reorders bars, is refused", () => {
    const s = make(), { exp } = add(none, s, rng(s, 2, 4), [cellOp(s, 3, 0, 5)]), before = workingView(s, exp);
    const fewer = clone(before); fewer.tracks.pop();
    expect(route(s, exp, before, fewer)).toEqual({ error: expect.stringContaining("tracce") });
    const swapped = clone(before); swapped.bars.reverse(); swapped.tracks.forEach(t => t.bars.reverse());
    expect(route(s, exp, before, swapped)).toEqual({ error: expect.stringContaining("riordinano") });
  });
  it("overlapping scopes: the alternative that already touched the cell takes the edit, otherwise the edit is refused", () => {
    const s = make(), a = add(none, s, rng(s, 2, 6), [cellOp(s, 4, 0, 5)]), b = add(a.exp, s, rng(s, 4, 8));
    const mine = edited(s, b.exp, 4, 6);
    const r = reproduces(route(s, b.exp, mine.before, mine.after), mine.after);
    expect(r.exp.groups[0].alternatives[0].changes).toHaveLength(1); expect(r.exp.groups[1].alternatives[0].changes).toEqual([]);
    const free = edited(s, b.exp, 5, 6);
    expect(route(s, b.exp, free.before, free.after)).toEqual({ error: expect.stringContaining("più esperimenti") });
  });
});

describe("route: structural edits", () => {
  const repeated = (): Song => { const s = make(); s.bars[2].repeatStart = true; s.bars[5].repeatEnd = 2; return s; };
  const insertAfter = (view: Song, at: number): Song => {
    const after = clone(view);
    after.bars.splice(at + 1, 0, { id: "nuova", ts: [4, 4], key: 0 });
    after.tracks.forEach(t => t.bars.splice(at + 1, 0, cell(9)));
    return after;
  };
  it("inserting a bar inside a scope that does not cover the whole segment and every track asks for expansion", () => {
    const s = repeated(), { exp, gid } = add(none, s, rng(s, 2, 3, [s.tracks[0].id], "range")), before = workingView(s, exp);
    const r = route(s, exp, before, insertAfter(before, 2));
    expect(r).toEqual({ needs: "expansion", groupId: gid, scope: { kind: "segment", fromBar: s.bars[2].id, toBar: s.bars[5].id, tracks: "all" } });
  });
  it("declined expansion is an error and the inputs are untouched", () => {
    const s = repeated(), { exp } = add(none, s, rng(s, 2, 3, [s.tracks[0].id], "range")), before = workingView(s, exp);
    const keep = JSON.stringify([s, exp]);
    expect(route(s, exp, before, insertAfter(before, 2), () => false)).toEqual({ error: expect.any(String) });
    expect(JSON.stringify([s, exp])).toBe(keep);
  });
  it("accepted expansion extends the group's scope and the alternative carries the new bar", () => {
    const s = repeated(), { exp } = add(none, s, rng(s, 2, 3, [s.tracks[0].id], "range")), before = workingView(s, exp), after = insertAfter(before, 2);
    let asked: Scope | null = null;
    const r = reproduces(route(s, exp, before, after, w => { asked = w; return true; }), after);
    expect(asked).toMatchObject({ fromBar: s.bars[2].id, toBar: s.bars[5].id, tracks: "all" });
    const g = r.exp.groups[0];
    expect(g.scope).toMatchObject({ fromBar: s.bars[2].id, toBar: s.bars[5].id, tracks: "all" });
    expect(g.base.bars.map(b => b.id)).toEqual([2, 3, 4, 5].map(i => s.bars[i].id));
    expect(g.alternatives[0].changes.map(o => o.op)).toEqual(["insertBar"]);
    expect(r.original.bars).toHaveLength(12); // l'Originale non ha la battuta nuova
    const view = workingView(r.original, r.exp);
    expect(view.bars).toHaveLength(13); for (const t of view.tracks) expect(t.bars).toHaveLength(13);
  });
  it("a scope that already covers the segment and every track needs no question", () => {
    const s = repeated(), { exp } = add(none, s, rng(s, 2, 5)), before = workingView(s, exp), after = insertAfter(before, 3);
    const r = reproduces(route(s, exp, before, after), after);
    expect(r.exp.groups[0].alternatives[0].changes.map(o => o.op)).toEqual(["insertBar"]);
  });
  it("inserting after the last bar of the song or before the first goes to the Original", () => {
    const s = make(), { exp } = add(none, s, rng(s, 2, 4), [cellOp(s, 3, 0, 5)]), before = workingView(s, exp);
    const end = insertAfter(before, 11), r = reproduces(route(s, exp, before, end), end);
    expect(r.original.bars).toHaveLength(13); expect(r.exp).toBe(exp);
    const start = clone(before); start.bars.unshift({ id: "primo", ts: [4, 4], key: 0 }); start.tracks.forEach(t => t.bars.unshift(cell()));
    reproduces(route(s, exp, before, start), start);
  });
  it("a structural edit outside every scope goes to the Original and keeps every track in step", () => {
    const s = make(), { exp } = add(none, s, rng(s, 2, 4), [cellOp(s, 3, 0, 5)]), before = workingView(s, exp), after = insertAfter(before, 8);
    const r = reproduces(route(s, exp, before, after), after);
    expect(r.original.bars).toHaveLength(13); for (const t of r.original.tracks) expect(t.bars).toHaveLength(13);
  });
  it("Review Focus 1: deleting a bar that a second active group edited fails whole", () => {
    const s = make(), a = add(none, s, rng(s, 2, 4)), b = add(a.exp, s, rng(s, 3, 6), [cellOp(s, 3, 1, 4)]);
    const before = workingView(s, b.exp), after = clone(before);
    after.bars.splice(3, 1); after.tracks.forEach(t => t.bars.splice(3, 1));
    const keep = JSON.stringify([s, b.exp]);
    const r = route(s, b.exp, before, after, () => true);
    expect(r).toEqual({ error: expect.any(String) });
    expect(JSON.stringify([s, b.exp])).toBe(keep);
  });
  it("Review Focus 1: changing the meter of a bar another active group edited fails whole", () => {
    const s = make(), a = add(none, s, rng(s, 2, 4)), b = add(a.exp, s, rng(s, 3, 6), [cellOp(s, 3, 1, 4)]);
    const before = workingView(s, b.exp), after = clone(before);
    after.bars[3].ts = [3, 4]; after.tracks.forEach(t => { t.bars[3][0].pop(); });
    expect("error" in route(s, b.exp, before, after, () => true)).toBe(true);
  });
  it("Review Focus 1: two structural groups on intersecting bars cannot both change structure", () => {
    const s = make(), a = add(none, s, rng(s, 2, 4)), b = add(a.exp, s, rng(s, 3, 6), [{ op: "insertBar", after: s.bars[3].id!, bar: { id: "x", ts: [4, 4], key: 0 }, cells: Object.fromEntries(s.tracks.map(t => [t.id, cell()])) }]);
    const before = workingView(s, b.exp);
    expect("error" in route(s, b.exp, before, insertAfter(before, 2), () => true)).toBe(true);
  });
  it("a structural edit in one group and a track-limited edit in another stay in step on every track", () => {
    const s = make(), a = add(none, s, rng(s, 2, 4)), b = add(a.exp, s, rng(s, 6, 9, [s.tracks[1].id]), [cellOp(s, 7, 1, 4)]);
    const before = workingView(s, b.exp), after = insertAfter(before, 2);
    const r = reproduces(route(s, b.exp, before, after), after);
    for (const t of workingView(r.original, r.exp).tracks) expect(t.bars).toHaveLength(13);
  });
});

describe("route: linked sections", () => {
  const linked = (): Song => {
    const s = make();
    for (const i of [0, 4]) { s.bars[i].section = "A"; s.bars[i].link = "k"; }
    s.bars[2].section = "B"; s.bars[6].section = "C";
    return s;
  };
  const def = (s: Song): Scope => ({ kind: "section", fromBar: s.bars[0].id!, toBar: s.bars[1].id!, tracks: "all" });
  it("an edit that propagated to every occurrence is one op on the definition", () => {
    const s = linked(), { exp } = add(none, s, def(s)), before = workingView(s, exp), after = clone(before);
    after.tracks[0].bars[1][0][0].notes[0].f = 7; after.tracks[0].bars[5][0][0].notes[0].f = 7;
    const r = reproduces(route(s, exp, before, after), after);
    expect(r.exp.groups[0].alternatives[0].changes).toEqual([{ op: "cell", bar: s.bars[1].id, track: s.tracks[0].id, cell: after.tracks[0].bars[1] }]);
    expect(r.original).toBe(s);
  });
  it("an edit written in one occurrence only, never propagated, is refused whole and breaks no link", () => {
    const s = linked(), { exp } = add(none, s, def(s)), before = workingView(s, exp), after = clone(before);
    after.tracks[0].bars[5][0][0].notes[0].f = 7;
    expect(route(s, exp, before, after)).toEqual({ error: expect.any(String) });
    expect(s.bars.map(b => b.link)).toEqual(before.bars.map(b => b.link));
  });
  it("a plain scope inside a linked section refuses an edit that would change one occurrence alone", () => {
    const s = linked(), { exp } = add(none, s, rng(s, 0, 1)), before = workingView(s, exp), after = clone(before);
    after.tracks[0].bars[5][0][0].notes[0].f = 7;
    expect(route(s, exp, before, after)).toEqual({ error: expect.stringContaining("collegata") });
    expect(JSON.stringify(s.bars.map(b => b.link))).toBe(JSON.stringify(workingView(s, exp).bars.map(b => b.link)));
  });
  it("structure changes in a later occurrence of a scoped definition are refused", () => {
    const s = linked(), { exp } = add(none, s, def(s)), before = workingView(s, exp), after = clone(before);
    after.bars[5].ts = [3, 4]; after.tracks.forEach(t => t.bars[5][0].pop());
    expect("error" in route(s, exp, before, after, () => true)).toBe(true);
  });
});
