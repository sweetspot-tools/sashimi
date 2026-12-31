import { beforeEach, describe, expect, it, vi } from "vitest";
vi.stubGlobal("localStorage", { setItem: () => {}, getItem: () => null });
import { bt, songOf } from "../fixtures";
import { Song } from "../model";
import { markSaved, refresh, resetExperiments, st, undo } from "../state";
import { ensureIds } from "../experiments/ids";
import { ex } from "../experiments/store";
import { resultOf as altResult } from "../experiments/lifecycle";
import { experimentsPort } from "./experiments-port";

const cell = (f: string) => [[bt(4, f), bt(4), bt(4), bt(4)]];
const make = (): Song => { const s = songOf(Array.from({ length: 2 }, () => Array.from({ length: 8 }, () => cell("1/0")))); ensureIds(s); return s; };
const edited = (s: Song, bar: number, track: number, f: number): Song => { const c = structuredClone(s); c.tracks[track].bars[bar][0][0].notes[0].f = f; return c; };
const fret = (s: Song, bar: number, track = 0) => s.tracks[track].bars[bar][0][0].notes[0].f;
beforeEach(() => {
  const s = make();
  st.song = s; st.undo = []; st.redo = []; st.anchor = null; st.structural = null; st.hint = ""; st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 0 };
  resetExperiments(); refresh(true); markSaved();
});

describe("experimentsPort", () => {
  it("lists no groups on a song without experiments", () => {
    expect(experimentsPort().groups()).toEqual([]);
  });
  it("saves a first alternative: a new group over the range, an alternative holding the result, the Original untouched", () => {
    const o = ex.original, result = edited(o, 2, 0, 7);
    const { label } = experimentsPort().save(null, { range: { from: 2, to: 3 }, tracks: [0] }, result, "Più acuto");
    expect(label).toBe("A");
    expect(ex.exp.groups).toHaveLength(1);
    const g = ex.exp.groups[0];
    expect(g.alternatives[0].name).toBe("Più acuto");
    expect(fret(altResult(ex.original, g, g.alternatives[0].id), 0)).toBe(7);
    expect(fret(ex.original, 2)).toBe(0);
    expect(fret(st.song, 2)).toBe(7);
    expect(experimentsPort().groups()).toEqual([{ id: g.id, scope: { from: 2, to: 3 }, tracks: [0], alternatives: [{ label: "A", name: "Più acuto" }] }]);
  });
  it("a second proposal on the same group becomes a new alternative based on the first", () => {
    const o = ex.original;
    const first = experimentsPort().save(null, { range: { from: 2, to: 3 }, tracks: [0] }, edited(o, 2, 0, 7), "Uno");
    const g = ex.exp.groups[0].id;
    const again = experimentsPort().save(g, { range: { from: 2, to: 3 }, tracks: [0] }, edited(edited(o, 2, 0, 7), 3, 0, 9), "Due", first.label);
    expect(again.label).toBe("B");
    const grp = ex.exp.groups[0], b = grp.alternatives[1];
    expect(b.source).toBe(grp.alternatives[0].id);
    const view = altResult(ex.original, grp, b.id);
    expect([fret(view, 0), fret(view, 1)]).toEqual([7, 9]);
  });
  it("a range wider than the group extends it", () => {
    const o = ex.original;
    experimentsPort().save(null, { range: { from: 2, to: 3 }, tracks: [0] }, edited(o, 2, 0, 7), "Uno");
    const g = ex.exp.groups[0].id;
    experimentsPort().save(g, { range: { from: 2, to: 5 }, tracks: [0] }, edited(edited(o, 2, 0, 7), 5, 0, 4), "Due");
    expect(experimentsPort().groups()[0].scope).toEqual({ from: 2, to: 5 });
    const grp = ex.exp.groups[0];
    expect(fret(altResult(ex.original, grp, grp.alternatives[1].id), 3)).toBe(4);
  });
  it("is one undoable step", () => {
    const o = ex.original;
    experimentsPort().save(null, { range: { from: 1, to: 1 }, tracks: [0, 1] }, edited(o, 1, 1, 3), "x");
    expect(st.undo).toHaveLength(1);
    expect(st.undo[0].label).toBe("Assistente: alternativa");
    undo();
    expect(ex.exp.groups).toEqual([]);
  });
  it("the selected tracks decide the scope tracks, all of them means all", () => {
    const o = ex.original;
    experimentsPort().save(null, { range: { from: 0, to: 0 }, tracks: [1] }, edited(o, 0, 1, 3), "a");
    expect(ex.exp.groups[0].scope.tracks).toEqual([o.tracks[1].id]);
    expect(ex.exp.groups[0].scope.kind).toBe("tracks-range");
    experimentsPort().save(null, { range: { from: 4, to: 4 }, tracks: [0, 1] }, edited(o, 4, 0, 3), "b");
    expect(ex.exp.groups[1].scope.tracks).toBe("all");
    expect(ex.exp.groups[1].scope.kind).toBe("measures");
  });
  it("a track that is not in the song yet cannot be saved in an alternative", () => {
    expect(() => experimentsPort().save(null, { range: { from: 0, to: 0 }, tracks: [2] }, ex.original, "x")).toThrow(/traccia nuova/);
    expect(ex.exp.groups).toEqual([]);
    expect(st.undo).toHaveLength(0);
  });
  it("a base that does not exist and a group that is gone are refused without changing anything", () => {
    const o = ex.original;
    experimentsPort().save(null, { range: { from: 2, to: 3 }, tracks: [0] }, edited(o, 2, 0, 7), "Uno");
    const g = ex.exp.groups[0].id, before = ex.exp;
    expect(() => experimentsPort().save(g, { range: { from: 2, to: 3 }, tracks: [0] }, o, "x", "Z")).toThrow(/partenza/);
    expect(() => experimentsPort().save("nope", { range: { from: 2, to: 3 }, tracks: [0] }, o, "x")).toThrow(/non esiste/);
    expect(ex.exp).toBe(before);
  });
  it("a range outside the song is refused", () => {
    expect(() => experimentsPort().save(null, { range: { from: 6, to: 9 }, tracks: [0] }, ex.original, "x")).toThrow(/ambito/);
    expect(() => experimentsPort().save(null, { range: { from: 3, to: 2 }, tracks: [0] }, ex.original, "x")).toThrow(/ambito/);
  });
  it("a nameless proposal still gets a label", () => {
    const { label } = experimentsPort().save(null, { range: { from: 0, to: 0 }, tracks: [0] }, edited(ex.original, 0, 0, 2), "  ");
    expect(label).toBe("A");
    expect(ex.exp.groups[0].alternatives[0].name).toBeUndefined();
  });
  it("refuses to save when the bars the proposal was made on are no longer where they were", () => {
    const o = ex.original, was = structuredClone(o);
    was.bars.splice(0, 0, { ...structuredClone(was.bars[0]), id: "other" }); // com'era il brano quando è nata la proposta: una battuta in più davanti
    expect(() => experimentsPort().save(null, { range: { from: 2, to: 3 }, tracks: [0] }, edited(o, 2, 0, 7), "x", undefined, was)).toThrow(/cambiato dopo la proposta/);
    expect(ex.exp.groups).toEqual([]);
    expect(experimentsPort().save(null, { range: { from: 2, to: 3 }, tracks: [0] }, edited(o, 2, 0, 7), "x", undefined, structuredClone(o)).label).toBe("A");
  });
  it("a new track is still reported as such, not as a moved song", () => {
    const o = ex.original;
    expect(() => experimentsPort().save(null, { range: { from: 2, to: 3 }, tracks: [0, 2] }, edited(o, 2, 0, 7), "x", undefined, structuredClone(o))).toThrow(/traccia nuova/);
  });
});
