import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song } from "../model";
import { ChangeError, apply, changeSize, diff } from "./changes";
import { ensureIds } from "./ids";
import type { Op, Scope } from "./types";

const cell = (f = 0): Beat[][] => [[bt(4, `1/${f}`), bt(4), bt(4), bt(4)]];
const make = (tracks = 2, bars = 10): Song => {
  const s = songOf(Array.from({ length: tracks }, () => Array.from({ length: bars }, () => cell())));
  ensureIds(s);
  return s;
};
const clone = (s: Song): Song => JSON.parse(JSON.stringify(s));
const whole = (s: Song): Scope => ({ kind: "song", fromBar: s.bars[0].id!, toBar: s.bars[s.bars.length - 1].id!, tracks: "all" });
const fret = (s: Song, t: number, b: number, f: number) => { s.tracks[t].bars[b][0][0].notes[0].f = f; };

describe("change sets", () => {
  it("apply(base, diff(base, result)) equals result", () => {
    const base = make(), r = clone(base);
    fret(r, 0, 5, 7); r.bars[8].tempo = 90; r.tracks[1].volume = 50;
    const c = diff(base, r, whole(base));
    expect(apply(base, c)).toEqual(r);
  });
  it("diff is deterministic: same input twice gives identical JSON", () => {
    const base = make(), r = clone(base);
    fret(r, 1, 3, 4); fret(r, 0, 3, 2); r.bars[2].key = 1;
    expect(JSON.stringify(diff(base, r, whole(base)))).toBe(JSON.stringify(diff(base, r, whole(base))));
  });
  it("an identical result gives no changes", () => { const b = make(); expect(diff(b, clone(b), whole(b))).toEqual([]); });
  it("one edited note stores one cell, not the song", () => {
    const base = make(4, 40), r = clone(base); // 160 celle: con meno di 50 celle una cella sola supera già un cinquantesimo del brano
    fret(r, 0, 5, 7);
    const c = diff(base, r, whole(base));
    expect(c.length).toBe(1);
    expect(c[0]).toMatchObject({ op: "cell", bar: base.bars[5].id, track: base.tracks[0].id });
    expect(changeSize(c)).toBeLessThan(JSON.stringify(base).length / 50);
  });
  it("a removed field is a null in the patch and is removed again on apply", () => {
    const base = make(), r = clone(base);
    delete r.bars[0].tempo;
    const c = diff(base, r, whole(base));
    expect(c).toEqual([{ op: "barProps", bar: base.bars[0].id, patch: { tempo: null } }]);
    expect(apply(base, c).bars[0].tempo).toBeUndefined();
  });
  it("insertBar then deleteBar round trips and keeps other tracks in sync", () => {
    const base = make(3, 6), r = clone(base);
    r.bars.splice(3, 0, { id: "nuova", ts: [3, 4], key: 0 });
    r.tracks.forEach(t => t.bars.splice(3, 0, [[bt(4, "1/9"), bt(4), bt(4)]]));
    const id = r.bars[1].id!;
    const at = r.bars.findIndex(b => b.id === id);
    r.bars.splice(at, 1); r.tracks.forEach(t => t.bars.splice(at, 1));
    const out = apply(base, diff(base, r, whole(base)));
    expect(out).toEqual(r);
    for (const t of out.tracks) expect(t.bars.length).toBe(out.bars.length);
  });
  it("a bar inserted after another inserted bar keeps their order", () => {
    const base = make(2, 4), r = clone(base);
    for (const [i, id] of [[1, "x1"], [2, "x2"]] as const) {
      r.bars.splice(i, 0, { id, ts: [4, 4], key: 0 });
      r.tracks.forEach(t => t.bars.splice(i, 0, cell()));
    }
    expect(apply(base, diff(base, r, whole(base)))).toEqual(r);
  });
  it("apply does not modify the base and shares nothing with it", () => {
    const base = make(), before = JSON.stringify(base), r = clone(base);
    fret(r, 0, 1, 3);
    const out = apply(base, diff(base, r, whole(base)));
    expect(JSON.stringify(base)).toBe(before);
    out.tracks[1].bars[2][0][0].notes[0].f = 99;
    expect(JSON.stringify(base)).toBe(before);
  });
  it("changes outside the scope are not recorded", () => {
    const base = make(3, 10), r = clone(base);
    fret(r, 0, 2, 5); fret(r, 0, 8, 5); fret(r, 2, 2, 5);
    const scope: Scope = { kind: "tracks-range", fromBar: base.bars[1].id!, toBar: base.bars[4].id!, tracks: [base.tracks[0].id] };
    const c = diff(base, r, scope);
    expect(c).toEqual([{ op: "cell", bar: base.bars[2].id, track: base.tracks[0].id, cell: r.tracks[0].bars[2] }]);
  });
  it("apply throws ChangeError for an op naming an unknown bar or track", () => {
    const base = make();
    const t = base.tracks[0].id;
    const ops: Op[] = [
      { op: "cell", bar: "zz", track: t, cell: cell() }, { op: "cell", bar: base.bars[0].id!, track: "zz", cell: cell() },
      { op: "barProps", bar: "zz", patch: {} }, { op: "trackProps", track: "zz", patch: {} }, { op: "deleteBar", bar: "zz" },
      { op: "insertBar", after: "zz", bar: { id: "n", ts: [4, 4], key: 0 }, cells: {} },
    ];
    for (const o of ops) expect(() => apply(base, [o])).toThrow(ChangeError);
  });
  it("apply refuses an insert that leaves a track out of step or reuses an id", () => {
    const base = make();
    const one = { [base.tracks[0].id]: cell() };
    expect(() => apply(base, [{ op: "insertBar", after: null, bar: { id: "n", ts: [4, 4], key: 0 }, cells: one }])).toThrow(ChangeError);
    const all = Object.fromEntries(base.tracks.map(t => [t.id, cell()]));
    expect(() => apply(base, [{ op: "insertBar", after: null, bar: { id: base.bars[0].id!, ts: [4, 4], key: 0 }, cells: all }])).toThrow(ChangeError);
  });
  it("lenient apply skips ops whose ids the song no longer has and fills tracks the insert never saw", () => {
    const base = make(), t0 = base.tracks[0].id;
    const ghost: Op[] = [{ op: "cell", bar: "zz", track: t0, cell: cell(5) }, { op: "deleteBar", bar: "zz" }, { op: "barProps", bar: "zz", patch: { tempo: 9 } },
      { op: "insertBar", after: "zz", bar: { id: "n0", ts: [4, 4], key: 0 }, cells: {} }, { op: "cell", bar: base.bars[1].id!, track: t0, cell: cell(5) }];
    const out = apply(base, ghost, true);
    expect(out.bars.length).toBe(base.bars.length);
    expect(out.tracks[0].bars[1][0][0].notes[0].f).toBe(5);
    const ins: Op = { op: "insertBar", after: base.bars[0].id!, bar: { id: "n1", ts: [4, 4], key: 0 }, cells: { [t0]: cell(2), gone: cell(3) } };
    const two = apply(base, [ins], true);
    expect(two.bars[1].id).toBe("n1");
    expect(two.tracks[0].bars[1][0][0].notes[0].f).toBe(2);
    expect(two.tracks[1].bars[1]).toEqual([[]]);
    expect(() => apply(base, ghost)).toThrow(ChangeError);
  });
  it("with `whole` bars inserted at the very start or end of the scope are recorded, otherwise they are outside it", () => {
    const base = make(2, 4), r = clone(base);
    for (const [i, id] of [[0, "p"], [5, "q"]] as const) { r.bars.splice(i, 0, { id, ts: [4, 4], key: 0 }); r.tracks.forEach(t => t.bars.splice(i, 0, cell())); }
    expect(diff(base, r, whole(base))).toEqual([]);
    const c = diff(base, r, whole(base), true);
    expect(c.map(o => o.op)).toEqual(["insertBar", "insertBar"]);
    expect(apply(base, c)).toEqual(r);
  });
  it("diff refuses a scope whose bars are not in the base", () => {
    const base = make();
    expect(() => diff(base, clone(base), { kind: "range", fromBar: "zz", toBar: base.bars[1].id!, tracks: "all" })).toThrow(ChangeError);
  });
  it("size grows linearly: 1, 10, 100 edited cells", () => {
    const base = make(4, 40), sizes: number[] = [];
    for (const n of [1, 10, 100]) {
      const r = clone(base);
      for (let k = 0; k < n; k++) fret(r, k % 4, Math.floor(k / 4), 7);
      const c = diff(base, r, whole(base));
      expect(c.length).toBe(n);
      sizes.push(changeSize(c));
    }
    console.log("change-set sizes (bytes) for 1, 10, 100 cells:", sizes, "song:", JSON.stringify(base).length);
    expect(sizes[1] / sizes[0]).toBeLessThan(1.2 * 10);
    expect(sizes[2] / sizes[0]).toBeLessThan(1.2 * 100);
  });
});
