// Prove dei difetti trovati dalla revisione finale del piano 002: ognuna fallisce prima della correzione.
import { beforeEach, describe, expect, it } from "vitest";
import { copyPayload } from "./clipboard";
import { bt, songOf, ticks } from "./fixtures";
import { Beat, Song, ensureIds } from "./model";
import { replaceWithPayload } from "./ops";
import { Selection } from "./selection";
import { copy, cut, deleteBar, deleteBeats, detachTracks, duplicateTrack, edit, editOnlyHere, freezeSection, paste, refresh, removeNote, selectStructural, setFret, st, typedSelection, undo, unfreezeSection } from "./state";

const reset = (song: Song) => {
  st.song = song; st.undo = []; st.redo = []; st.anchor = null; st.structural = null; st.clipboard = null; st.hint = "";
  st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 };
  refresh(true);
};
const at = (bar: number, beat = 0, track = 0) => Object.assign(st.cur, { bar, beat, track, voice: 0 });
const four = (n = 0): Beat[] => [bt(4, `6/${n}`), bt(4, `5/${n}`), bt(4, `4/${n}`), bt(4, `3/${n}`)];
const named = (s: Song, marks: [number, string, string?][]) => { for (const [i, name, link] of marks) { s.bars[i].section = name; if (link) s.bars[i].link = link; } return s; };

describe("C1: a detached track must not lock a frozen linked section", () => {
  it("edits elsewhere and unfreeze still work", () => {
    const s = named(songOf([[0, 1, 2, 3, 4, 5].map(i => [four(i % 2)]), [0, 1, 2, 3, 4, 5].map(i => [four(i % 2)])]), [[0, "A", "L"], [2, "B"], [4, "A", "L"]]);
    reset(s);
    detachTracks(4, [1]);
    edit("x", () => { st.song.tracks[1].bars[4][0][0].notes[0].f = 9; });
    freezeSection(0); st.hint = "";
    at(2); setFret(7, 5);
    expect(st.song.tracks[0].bars[2][0][0].notes.some(n => n.f === 7)).toBe(true);
    unfreezeSection(0);
    expect(st.song.bars.some(b => b.frozen)).toBe(false);
  });
});

describe("C2: a structural marker does not outlive its selection", () => {
  it("a later content selection on the same bar is not structural", () => {
    reset(songOf([[[four()], [four()], [four()]]]));
    selectStructural(1, 1);
    st.anchor = null; refresh();
    at(1, 0); st.anchor = { bar: 1, beat: 0 }; st.cur.beat = 1;
    expect(typedSelection().level).not.toBe("measure");
  });
});

describe("I1: delete and replace on a structural selection act on the whole bars", () => {
  beforeEach(() => reset(songOf([[[four(1)], [four(2)], [four(3)]]])));
  it("Delete clears the selected measure", () => {
    selectStructural(1, 1); removeNote();
    expect(st.song.tracks[0].bars[1][0].every(b => !b.notes.length)).toBe(true);
    expect(st.undo.length).toBe(1);
  });
  it("Delete over two measures clears both", () => {
    selectStructural(0, 1); removeNote();
    expect([0, 1].every(i => st.song.tracks[0].bars[i][0].every(b => !b.notes.length))).toBe(true);
    expect(st.song.tracks[0].bars[2][0][0].notes).toHaveLength(1);
  });
  it("pasting a fragment over it replaces the measure without overflow", () => {
    at(2, 0); copy();
    selectStructural(1, 1); paste();
    const v = st.song.tracks[0].bars[1][0];
    expect(ticks(v)).toBe(80640);
    expect(v[0].notes[0].f).toBe(3);
  });
});

describe("I2: a rejected frozen edit is not a success", () => {
  it("paste into a frozen section keeps the frozen hint and the caret", () => {
    reset(named(songOf([[[four()], [four()], [four(5)]]]), [[0, "A"], [1, "B"]]));
    at(2, 0); copy();
    at(0, 0); freezeSection(0); st.hint = "";
    const before = JSON.stringify(st.song);
    paste();
    expect(JSON.stringify(st.song)).toBe(before);
    expect(st.hint).toContain("Sblocca");
    expect(st.cur.beat).toBe(0);
  });
});

describe("I3: tracks without an id", () => {
  it("ensureIds gives every track a distinct id", () => {
    const s = songOf([[[four()]], [[four()]]]);
    s.tracks.forEach(t => { delete (t as Partial<typeof t>).id; });
    ensureIds(s);
    expect(s.tracks.every(t => t.id)).toBe(true);
    expect(new Set(s.tracks.map(t => t.id)).size).toBe(2);
  });
  it("tracks mode on a song loaded without ids detaches one track only", () => {
    const s = named(songOf([[0, 1, 2, 3, 4, 5].map(() => [four()]), [0, 1, 2, 3, 4, 5].map(() => [four()])]), [[0, "A", "L"], [2, "A", "L"], [4, "A", "L"]]);
    s.tracks.forEach(t => { delete (t as Partial<typeof t>).id; });
    reset(s); at(2, 0, 0);
    editOnlyHere("x", () => { st.song.tracks[0].bars[2][0][0].notes[0].f = 8; }, "tracks");
    const apart = st.song.bars[2].apart;
    expect(apart).toHaveLength(1);
    expect(apart![0]).toBe(st.song.tracks[0].id);
    expect(st.song.tracks[0].id).not.toBe(st.song.tracks[1].id);
  });
});

describe("I4: a frozen section does not block track-list changes", () => {
  it("add, remove and duplicate a track", () => {
    reset(named(songOf([[[four()], [four()]], [[four()], [four()]]]), [[0, "A"], [1, "B"]]));
    freezeSection(1); st.hint = "";
    duplicateTrack();
    expect(st.song.tracks).toHaveLength(3);
    edit("Elimina traccia", () => { st.song.tracks.splice(0, 1); });
    expect(st.song.tracks).toHaveLength(2);
    expect(st.hint).toBe("");
  });
});

describe("I5: pasting twice stays together", () => {
  it("the second paste goes right after the first", () => {
    reset(songOf([[[four(0)], [[bt(4, "1/9")]]]]));
    at(1, 0); copy();
    at(0, 0);
    paste(); paste();
    expect(st.song.tracks[0].bars[0][0].map(b => b.notes[0]?.s)).toEqual([5, 0, 0, 4, 3, 2]);
  });
});

describe("I6: plain copy of a structural selection is a whole block", () => {
  it("copies every track", () => {
    reset(songOf([[[four()], [four()]], [[four()], [four()]]]));
    selectStructural(1, 1); copy();
    expect(st.clipboard?.kind).toBe("block");
    expect(st.clipboard?.kind === "block" && st.clipboard.parts.length).toBe(2);
  });
  it("refuses to cross a section", () => {
    reset(named(songOf([[[four()], [four()], [four()]]]), [[0, "Intro"], [2, "Strofa"]]));
    selectStructural(1, 2); copy();
    expect(st.clipboard).toBeNull();
    expect(st.hint).toMatch(/sezione/i);
  });
});

describe("I7: tuplet groups stay whole", () => {
  const e3 = (): Beat => bt(8, "6/0", { tup: [3, 2] });
  const bar = () => [bt(4, "6/1"), e3(), e3(), e3(), bt(2, "6/2")];
  it("replace paste over one triplet beat replaces the group", () => {
    reset(songOf([[[bar()], [[bt(4, "1/9")]]]]));
    at(1, 0); copy();
    at(0, 2); st.anchor = { bar: 0, beat: 2 };
    paste();
    const v = st.song.tracks[0].bars[0][0];
    expect(v.some(b => b.tup)).toBe(false);
    expect(ticks(v)).toBe(80640);
  });
  it("delete beat and cut remove the whole group", () => {
    reset(songOf([[[bar()]]]));
    at(0, 2); deleteBeats();
    expect(st.song.tracks[0].bars[0][0].some(b => b.tup)).toBe(false);
    reset(songOf([[[bar()]]]));
    at(0, 2); cut();
    expect(st.song.tracks[0].bars[0][0].some(b => b.tup)).toBe(false);
  });
});

describe("I8: deleting leaves no orphan tie", () => {
  const tied = (): Beat => ({ d: 4, notes: [{ s: 0, f: 5, tie: true }] });
  it("delete beat across a barline", () => {
    reset(songOf([[[[bt(4), bt(4), bt(4), bt(4, "1/5")]], [[tied(), bt(4), bt(4), bt(4)]]]]));
    at(0, 3); deleteBeats();
    expect(st.song.tracks[0].bars[1][0][0].notes[0].tie).toBeUndefined();
  });
  it("delete bar leaves no tie on the bar that moved up", () => {
    reset(songOf([[[[bt(1, "1/5")]], [[{ d: 1, notes: [{ s: 0, f: 5, tie: true }] }]]]]));
    at(0, 0); deleteBar();
    expect(st.song.tracks[0].bars[0][0][0].notes[0].tie).toBeUndefined();
  });
});

describe("I10: replace never writes into an unselected measure", () => {
  it("a payload of two measures into a one measure selection fails whole", () => {
    const s = songOf([[[four(1)], [four(2)], [four(3)]]]);
    const p = copyPayload(s, { level: "range", from: { bar: 0, tick: 40320 }, to: { bar: 1, tick: 40320 }, scope: { kind: "current" } }, [0]);
    const sel: Selection = { level: "range", from: { bar: 1, tick: 40320 }, to: { bar: 1, tick: 60480 }, scope: { kind: "current" } };
    const before = JSON.stringify(s);
    const r = replaceWithPayload(s, p, sel);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe("I11: structure edits with a detached track are refused", () => {
  it("deleting a bar of one occurrence leaves everything as it was", () => {
    const s = named(songOf([Array.from({ length: 9 }, () => [four()]), Array.from({ length: 9 }, () => [four()])]), [[0, "A", "L"], [3, "A", "L"], [6, "A", "L"]]);
    reset(s);
    detachTracks(0, [1]);
    const before = JSON.stringify(st.song), n = st.undo.length;
    at(7); deleteBar();
    expect(JSON.stringify(st.song)).toBe(before);
    expect(st.undo.length).toBe(n);
    expect(st.hint).toMatch(/sganciata/i);
    void undo;
  });
});
