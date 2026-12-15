import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song } from "../model";
import { ensureIds } from "./ids";
import { createAlternative, createGroup, baseSong, resultOf } from "./lifecycle";
import { originalChanged, threeWay, updateFromOriginal } from "./merge";
import type { Experiments, Op, Scope } from "./types";

const cell = (f = 0): Beat[][] => [[bt(4, `1/${f}`), bt(4), bt(4), bt(4)]];
const make = (n = 12): Song => { const s = songOf(Array.from({ length: 2 }, () => Array.from({ length: n }, () => cell()))); ensureIds(s); return s; };
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const rng = (s: Song, a: number, b: number): Scope => ({ kind: "measures", fromBar: s.bars[a].id!, toBar: s.bars[b].id!, tracks: "all" });
const cellOp = (s: Song, bar: number, track: number, f: number): Op => ({ op: "cell", bar: s.bars[bar].id!, track: s.tracks[track].id, cell: cell(f) });
const fret = (s: Song, bar: string, track = 0) => s.tracks[track].bars[s.bars.findIndex(b => b.id === bar)][0][0].notes[0].f;
/** originale s, gruppo sull'intervallo, alternativa A con le modifiche date */
function setup(s: Song, a: number, b: number, changes: Op[]) {
  const g = createGroup({ groups: [] }, s, rng(s, a, b)), gid = g.groups[0].id, r = createAlternative(g, s, gid);
  r.exp.groups[0].alternatives[0].changes = changes;
  return { exp: r.exp, gid, alt: r.id, group: r.exp.groups[0] };
}
/** base, risultato dell'alternativa e Originale corrente, già modificato dalla funzione */
function trio(s: Song, changes: Op[], theirs: (cur: Song) => void, a = 2, b = 6) {
  const { exp, gid, alt, group } = setup(s, a, b, changes), current = clone(s);
  theirs(current);
  return { exp, gid, alt, group, current, base: baseSong(s, group), result: resultOf(s, group, alt), scope: group.scope };
}

describe("threeWay", () => {
  it("non-overlapping edits merge without conflict", () => {
    const s = make(), t = trio(s, [cellOp(s, 3, 0, 5)], c => { c.tracks[0].bars[5][0][0].notes[0].f = 7; });
    const r = threeWay(t.base, t.result, t.current, t.scope);
    expect(r.conflicts).toEqual([]); expect(r.replaced).toEqual([]);
    expect(fret(r.merged, s.bars[3].id!)).toBe(5); expect(fret(r.merged, s.bars[5].id!)).toBe(7);
  });
  it("the same cell edited on both sides conflicts and is never chosen automatically", () => {
    const s = make(), t = trio(s, [cellOp(s, 3, 0, 5)], c => { c.tracks[0].bars[3][0][0].notes[0].f = 7; });
    const r = threeWay(t.base, t.result, t.current, t.scope);
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0]).toMatchObject({ kind: "cell", bar: s.bars[3].id, track: s.tracks[0].id });
    expect((r.conflicts[0].ours as Beat[][])[0][0].notes[0].f).toBe(5); expect((r.conflicts[0].theirs as Beat[][])[0][0].notes[0].f).toBe(7);
    expect((r.conflicts[0].base as Beat[][])[0][0].notes[0].f).toBe(0);
    expect(fret(r.merged, s.bars[3].id!)).toBe(7); // la parte dell'Originale resta com'è finché non si sceglie
    expect(r.replaced).toHaveLength(1);
  });
  it("the same value on both sides is agreement, not a conflict", () => {
    const s = make(), t = trio(s, [cellOp(s, 3, 0, 5)], c => { c.tracks[0].bars[3] = cell(5); });
    const r = threeWay(t.base, t.result, t.current, t.scope);
    expect(r.conflicts).toEqual([]); expect(fret(r.merged, s.bars[3].id!)).toBe(5);
  });
  it("different fields of the same bar merge, the same field conflicts", () => {
    const s = make(), changes: Op[] = [{ op: "barProps", bar: s.bars[3].id!, patch: { tempo: 90 } }];
    const t = trio(s, changes, c => { c.bars[3].key = 2; });
    const r = threeWay(t.base, t.result, t.current, t.scope);
    expect(r.conflicts).toEqual([]); expect(r.merged.bars[3]).toMatchObject({ tempo: 90, key: 2 });
    const u = trio(s, changes, c => { c.bars[3].tempo = 70; });
    const w = threeWay(u.base, u.result, u.current, u.scope);
    expect(w.conflicts).toHaveLength(1); expect(w.conflicts[0]).toMatchObject({ kind: "barProps", bar: s.bars[3].id });
    expect(w.merged.bars[3].tempo).toBe(70);
  });
  it("Original deleted a bar the alternative edited: structure conflict", () => {
    const s = make(), t = trio(s, [cellOp(s, 3, 0, 5)], c => { c.bars.splice(3, 1); c.tracks.forEach(x => x.bars.splice(3, 1)); });
    const r = threeWay(t.base, t.result, t.current, t.scope);
    expect(r.conflicts).toHaveLength(1); expect(r.conflicts[0]).toMatchObject({ kind: "structure", bar: s.bars[3].id });
    expect(r.merged.bars).toHaveLength(11);
  });
  it("the alternative deleted a bar the Original edited: structure conflict", () => {
    const s = make(), t = trio(s, [{ op: "deleteBar", bar: s.bars[3].id! }], c => { c.tracks[0].bars[3][0][0].notes[0].f = 7; });
    const r = threeWay(t.base, t.result, t.current, t.scope);
    expect(r.conflicts).toHaveLength(1); expect(r.conflicts[0].kind).toBe("structure");
    expect(r.merged.bars).toHaveLength(12);
  });
  it("a new meter on one side and a cell edit on the other conflict", () => {
    const s = make(), t = trio(s, [{ op: "barProps", bar: s.bars[3].id!, patch: { ts: [3, 4] } }], c => { c.tracks[1].bars[3][0][0].notes[0].f = 7; });
    expect(threeWay(t.base, t.result, t.current, t.scope).conflicts.map(c => c.kind)).toEqual(["structure"]);
  });
  it("Original inserted a bar before the scope: merged keeps it and the edit lands on the right bar by id", () => {
    const s = make(), t = trio(s, [cellOp(s, 3, 0, 5)], c => { c.bars.unshift({ id: "nuova", ts: [4, 4], key: 0 }); c.tracks.forEach(x => x.bars.unshift(cell(9))); });
    const r = threeWay(t.base, t.result, t.current, t.scope);
    expect(r.conflicts).toEqual([]);
    expect(r.merged.bars).toHaveLength(13); expect(r.merged.bars[0].id).toBe("nuova");
    expect(fret(r.merged, s.bars[3].id!)).toBe(5); expect(r.merged.bars[4].id).toBe(s.bars[3].id);
  });
  it("Original changes outside the scope are untouched and not reported", () => {
    const s = make(), t = trio(s, [cellOp(s, 3, 0, 5)], c => { c.tracks[0].bars[9][0][0].notes[0].f = 7; });
    const r = threeWay(t.base, t.result, t.current, t.scope);
    expect(r.conflicts).toEqual([]); expect(fret(r.merged, s.bars[9].id!)).toBe(7);
  });
  it("a resolver decides each conflict: 'alternative' applies the op, 'original' drops it", () => {
    const s = make(), t = trio(s, [cellOp(s, 3, 0, 5), cellOp(s, 4, 0, 6)], c => { c.tracks[0].bars[3][0][0].notes[0].f = 7; c.tracks[0].bars[4][0][0].notes[0].f = 8; });
    const r = threeWay(t.base, t.result, t.current, t.scope, c => (c.bar === s.bars[3].id ? "alternative" : "original"));
    expect(fret(r.merged, s.bars[3].id!)).toBe(5); expect(fret(r.merged, s.bars[4].id!)).toBe(8);
  });
  it("choosing the alternative for a bar the Original deleted brings the bar back", () => {
    const s = make(), t = trio(s, [cellOp(s, 3, 0, 5)], c => { c.bars.splice(3, 1); c.tracks.forEach(x => x.bars.splice(3, 1)); });
    const r = threeWay(t.base, t.result, t.current, t.scope, () => "alternative");
    expect(r.merged.bars).toHaveLength(12); expect(r.merged.bars[3].id).toBe(s.bars[3].id); expect(fret(r.merged, s.bars[3].id!)).toBe(5);
    for (const x of r.merged.tracks) expect(x.bars).toHaveLength(12);
  });
  it("does not modify its inputs", () => {
    const s = make(), t = trio(s, [cellOp(s, 3, 0, 5)], c => { c.tracks[0].bars[3][0][0].notes[0].f = 7; });
    const keep = JSON.stringify([t.base, t.result, t.current]);
    threeWay(t.base, t.result, t.current, t.scope, () => "alternative");
    expect(JSON.stringify([t.base, t.result, t.current])).toBe(keep);
  });
  it("a three-way over 200 bars takes under 50 ms", () => {
    const s = make(200), changes = Array.from({ length: 20 }, (_, i) => cellOp(s, 10 + i * 7, i % 2, 5));
    const t = trio(s, changes, c => { for (let i = 0; i < 20; i++) c.tracks[(i + 1) % 2].bars[13 + i * 7][0][0].notes[0].f = 7; }, 0, 199);
    const t0 = performance.now();
    const r = threeWay(t.base, t.result, t.current, t.scope);
    const ms = performance.now() - t0;
    expect(r.conflicts).toEqual([]); expect(ms).toBeLessThan(50);
  });
});

describe("originalChanged", () => {
  it("is true only when the Original changed inside the scope since the base", () => {
    const s = make(), { group } = setup(s, 2, 6, []);
    expect(originalChanged(s, group)).toBe(false);
    const out = clone(s); out.tracks[0].bars[9][0][0].notes[0].f = 7;
    expect(originalChanged(out, group)).toBe(false);
    out.tracks[0].bars[3][0][0].notes[0].f = 7;
    expect(originalChanged(out, group)).toBe(true);
  });
});

describe("updateFromOriginal", () => {
  const sample = () => { const s = make(), t = trio(s, [cellOp(s, 3, 0, 5)], c => { c.tracks[0].bars[3][0][0].notes[0].f = 7; c.tracks[1].bars[5][0][0].notes[0].f = 8; }); return { s, t }; };
  it("returns the conflicts and touches nothing when no resolver is given", () => {
    const { t } = sample(), keep = JSON.stringify(t.exp);
    const r = updateFromOriginal(t.exp, t.current, t.gid, t.alt);
    expect("conflicts" in r && r.conflicts).toHaveLength(1);
    expect(JSON.stringify(t.exp)).toBe(keep);
  });
  it("with no conflict it applies at once", () => {
    const s = make(), t = trio(s, [cellOp(s, 3, 0, 5)], c => { c.tracks[1].bars[5][0][0].notes[0].f = 8; });
    const r = updateFromOriginal(t.exp, t.current, t.gid, t.alt);
    expect("groups" in r).toBe(true);
    if ("groups" in r) expect(fret(resultOf(t.current, r.groups[0], t.alt), s.bars[5].id!, 1)).toBe(8);
  });
  it("after the update the alternative holds the Original's changes and its own, and a newer base revision", () => {
    const { s, t } = sample(), r = updateFromOriginal(t.exp, t.current, t.gid, t.alt, () => "alternative") as Experiments;
    const g = r.groups[0], now = resultOf(t.current, g, t.alt);
    expect(fret(now, s.bars[3].id!)).toBe(5); expect(fret(now, s.bars[5].id!, 1)).toBe(8);
    expect(g.alternatives[0].baseRevision).not.toBe(t.group.alternatives[0].baseRevision);
    expect(g.alternatives[0].baseRevision).toBe("r2");
    expect(g.base).toBe(t.group.base); // la base del gruppo non si sposta: le altre alternative non cambiano
  });
  it("choosing the Original for a conflict drops the alternative's own op", () => {
    const { s, t } = sample(), r = updateFromOriginal(t.exp, t.current, t.gid, t.alt, () => "original") as Experiments;
    expect(fret(resultOf(t.current, r.groups[0], t.alt), s.bars[3].id!)).toBe(7);
  });
  it("other alternatives of the group are untouched", () => {
    const { t, s } = sample(), second = createAlternative(t.exp, s, t.gid, "original"), keep = JSON.stringify(second.exp.groups[0].alternatives[1]);
    const r = updateFromOriginal(second.exp, t.current, t.gid, t.alt, () => "alternative") as Experiments;
    expect(JSON.stringify(r.groups[0].alternatives[1])).toBe(keep);
  });
  it("unknown group or alternative is an error", () => {
    const { t } = sample();
    expect(() => updateFromOriginal(t.exp, t.current, "zz", t.alt)).toThrow();
    expect(() => updateFromOriginal(t.exp, t.current, t.gid, "zz")).toThrow();
  });
});

