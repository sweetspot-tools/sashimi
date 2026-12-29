import { beforeEach, describe, expect, it } from "vitest";
import { bt, plain, songOf } from "../fixtures";
import { fingerings, prefs, refresh, setFret, st, togglePitch, typeFret, undo } from "../state";

const reset = () => {
  st.song = songOf([[[[bt(4, "6/0"), bt(4), bt(4), bt(4)]]]]);
  st.undo = []; st.redo = []; st.anchor = null; st.structural = null; st.clipboard = null; st.hint = "";
  st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 };
  prefs.entryStep = "stay";
  refresh(true);
};
const notes = () => plain(st.song.tracks[0].bars[0][0][0].notes);

describe("inserting from the panel", () => {
  beforeEach(reset);
  it("the active fret removes its note, another string adds, and the cursor stays on the beat", () => {
    setFret(0, 5, true);
    expect(notes()).toEqual([]);
    setFret(0, 5, true);
    expect(notes()).toEqual([{ s: 5, f: 0 }]);
    setFret(2, 4, true);
    expect(notes()).toEqual([{ s: 5, f: 0 }, { s: 4, f: 2 }]);
    setFret(2, 4, true);
    expect(notes()).toEqual([{ s: 5, f: 0 }]);
    expect(st.cur.beat).toBe(0);
    expect(st.cur.bar).toBe(0);
  });
  it("another fret on the same string replaces, one undo step per click", () => {
    const n0 = st.undo.length;
    setFret(3, 5, true);
    expect(notes()).toEqual([{ s: 5, f: 3 }]);
    expect(st.undo).toHaveLength(n0 + 1);
    undo();
    expect(notes()).toEqual([{ s: 5, f: 0 }]);
  });
  it("undoing the two-note beat restores it exactly", () => {
    setFret(2, 4, true);
    const two = JSON.stringify(notes());
    setFret(2, 4, true);
    expect(notes()).toHaveLength(1);
    undo();
    expect(JSON.stringify(notes())).toBe(two);
  });
  it("does not advance the cursor even when typing advances it", () => {
    prefs.entryStep = "next";
    st.song.tracks[0].bars[0][0] = [bt(4, "6/0"), bt(4), bt(4), bt(4)];
    setFret(3, 5, true);
    expect(st.cur.beat).toBe(0);
  });
  it("typing the same fret again keeps the note: only the panel toggles", () => {
    typeFret(5);
    typeFret(5);
    expect(notes()).toEqual([{ s: 5, f: 5 }]);
    st.cur.s = 5;
    setFret(5);
    expect(notes()).toEqual([{ s: 5, f: 5 }]);
  });
  it("typing still advances when the preference says so", () => {
    prefs.entryStep = "next";
    setFret(7);
    expect(st.cur.beat).toBe(1);
  });
  it("a note removed from the panel leaves the beat in place, with no notes", () => {
    setFret(0, 5, true);
    expect(st.song.tracks[0].bars[0][0]).toHaveLength(4);
    expect(st.song.tracks[0].bars[0][0][0].notes).toEqual([]);
  });
  it("a pitch picked on the keyboard goes to the position the user chose", () => {
    togglePitch(64, { s: 1, f: 5 });
    expect(notes()).toEqual([{ s: 5, f: 0 }, { s: 1, f: 5 }]);
    expect(st.cur.s).toBe(1);
    expect(st.cur.beat).toBe(0);
  });
  it("a position that does not give the pitch is refused", () => {
    togglePitch(64, { s: 1, f: 6 });
    expect(notes()).toEqual([{ s: 5, f: 0 }]);
    expect(st.hint).not.toBe("");
  });
  it("a pitch already in the beat is removed whatever position is passed", () => {
    togglePitch(40, { s: 5, f: 0 });
    expect(notes()).toEqual([]);
  });
  it("lists the fingerings of a pitch, skipping strings already sounding", () => {
    expect(fingerings(64).map(p => p.s)).not.toContain(5);
    expect(fingerings(64).map(p => [p.s, p.f])).toContainEqual([1, 5]);
    expect(fingerings(40)).toEqual([]);
  });
});
