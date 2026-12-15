import { beforeEach, describe, expect, it } from "vitest";
import { bt, songOf } from "./fixtures";
import { Tracker, captured, newTracker, noteChange, shouldCapture } from "./recovery";
import { RecoveryIo, docKey, recovery, tick } from "./recoverysession";
import * as S from "./state";
import { st } from "./state";

describe("shouldCapture", () => {
  it("captures_only_after_two_minutes_of_changed_work", () => {
    expect(shouldCapture(0, null, 119_999)).toBe(false);
    expect(shouldCapture(0, null, 120_000)).toBe(true);
  });
  it("no_capture_without_changes", () => {
    expect(shouldCapture(null, null, 10_000_000)).toBe(false);
    expect(shouldCapture(null, 0, 10_000_000)).toBe(false);
  });
  it("no_second_capture_inside_interval", () => {
    // changed work began at 0, the last capture was at 100 s: 130 s is 30 s later
    expect(shouldCapture(0, 100_000, 130_000)).toBe(false);
    expect(shouldCapture(0, 100_000, 220_000)).toBe(true);
  });
  it("the interval can be changed", () => {
    expect(shouldCapture(0, null, 59_999, 60_000)).toBe(false);
    expect(shouldCapture(0, null, 60_000, 60_000)).toBe(true);
  });
});

describe("tracker", () => {
  it("remembers the first change since the last capture and forgets it after a capture", () => {
    const t: Tracker = newTracker();
    noteChange(t, 1_000); noteChange(t, 5_000);
    expect(t.changedSince).toBe(1_000);
    captured(t, 130_000);
    expect(t).toEqual({ changedSince: null, lastCapture: 130_000 });
    noteChange(t, 140_000);
    expect(t.changedSince).toBe(140_000);
  });
});

function fakeIo() {
  const calls: string[] = [];
  const io: RecoveryIo = {
    capture: async (key, current) => { calls.push(`capture ${key} ${current.length > 0}`); },
    saved: async key => { calls.push(`saved ${key}`); },
    closed: async key => { calls.push(`closed ${key}`); },
  };
  return { io, calls };
}
const edit = () => S.edit("x", () => { st.song.tracks[0].bars[0][0][0].notes[0].f++; });
beforeEach(() => {
  st.song = songOf([[[[bt(4, "6/0")]]]]); st.undo = []; st.redo = []; st.anchor = null; st.file = null;
  S.refresh(true); S.markSaved(); recovery.reset();
});

describe("tick", () => {
  it("does nothing for a document with no unsaved changes", async () => {
    const { io, calls } = fakeIo();
    await tick(1_000_000, io);
    expect(calls).toEqual([]);
  });
  it("captures two minutes after the first unsaved change, and not again inside the interval", async () => {
    const { io, calls } = fakeIo();
    edit();
    await tick(1_000, io);
    expect(calls).toEqual([]);
    await tick(121_000, io);
    expect(calls).toHaveLength(1);
    edit();
    await tick(122_000, io);
    await tick(200_000, io);
    expect(calls).toHaveLength(1);
    await tick(250_000, io);
    expect(calls).toHaveLength(2);
  });
  it("undoing back to the saved point cancels the pending capture", async () => {
    const { io, calls } = fakeIo();
    edit(); await tick(1_000, io);
    S.undo(); await tick(60_000, io);
    await tick(500_000, io);
    expect(calls).toEqual([]);
  });
  it("a document with a file is keyed by its identity, then its path; an untitled one by the session", () => {
    st.file = { name: "a", format: "x", issues: [], source: { path: "/m/a.gp5", format: "gp5", version: "5", fingerprint: "", identity: null, readOnly: true } };
    expect(docKey()).toBe("path:/m/a.gp5");
    st.file.source!.identity = "doc-1";
    expect(docKey()).toBe("id:doc-1");
    st.file = null;
    expect(docKey()).toMatch(/^untitled:/);
    expect(docKey()).toBe(docKey());
  });
  it("a clean save tells the ring, and closing the document does too", async () => {
    const { io, calls } = fakeIo();
    await recovery.saved("id:doc-1", io);
    await recovery.closed("id:doc-1", io);
    expect(calls).toEqual(["saved id:doc-1", "closed id:doc-1"]);
  });
});

describe("captureNow", () => {
  it("says whether the state was really written, so a failure never frees the only copy", async () => {
    const bad: RecoveryIo = { capture: async () => { throw new Error("disco pieno"); }, saved: async () => {}, closed: async () => {} };
    const good: RecoveryIo = { capture: async () => {}, saved: async () => {}, closed: async () => {} };
    expect(await recovery.captureNow(bad)).toBe(false);
    expect(await recovery.captureNow(good)).toBe(true);
  });
});

