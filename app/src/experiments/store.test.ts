import { beforeEach, describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song } from "../model";
import { edit, markSaved, redo, refresh, resetExperiments, setFret, snap, st, undo } from "../state";
import { ensureIds } from "./ids";
import { createAlternative, createGroup, setActive } from "./lifecycle";
import { ex, runExperiment, workingSong } from "./store";
import type { Experiments, Scope } from "./types";

const cell = (): Beat[][] => [[bt(4, "1/0"), bt(4), bt(4), bt(4)]];
const make = (): Song => { const s = songOf(Array.from({ length: 2 }, () => Array.from({ length: 8 }, () => cell()))); ensureIds(s); return s; };
const rng = (s: Song, a: number, b: number): Scope => ({ kind: "measures", fromBar: s.bars[a].id!, toBar: s.bars[b].id!, tracks: "all" });
const fretAt = (s: Song, bar: number) => s.tracks[0].bars[bar][0][0].notes[0].f;
const reset = (s: Song) => {
  st.song = s; st.undo = []; st.redo = []; st.anchor = null; st.structural = null; st.hint = ""; st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 };
  resetExperiments(); refresh(true); markSaved();
};
/** una alternativa A sulle battute 2..4 che cambia il tasto della battuta 3 */
const withAlt = (o: Song, e: Experiments) => {
  const g = createGroup(e, o, rng(o, 2, 4)), gid = g.groups.at(-1)!.id, r = createAlternative(g, o, gid);
  const alt = r.exp.groups.at(-1)!.alternatives[0];
  alt.changes = [{ op: "cell", bar: o.bars[3].id!, track: o.tracks[0].id, cell: [[bt(4, "1/9"), bt(4), bt(4), bt(4)]] }];
  return { exp: r.exp, gid, alt: r.id };
};
let s: Song;
beforeEach(() => { s = make(); reset(s); });

describe("experiment state", () => {
  it("with no groups the Original is the working song and the snapshot", () => {
    expect(ex.exp.groups).toEqual([]);
    expect(ex.original).toBe(snap);
    expect(workingSong()).toBe(ex.original);
  });
  it("runExperiment pushes one undo entry, and undo restores the original, the groups and the song", () => {
    const orig = ex.original, n = st.undo.length;
    expect(runExperiment("Crea esperimento", (o, e) => ({ original: o, exp: withAlt(o, e).exp }))).toBe(true);
    expect(st.undo.length).toBe(n + 1);
    expect(ex.exp.groups).toHaveLength(1);
    expect(fretAt(st.song, 3)).toBe(9); // st.song è la vista di lavoro
    expect(fretAt(ex.original, 3)).toBe(0); // l'Originale non è cambiato
    undo();
    expect(ex.exp.groups).toEqual([]); expect(fretAt(st.song, 3)).toBe(0); expect(ex.original).toBe(snap); expect(ex.original).toEqual(orig);
    redo();
    expect(ex.exp.groups).toHaveLength(1); expect(fretAt(st.song, 3)).toBe(9); expect(fretAt(ex.original, 3)).toBe(0);
  });
  it("a throwing fn leaves ex and the undo stack unchanged", () => {
    const o = ex.original, e = ex.exp, n = st.undo.length, rev = st.rev;
    expect(runExperiment("Rotta", () => { throw new Error("no"); })).toBe(false);
    expect(ex.original).toBe(o); expect(ex.exp).toBe(e); expect(st.undo.length).toBe(n); expect(st.rev).toBe(rev);
    expect(st.hint).toContain("no");
  });
  it("an incompatible combination is refused whole", () => {
    const first = withAlt(ex.original, ex.exp);
    runExperiment("Crea", o => ({ original: o, exp: first.exp }));
    const n = st.undo.length, e = ex.exp;
    // un secondo gruppo che modifica la stessa cella
    const second = withAlt(ex.original, ex.exp);
    expect(runExperiment("Crea in conflitto", () => ({ original: ex.original, exp: second.exp }))).toBe(false);
    expect(ex.exp).toBe(e); expect(st.undo.length).toBe(n); expect(fretAt(st.song, 3)).toBe(9);
  });
  it("switching the active alternative is undoable and not a musical edit", () => {
    const made = withAlt(ex.original, ex.exp);
    runExperiment("Crea esperimento", () => ({ original: ex.original, exp: made.exp }));
    markSaved();
    expect(st.dirty).toBe(false);
    expect(runExperiment("Cambia alternativa", (o, e) => ({ original: o, exp: setActive(e, made.gid, "original") }))).toBe(true);
    expect(st.undo.at(-1)!.label).toBe("Cambia alternativa");
    expect(fretAt(st.song, 3)).toBe(0); expect(ex.original).toBe(snap);
    expect(st.dirty).toBe(false);
    undo();
    expect(fretAt(st.song, 3)).toBe(9); expect(ex.exp.groups[0].active).toBe(made.alt);
  });
  it("creating a group makes the document dirty, even though the Original is the same", () => {
    markSaved();
    runExperiment("Crea esperimento", (o, e) => ({ original: o, exp: withAlt(o, e).exp }));
    expect(st.dirty).toBe(true);
    markSaved();
    expect(st.dirty).toBe(false);
  });
  it("workingSong returns the same reference until original or exp changes", () => {
    runExperiment("Crea", (o, e) => ({ original: o, exp: withAlt(o, e).exp }));
    const a = workingSong();
    expect(workingSong()).toBe(a);
    runExperiment("Cambia", (o, e) => ({ original: o, exp: setActive(e, e.groups[0].id, "original") }));
    expect(workingSong()).not.toBe(a);
  });
  it("a no-op does not push an undo entry", () => {
    const n = st.undo.length;
    expect(runExperiment("Niente", (o, e) => ({ original: o, exp: e }))).toBe(true);
    expect(st.undo.length).toBe(n);
  });
  it("undo entries made by ordinary edits carry the Original and the groups", () => {
    st.cur = { track: 0, bar: 1, voice: 0, beat: 0, s: 5 };
    edit("Prova", () => setFret(3));
    const e = st.undo.at(-1)!;
    expect(e.exp).toBe(ex.exp); expect(e.original).toBe(e.song);
    expect(ex.original).toBe(snap);
  });
  it("opening another document discards the groups", () => {
    runExperiment("Crea", (o, e) => ({ original: o, exp: withAlt(o, e).exp }));
    reset(make());
    expect(ex.exp.groups).toEqual([]); expect(ex.original).toBe(snap); expect(st.dirty).toBe(false);
  });
});
