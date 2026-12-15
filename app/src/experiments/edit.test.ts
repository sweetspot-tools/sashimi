import { beforeEach, describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song } from "../model";
import { deleteBar, edit, markSaved, onAsk, redo, refresh, resetExperiments, setFret, st, undo } from "../state";
import { ensureIds } from "./ids";
import { createAlternative, createGroup } from "./lifecycle";
import { ex, runExperiment } from "./store";
import type { Scope } from "./types";

const cell = (): Beat[][] => [[bt(4, "1/0"), bt(4), bt(4), bt(4)]];
const make = (): Song => { const s = songOf(Array.from({ length: 2 }, () => Array.from({ length: 10 }, () => cell()))); ensureIds(s); return s; };
const fret = (s: Song, bar: number, track = 0) => s.tracks[track].bars[bar][0][0].notes[0].f;
const at = (bar: number, track = 0) => Object.assign(st.cur, { bar, beat: 0, voice: 0, track, s: 0 });
const rng = (s: Song, a: number, b: number, tracks: Scope["tracks"] = "all"): Scope => ({ kind: "measures", fromBar: s.bars[a].id!, toBar: s.bars[b].id!, tracks });
function start(scope: (s: Song) => Scope) {
  const s = make();
  st.song = s; st.undo = []; st.redo = []; st.anchor = null; st.structural = null; st.hint = ""; st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 0 };
  resetExperiments(); refresh(true); markSaved();
  runExperiment("Crea esperimento", (o, e) => { const g = createGroup(e, o, scope(o)); return { original: o, exp: createAlternative(g, o, g.groups[0].id).exp }; });
  st.undo = []; st.redo = [];
}
let asked: { title: string; text: string; yes: () => void }[];
beforeEach(() => { asked = []; onAsk((title, text, _ok, yes) => asked.push({ title, text, yes })); });

describe("edit with an active experiment", () => {
  it("an edit inside the scope changes the alternative; the Original, the saved state and the other cells stay", () => {
    start(o => rng(o, 2, 4));
    const orig = ex.original, first = ex.exp.groups[0].alternatives[0];
    at(3); setFret(7);
    expect(fret(st.song, 3)).toBe(7);
    expect(ex.original).toBe(orig); expect(fret(ex.original, 3)).toBe(0);
    expect(ex.exp.groups[0].alternatives[0].changes).toHaveLength(1); expect(first.changes).toHaveLength(0);
    expect(st.undo).toHaveLength(1);
    undo();
    expect(fret(st.song, 3)).toBe(0); expect(ex.exp.groups[0].alternatives[0].changes).toHaveLength(0);
    redo();
    expect(fret(st.song, 3)).toBe(7); expect(ex.exp.groups[0].alternatives[0].changes).toHaveLength(1); expect(fret(ex.original, 3)).toBe(0);
  });
  it("an edit outside every scope changes the Original", () => {
    start(o => rng(o, 2, 4));
    const groups = ex.exp;
    at(7); setFret(5);
    expect(fret(st.song, 7)).toBe(5); expect(fret(ex.original, 7)).toBe(5);
    expect(ex.exp).toBe(groups);
    expect(st.dirty).toBe(true);
    undo();
    expect(fret(ex.original, 7)).toBe(0); expect(fret(st.song, 7)).toBe(0);
  });
  it("a structural edit that needs a wider scope asks first and changes nothing until accepted", () => {
    start(o => rng(o, 2, 4, [o.tracks[0].id]));
    const before = JSON.stringify([st.song, ex.exp]);
    at(3); deleteBar();
    expect(asked).toHaveLength(1); expect(asked[0].title).toContain("Estendi");
    expect(JSON.stringify([st.song, ex.exp])).toBe(before); expect(st.undo).toHaveLength(0);
    asked[0].yes();
    expect(st.song.bars).toHaveLength(9); for (const t of st.song.tracks) expect(t.bars).toHaveLength(9);
    expect(ex.original.bars).toHaveLength(10);
    expect(ex.exp.groups[0].scope.tracks).toBe("all");
    expect(st.undo).toHaveLength(1);
    undo();
    expect(st.song.bars).toHaveLength(10); expect(ex.exp.groups[0].scope.tracks).toEqual([ex.original.tracks[0].id]);
  });
  it("a structural edit in a scope over every track needs no question and stays an alternative's change", () => {
    start(o => rng(o, 2, 5));
    at(3); deleteBar();
    expect(asked).toHaveLength(0);
    expect(st.song.bars).toHaveLength(9); expect(ex.original.bars).toHaveLength(10);
    expect(ex.exp.groups[0].alternatives[0].changes.map(o => o.op)).toContain("deleteBar");
  });
  it("a refused edit leaves song, groups and undo exactly as they were, with the reason in the hint", () => {
    start(o => rng(o, 2, 4));
    // un secondo gruppo attivo modifica una cella della battuta 3: cancellare quella battuta dal primo gruppo non è compatibile
    runExperiment("Secondo", (o, e) => { const g = createGroup(e, o, rng(o, 2, 6)); return { original: o, exp: g }; });
    const second = ex.exp.groups[1].id;
    runExperiment("Alternativa", (o, e) => { const r = createAlternative(e, o, second); r.exp.groups[1].alternatives[0].changes = [{ op: "cell", bar: o.bars[3].id!, track: o.tracks[1].id, cell: cell() }]; return { original: o, exp: r.exp }; });
    st.undo = []; refresh(true); // le celle scritte a mano non hanno identità: la vista le riceve qui
    const keep = JSON.stringify([st.song, ex.exp]);
    at(3); deleteBar();
    expect(st.hint).toMatch(/più esperimenti attivi/);
    expect(JSON.stringify([st.song, ex.exp])).toBe(keep); expect(st.undo).toHaveLength(0);
  });
  it("copying a bar keeps the identity of the original and gives the copy a new one", () => {
    start(o => rng(o, 2, 4));
    const ids = st.song.bars.map(b => b.id);
    edit("Duplica", () => { st.song.bars.splice(2, 0, { ...st.song.bars[2] }); st.song.tracks.forEach(t => t.bars.splice(2, 0, t.bars[2])); });
    expect(st.song.bars).toHaveLength(11); expect(ex.original.bars).toHaveLength(11);
    expect(st.song.bars.map(b => b.id).filter(id => ids.includes(id))).toHaveLength(10);
    expect(st.song.bars[3].id).toBe(ids[2]); // l'originale, spostato avanti, tiene la sua identità
    expect(new Set(st.song.bars.map(b => b.id)).size).toBe(st.song.bars.length);
  });
});
