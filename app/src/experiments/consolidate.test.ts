import { beforeEach, describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song } from "../model";
import { markSaved, redo, refresh, resetExperiments, st, undo } from "../state";
import { applyWithoutConsolidating, consolidate } from "./consolidate";
import { freezeBars, freezeSections } from "./freeze";
import { ensureIds } from "./ids";
import { createAlternative, createGroup, renameAlternative, setActive } from "./lifecycle";
import { ex, runExperiment } from "./store";
import type { Experiments, Op, Scope } from "./types";

const cell = (f = 0): Beat[][] => [[bt(4, `1/${f}`), bt(4), bt(4), bt(4)]];
const make = (n = 12): Song => { const s = songOf(Array.from({ length: 2 }, () => Array.from({ length: n }, () => cell()))); ensureIds(s); return s; };
const rng = (s: Song, a: number, b: number): Scope => ({ kind: "measures", fromBar: s.bars[a].id!, toBar: s.bars[b].id!, tracks: "all" });
const cellOp = (s: Song, bar: number, f: number, track = 0): Op => ({ op: "cell", bar: s.bars[bar].id!, track: s.tracks[track].id, cell: cell(f) });
const fret = (s: Song, bar: number, track = 0) => s.tracks[track].bars[bar][0][0].notes[0].f;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const never = () => { throw new Error("nessun conflitto atteso"); };

/** Gruppo "Ritornello" sulle battute a..b con le alternative A e B; B ha le modifiche date. */
function setup(s: Song, a: number, b: number, changesB: Op[]) {
  let exp: Experiments = createGroup({ groups: [] }, s, rng(s, a, b), "Ritornello");
  const gid = exp.groups[0].id;
  const A = createAlternative(exp, s, gid); exp = A.exp;
  const B = createAlternative(exp, s, gid, "original"); exp = B.exp;
  exp = { groups: exp.groups.map(g => ({ ...g, alternatives: g.alternatives.map(x => (x.id === B.id ? { ...x, changes: changesB } : x)) })) };
  return { exp, gid, A: A.id, B: B.id };
}
const done = (r: ReturnType<typeof consolidate>) => { if ("conflicts" in r) throw new Error("conflitti inattesi"); return r; };

describe("consolidate", () => {
  it("applies the alternative to the Original and removes only that group", () => {
    const s = make(), t = setup(s, 2, 5, [cellOp(s, 3, 7)]);
    const second = createGroup(t.exp, s, rng(s, 8, 10)); // un gruppo lontano
    const r = done(consolidate(s, second, t.gid, t.B, never, "me"));
    expect(fret(r.original, 3)).toBe(7);
    expect(fret(s, 3)).toBe(0); // l'Originale di partenza non si tocca
    expect(r.exp.groups.map(g => g.id)).toEqual([second.groups[1].id]);
    expect(r.exp.groups[0]).toBe(second.groups[1]);
  });
  it("the revision name identifies group and alternative", () => {
    const s = make(), t = setup(s, 2, 5, [cellOp(s, 3, 7)]);
    const { revision } = done(consolidate(s, t.exp, t.gid, t.B, never, "me"));
    expect(revision.name).toMatch(/Ritornello.*\bB\b/);
    expect(revision).toMatchObject({ groupId: t.gid, altId: t.B, label: "B", author: "me" });
    expect(typeof revision.at).toBe("number");
  });
  it("the closed group is kept whole in the revision", () => {
    const s = make();
    let t = setup(s, 2, 5, [cellOp(s, 3, 7)]);
    let exp = renameAlternative(t.exp, t.gid, t.B, "Ponte alto");
    exp = freezeBars(exp, t.gid, t.B, [s.bars[3].id!], "owner");
    exp = freezeSections(exp, t.gid, t.B, ["Strofa"], "owner");
    const before = clone(exp.groups[0]);
    const { revision } = done(consolidate(s, exp, t.gid, t.B, never, "me"));
    expect(clone(revision.closedGroup)).toEqual(before);
    expect(revision.closedGroup.alternatives).toHaveLength(2);
    expect(revision.closedGroup.scope).toEqual(before.scope);
    expect(revision.closedGroup.alternatives.find(a => a.id === t.B)!.name).toBe("Ponte alto");
    expect(revision.closedGroup.alternatives.find(a => a.id === t.B)!.frozen).toEqual({ bars: [s.bars[3].id], sections: ["Strofa"] });
    t = { ...t, exp };
  });
  it("an overlapping group is kept and marked olderOriginal, its result unchanged", () => {
    const s = make();
    const a = setup(s, 2, 6, [cellOp(s, 3, 7)]);
    // secondo gruppo su 5..9: la bar 5 cade anche nel primo? no, qui le due scope si sovrappongono sulla 5..6
    let exp = createGroup(a.exp, s, rng(s, 5, 9), "Coda");
    const gid2 = exp.groups[1].id, mk = createAlternative(exp, s, gid2); exp = mk.exp;
    exp = { groups: exp.groups.map(g => (g.id === gid2 ? { ...g, alternatives: g.alternatives.map(x => ({ ...x, changes: [cellOp(s, 8, 4)] })) } : g)) };
    // l'alternativa consolidata tocca la battuta 5, dentro la scope del secondo gruppo
    exp = { groups: exp.groups.map(g => (g.id === a.gid ? { ...g, alternatives: g.alternatives.map(x => (x.id === a.B ? { ...x, changes: [cellOp(s, 5, 9)] } : x)) } : g)) };
    const g2before = exp.groups[1], resultBefore = clone(g2before.alternatives[0].changes);
    const r = done(consolidate(s, exp, a.gid, a.B, never, "me"));
    expect(r.exp.groups).toHaveLength(1);
    expect(r.exp.groups[0].id).toBe(gid2);
    expect(r.exp.groups[0].olderOriginal).toBe(true);
    expect(r.exp.groups[0].alternatives[0].changes).toEqual(resultBefore);
    expect(r.exp.groups[0].base).toBe(g2before.base);
    expect(fret(r.original, 5)).toBe(9);
  });
  it("a group the consolidation does not touch is not marked", () => {
    const s = make(), t = setup(s, 2, 5, [cellOp(s, 3, 7)]);
    const exp = createGroup(t.exp, s, rng(s, 8, 10));
    const r = done(consolidate(s, exp, t.gid, t.B, never, "me"));
    expect(r.exp.groups[0].olderOriginal).toBeUndefined();
  });
  it("unresolved conflicts return the conflicts and change nothing", () => {
    const s = make(), t = setup(s, 2, 5, [cellOp(s, 3, 7)]);
    const current = clone(s); current.tracks[0].bars[3] = cell(4); // l'Originale è cambiato sulla stessa cella
    const exp = t.exp, snapshotOf = clone(exp);
    const r = consolidate(current, exp, t.gid, t.B, () => undefined, "me");
    expect("conflicts" in r && r.conflicts).toHaveLength(1);
    expect(clone(exp)).toEqual(snapshotOf); expect(fret(current, 3)).toBe(4);
  });
  it("resolved conflicts consolidate with the chosen side", () => {
    const s = make(), t = setup(s, 2, 5, [cellOp(s, 3, 7)]);
    const current = clone(s); current.tracks[0].bars[3] = cell(4);
    expect(fret(done(consolidate(current, t.exp, t.gid, t.B, () => "alternative", "me")).original, 3)).toBe(7);
    expect(fret(done(consolidate(current, t.exp, t.gid, t.B, () => "original", "me")).original, 3)).toBe(4);
  });
  it("frozen bars and sections of the consolidated alternative are frozen in the resulting Original", () => {
    const s = make(12);
    s.bars[2].section = "Strofa"; s.bars[6].section = "Ponte"; // due sezioni nominate
    const t = setup(s, 2, 5, [cellOp(s, 3, 7)]);
    const exp = freezeSections(freezeBars(t.exp, t.gid, t.B, [s.bars[3].id!], "owner"), t.gid, t.B, ["Strofa"], "owner");
    const r = done(consolidate(s, exp, t.gid, t.B, never, "me"));
    expect(r.original.bars[3].frozen).toBe(true);
    expect(r.original.bars[4].frozen).toBeUndefined();
    expect(r.original.bars[2].frozen).toBe(true); // la sezione "Strofa" si blocca sulla sua prima battuta
    expect(r.original.bars[6].frozen).toBeUndefined();
    // A non ha blocchi: consolidare A non congela nulla
    const a = done(consolidate(s, exp, t.gid, t.A, never, "me"));
    expect(a.original.bars.some(b => b.frozen)).toBe(false);
  });
});

describe("consolidate and undo", () => {
  let s: Song;
  beforeEach(() => {
    s = make(); st.song = s; st.undo = []; st.redo = []; st.anchor = null; st.structural = null; st.hint = "";
    resetExperiments(); refresh(true); markSaved();
  });
  it("one undo entry restores Original, groups and history exactly, even after other edits (Review Focus 5)", () => {
    let t = setup(ex.original, 2, 5, [cellOp(ex.original, 3, 7)]);
    t = { ...t, exp: freezeBars(renameAlternative(t.exp, t.gid, t.B, "Ponte"), t.gid, t.B, [ex.original.bars[3].id!], "owner") };
    runExperiment("Crea", o => ({ original: o, exp: setActive(t.exp, t.gid, t.B) }));
    refresh(true); // le celle scritte a mano non hanno identità: la vista le riceve qui, prima di fotografarla
    const origBefore = ex.original, expBefore = clone(ex.exp), expRef = ex.exp, viewBefore = clone(st.song), n = st.undo.length;
    expect(runExperiment("Consolida", (o, e) => done(consolidate(o, e, t.gid, t.B, never, "me")))).toBe(true);
    expect(st.undo.length).toBe(n + 1);
    expect(ex.exp.groups).toEqual([]); expect(ex.history).toHaveLength(1);
    expect(fret(ex.original, 3)).toBe(7);
    // altre modifiche dopo il consolidamento, poi si annulla tutto fino al consolidamento
    runExperiment("Altro", (o, e) => ({ original: o, exp: createGroup(e, o, rng(o, 8, 10), "Altro") }));
    undo();
    expect(ex.exp.groups.map(g => g.name)).toEqual([]);
    undo();
    expect(ex.history).toEqual([]);
    expect(ex.exp).toBe(expRef); expect(clone(ex.exp)).toEqual(expBefore);
    expect(ex.exp.groups[0].alternatives.find(a => a.id === t.B)!.name).toBe("Ponte");
    expect(ex.exp.groups[0].alternatives.find(a => a.id === t.B)!.frozen.bars).toEqual([ex.original.bars[3].id]);
    expect(ex.exp.groups[0].alternatives.map(a => a.label)).toEqual(["A", "B"]);
    expect(ex.original).toEqual(origBefore); expect(fret(ex.original, 3)).toBe(0);
    expect(clone(st.song)).toEqual(viewBefore);
    redo();
    expect(ex.exp.groups).toEqual([]); expect(ex.history).toHaveLength(1); expect(fret(ex.original, 3)).toBe(7);
  });
  it("a refused consolidation leaves state and undo untouched", () => {
    const t = setup(ex.original, 2, 5, [cellOp(ex.original, 3, 7)]);
    runExperiment("Crea", (o) => ({ original: o, exp: t.exp }));
    const e = ex.exp, n = st.undo.length;
    expect(runExperiment("Consolida", (o, x) => done(consolidate(o, x, t.gid, "xx", never, "me")))).toBe(false);
    expect(ex.exp).toBe(e); expect(st.undo.length).toBe(n); expect(ex.history).toEqual([]);
  });
});

describe("applyWithoutConsolidating", () => {
  it("changes only the active alternative and keeps the Original reference", () => {
    const s = make(), t = setup(s, 2, 5, [cellOp(s, 3, 7)]);
    const o1 = s;
    const e2 = applyWithoutConsolidating(t.exp, t.gid, t.A);
    expect(e2.groups[0].active).toBe(t.A);
    const { active: _a, ...rest } = e2.groups[0], { active: _b, ...restBefore } = t.exp.groups[0];
    expect(rest).toEqual(restBefore);
    // la funzione non riceve l'Originale: l'Originale non può cambiare
    expect(o1).toBe(s);
    expect(applyWithoutConsolidating(e2, t.gid, t.A)).toBe(e2);
  });
});
