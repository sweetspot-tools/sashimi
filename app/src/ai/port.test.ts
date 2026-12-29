import { beforeEach, describe, expect, it, vi } from "vitest";
vi.stubGlobal("localStorage", { setItem: () => {}, getItem: () => null });
import { apply } from "./apply";
import { statePort } from "./port";
import { emptySong, ensureIds, newTrack } from "../model";
import { st, undo } from "../state";
import { buildPreview } from "./preview";
import { NoteSpec, Op } from "./proposal";

const q = (...pitches: number[]): NoteSpec => ({ d: 4, pitches });
const bar = (p: number): NoteSpec[] => [q(p), q(p), q(p), q(p)];
const add: Op = { op: "addTrack", id: "b", kind: "bass", name: "Basso" };
const bass: Op = { op: "setBars", track: "b", from: 2, to: 3, bars: [bar(40), bar(38)] };
beforeEach(() => {
  const s = emptySong(); s.tracks = [newTrack("electric", "Chitarra", 8, "#000")]; ensureIds(s);
  st.song = s; st.undo = []; st.redo = []; st.hint = ""; st.anchor = null; st.structural = null;
});
const preview = () => buildPreview(structuredClone(st.song), { name: "Basso", ops: [add, bass] }, { T1: 0 }, "Basso");

describe("statePort", () => {
  it("applying through the editor is one undoable step", () => {
    const p = preview(), port = statePort();
    expect(apply(p, p.changes.map(c => c.id), port, { expansions: false })).toEqual({ applied: true });
    expect(st.song.tracks).toHaveLength(2);
    expect(st.undo).toHaveLength(1);
    expect(st.undo[0].label).toBe("Assistente: Basso");
    undo();
    expect(st.song.tracks).toHaveLength(1);
  });
  it("a refusal by the editor changes nothing and says why", () => {
    st.song.bars[0].section = "A"; st.song.bars[0].frozen = true;
    const p = buildPreview(structuredClone(st.song), { name: "x", ops: [{ op: "setBars", track: "T1", from: 2, to: 2, bars: [bar(64)] }] }, { T1: 0 }, "x");
    // the plan sees the frozen section first and reports a conflict; the port itself reports what the editor refused
    const r = statePort().edit("prova", s => { s.tracks[0].bars[2] = [[{ d: 1, notes: [{ s: 0, f: 1 }] }]]; });
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/blocc/i);
    expect(st.undo).toHaveLength(0);
    expect(st.song.tracks[0].bars[2]).toEqual([[]]);
    expect(apply(p, p.changes.map(c => c.id), statePort(), { expansions: false })).toMatchObject({ applied: false, reason: "conflict" });
  });
  it("the snapshot is a copy, so what the assistant keeps never changes the open song", () => {
    const snap = statePort().snapshotNow();
    snap.title = "altro";
    expect(st.song.title).not.toBe("altro");
  });
  it("the performance view is read-only: the apply says so and the song is untouched", () => {
    const p = preview(), port = statePort(), before = JSON.stringify(st.song);
    st.mode = "performance";
    try {
      const out = apply(p, p.changes.map(c => c.id), port, { expansions: false });
      expect(out.applied).toBe(false);
      expect(out).toMatchObject({ reason: "rejected" });
      expect(out.message).toBeTruthy();
      expect(JSON.stringify(st.song)).toBe(before);
      expect(st.undo).toHaveLength(0);
    } finally { st.mode = "written"; }
  });
});
