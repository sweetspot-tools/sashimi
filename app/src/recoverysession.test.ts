import { describe, expect, it, vi } from "vitest";
import { bt, songOf } from "./fixtures";
import { ensureIds } from "./model";
import { RecoveryIo, docKey, recovery, setHeldOnlyHere, tick } from "./recoverysession";
import * as S from "./state";
import { st } from "./state";

const io = (over: Partial<RecoveryIo> = {}): RecoveryIo => ({ capture: vi.fn(async () => {}), saved: vi.fn(async () => {}), closed: vi.fn(async () => {}), ...over });
const open = () => { const s = songOf([[[[bt(4, "6/1")]]]]); ensureIds(s); st.song = s; st.undo = []; st.redo = []; S.resetExperiments(); S.refresh(true); S.markSaved(); };

describe("captureText", () => {
  it("writes the given text under the document's key and says so", async () => {
    open();
    const fake = io();
    expect(await recovery.captureText("TEXT", [], fake)).toBe(true);
    expect(fake.capture).toHaveBeenCalledWith(docKey(), "TEXT", []);
  });
  it("a write that fails is reported as false and never throws", async () => {
    open();
    const fake = io({ capture: vi.fn(async () => { throw new Error("no disk"); }) });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await recovery.captureText("TEXT", [], fake)).toBe(false);
    warn.mockRestore();
  });
});

describe("captureText and the regular capture", () => {
  it("counts as a capture: the regular one does not repeat it straight away for work that was already waiting", async () => {
    open();
    S.edit("nota", () => { st.song.tracks[0].bars[0][0][0].notes[0].f = 5; });
    recovery.reset();
    const fake = io(), T = Date.now();
    await tick(T - 300_000, fake); // the work has been waiting for five minutes
    expect(fake.capture).not.toHaveBeenCalled();
    await recovery.captureText("TEXT", [], fake);
    await tick(T + 1000, fake);
    expect(fake.capture).toHaveBeenCalledTimes(1);
  });
});

describe("a document whose external file lacks part of it", () => {
  it("is captured while saved, because that part lives only in memory", async () => {
    open(); recovery.reset();
    setHeldOnlyHere(() => true);
    try {
      const fake = io();
      expect(st.dirty).toBe(false);
      await tick(1000, fake);
      await tick(1000 + 130_000, fake);
      expect(fake.capture).toHaveBeenCalledTimes(1);
    } finally { setHeldOnlyHere(() => false); }
  });
  it("is captured again only when it has changed", async () => {
    open(); recovery.reset();
    setHeldOnlyHere(() => true);
    try {
      const fake = io();
      await tick(1000, fake);
      await tick(1000 + 130_000, fake);
      await tick(1000 + 260_000, fake);
      await tick(1000 + 390_000, fake);
      expect(fake.capture).toHaveBeenCalledTimes(1);
      // the same document with something else in it, still saved
      st.song.title = "Un altro titolo"; S.markSaved();
      await tick(1000 + 400_000, fake);
      await tick(1000 + 530_000, fake);
      expect(fake.capture).toHaveBeenCalledTimes(2);
    } finally { setHeldOnlyHere(() => false); }
  });
  it("is not captured when nothing is held only in memory and nothing changed", async () => {
    open(); recovery.reset();
    const fake = io();
    await tick(1000, fake);
    await tick(1000 + 130_000, fake);
    expect(fake.capture).not.toHaveBeenCalled();
  });
});
