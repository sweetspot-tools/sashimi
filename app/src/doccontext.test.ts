import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { bt, songOf } from "./fixtures";
import { ensureIds } from "./model";
import * as S from "./state";
import { st } from "./state";
import { session } from "./savefile";
import { docKey, tick } from "./recoverysession";
import { docHistory } from "./history/session";
import { appRecovery } from "./history/appRecovery";
import { beginHistory } from "./history/lifecycle";
import { blankContext, putContext, takeContext } from "./doccontext";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: vi.fn(async () => null) }));
vi.mock("./dialogs", () => ({ message: () => {}, confirmDialog: () => {}, form: () => {}, h: (s: string) => s, dialogHost: () => ({}) }));

const song = (f: number) => { const s = songOf([[[[bt(4, `6/${f}`), bt(4), bt(4), bt(4)]], [[bt(4), bt(4), bt(4), bt(4)]]]]); ensureIds(s); return s; };
const open = (f: number) => {
  st.song = song(f); st.undo = []; st.redo = []; st.anchor = null; st.file = null; st.mode = "written"; st.perSystem = 0; st.perfCell = null; st.structural = null; st.gap = null; st.only = null;
  S.resetExperiments(); S.refresh(true); S.markSaved();
};
const fret = (f: number) => S.edit("nota", () => { st.song.tracks[0].bars[0][0][0].notes[0].f = f; });

beforeEach(() => { vi.mocked(invoke).mockClear(); open(1); beginHistory(1000); });

describe("a document context", () => {
  it("two documents keep their own history and flags after a swap", () => {
    docHistory().enableVersioning();
    session.externalChanged = true;
    const a = takeContext("a");
    putContext(blankContext("b"));
    expect(docHistory().versioned).toBe(false);
    expect(docHistory().log.list()).toHaveLength(0);
    expect(session.externalChanged).toBe(false);
    session.lockedReadOnly = true;
    const b = takeContext("b");
    putContext(a);
    expect(docHistory().versioned).toBe(true);
    expect(docHistory().log.list()).toHaveLength(1);
    expect(session.externalChanged).toBe(true);
    expect(session.lockedReadOnly).toBe(false);
    putContext(b);
    expect(docHistory().versioned).toBe(false);
    expect(session.lockedReadOnly).toBe(true);
    expect(session.externalChanged).toBe(false);
  });

  it("the song, the cursor, the undo stack, the file and the saved point come back as they were", () => {
    fret(7);
    st.cur.bar = 1; st.cur.beat = 2;
    st.anchor = { bar: 0, beat: 1 };
    st.file = { name: "a.score", format: "score", issues: [], source: null };
    st.perSystem = 3; st.mode = "performance"; st.perfCell = 4;
    const dirtyA = st.dirty, songA = st.song, undoA = st.undo.length;
    const a = takeContext("a");
    putContext(blankContext("b"));
    expect(st.song).not.toBe(songA);
    expect([st.undo.length, st.file, st.anchor, st.perSystem, st.mode, st.perfCell, st.cur.bar, st.cur.beat, st.dirty]).toEqual([0, null, null, 0, "written", null, 0, 0, false]);
    putContext(a);
    expect(st.song).toBe(songA);
    expect(st.undo).toHaveLength(undoA);
    expect(st.file?.name).toBe("a.score");
    expect([st.cur.bar, st.cur.beat, st.anchor, st.perSystem, st.mode, st.perfCell, st.dirty]).toEqual([1, 2, { bar: 0, beat: 1 }, 3, "performance", 4, dirtyA]);
  });

  it("an edit in one document does not reach the other", () => {
    const a = takeContext("a");
    putContext(blankContext("b"));
    const before = JSON.stringify(a.slice.song);
    st.song = song(5); S.resetExperiments(); S.refresh(true); S.markSaved();
    fret(9);
    expect(st.dirty).toBe(true);
    putContext(a);
    expect(JSON.stringify(st.song)).toBe(before);
    expect(st.dirty).toBe(false);
    expect(st.undo).toHaveLength(0);
  });

  it("the experiments and the snapshot follow the document", () => {
    const group = { id: "g1", name: "g", active: "original", alternatives: [] } as never;
    const expA = { groups: [group] }, historyA = [{ at: 1 } as never];
    S.ex.exp = expA; S.ex.history = historyA;
    const dirtyA = st.dirty, origA = S.ex.original, snapA = S.snap;
    expect(dirtyA).toBe(true);
    const a = takeContext("a");
    putContext(blankContext("b"));
    expect(S.ex.original).not.toBe(origA);
    expect(S.snap).not.toBe(snapA);
    expect(S.ex.exp).not.toBe(expA);
    expect(S.ex.exp.groups).toHaveLength(0);
    expect(S.ex.history).toHaveLength(0);
    expect(st.dirty).toBe(false);
    putContext(a);
    expect(S.ex.original).toBe(origA);
    expect(S.snap).toBe(snapA);
    expect(S.ex.exp).toBe(expA);
    expect(S.ex.history).toBe(historyA);
    expect(st.dirty).toBe(true);
  });

  it("the saved point of the experiments follows the document", () => {
    S.ex.exp = { groups: [{ id: "g1", name: "g", active: "original", alternatives: [] } as never] };
    S.markSaved();
    expect(st.dirty).toBe(false);
    const a = takeContext("a");
    putContext(blankContext("b"));
    expect(st.dirty).toBe(false);
    putContext(a);
    expect(st.dirty).toBe(false);
  });

  it("the recovery of each document counts its own time", async () => {
    const io = { capture: vi.fn(async () => {}), saved: vi.fn(async () => {}), closed: vi.fn(async () => {}) };
    fret(3);
    await tick(1000, io);
    expect(io.capture).not.toHaveBeenCalled();
    const a = takeContext("a");
    putContext(blankContext("b"));
    fret(4);
    await tick(200_000, io);
    expect(io.capture).not.toHaveBeenCalled();
    putContext(a);
    await tick(200_000, io);
    expect(io.capture).toHaveBeenCalledTimes(1);
  });

  it("the structural choice, the paste point and the one-time scope stay with the document", () => {
    st.structural = { from: 0, to: 1, anchor: { bar: 0, beat: 0 }, at: { bar: 1, beat: 0 } };
    st.gap = { bar: 1, voice: 0, track: 0, beat: 2, last: 3, rev: 4 };
    st.only = "tracks";
    const a = takeContext("a");
    putContext(blankContext("b"));
    expect([st.structural, st.gap, st.only]).toEqual([null, null, null]);
    putContext(a);
    expect(st.structural?.to).toBe(1);
    expect(st.gap?.last).toBe(3);
    expect(st.only).toBe("tracks");
  });

  it("a new document counts an edit as unsaved from the start", () => {
    putContext(blankContext("b"));
    expect(st.dirty).toBe(false);
    fret(2);
    expect(st.dirty).toBe(true);
  });

  it("an untitled document has a recovery key of its own", () => {
    const keyA = docKey();
    const a = takeContext("a");
    putContext(blankContext("b"));
    const keyB = docKey();
    expect(keyB).not.toBe(keyA);
    expect(keyB.startsWith("untitled:")).toBe(true);
    putContext(a);
    expect(docKey()).toBe(keyA);
  });

  it("a document with a file is known by the file, whichever tab holds it", () => {
    st.file = { name: "a.score", format: "score", issues: [], source: { path: "/x/a.score", identity: "abc" } as never };
    const a = takeContext("a");
    putContext(blankContext("b"));
    expect(docKey()).toMatch(/^untitled:/);
    putContext(a);
    expect(docKey()).toBe("id:abc");
  });

  it("the protected recoveries of a document stay with it", () => {
    appRecovery.protect(st.song, "x");
    const a = takeContext("a");
    putContext(blankContext("b"));
    expect(appRecovery.list()).toHaveLength(0);
    appRecovery.protect(st.song, "y");
    appRecovery.protect(st.song, "z");
    const b = takeContext("b");
    putContext(a);
    expect(appRecovery.list().map(x => x.reason)).toEqual(["x"]);
    putContext(b);
    expect(appRecovery.list().map(x => x.reason)).toEqual(["y", "z"]);
  });

  it("a swap writes nothing and tells the screen nothing", () => {
    const heard = vi.fn();
    S.onChange(heard);
    fret(3);
    heard.mockClear();
    vi.mocked(invoke).mockClear();
    const a = takeContext("a");
    putContext(blankContext("b"));
    putContext(a);
    expect(invoke).not.toHaveBeenCalled();
    expect(heard).not.toHaveBeenCalled();
    S.onChange(() => {});
  });

  it("taking a context does not change the document", () => {
    fret(4);
    const s = st.song, u = st.undo.length;
    takeContext("a");
    expect(st.song).toBe(s);
    expect(st.undo).toHaveLength(u);
  });

  it("a blank context is its own document: no history, no flags, a song to show", () => {
    session.recoveryLevel = true;
    putContext(blankContext("b"));
    expect(session.recoveryLevel).toBe(false);
    expect(st.song.tracks.length).toBeGreaterThan(0);
    expect(docHistory().log.list()).toHaveLength(0);
  });
});
