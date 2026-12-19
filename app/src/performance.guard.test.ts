import { beforeEach, describe, expect, it } from "vitest";
import { bt, songOf } from "./fixtures";
import * as S from "./state";
import { st } from "./state";

const reset = () => {
  st.song = songOf([[0, 1].map(() => [[bt(4, "6/0")]])]);
  Object.assign(st, { undo: [], redo: [], anchor: null, hint: "", mode: "written", perfCell: null, cur: { track: 0, bar: 0, voice: 0, beat: 0, s: 0 } });
  S.refresh(true);
};
const fret = () => st.song.tracks[0].bars[0][0][0].notes[0].f;

describe("performance view is read-only", () => {
  beforeEach(reset);
  it("written mode edits normally", () => {
    S.edit("test", () => { st.song.tracks[0].bars[0][0][0].notes[0].f = 5; });
    expect(fret()).toBe(5);
    expect(st.undo).toHaveLength(1);
  });
  it("performance mode refuses an edit, says why and leaves no undo entry", () => {
    st.mode = "performance";
    S.edit("test", () => { st.song.tracks[0].bars[0][0][0].notes[0].f = 5; });
    expect(fret()).toBe(0);
    expect(st.undo).toHaveLength(0);
    expect(st.hint).toBe("The performance view is read-only. Use Edit at written position");
  });
  it("performance mode refuses undo and redo", () => {
    S.edit("test", () => { st.song.tracks[0].bars[0][0][0].notes[0].f = 5; });
    st.mode = "performance";
    S.undo();
    expect(fret()).toBe(5);
    expect(st.undo).toHaveLength(1);
    st.mode = "written"; S.undo(); st.mode = "performance";
    S.redo();
    expect(fret()).toBe(0);
    expect(st.redo).toHaveLength(1);
  });
});
