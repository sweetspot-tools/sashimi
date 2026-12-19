import { describe, expect, it } from "vitest";
import { demoSong } from "./model";
import { Transport, cursorKey, resolveLaunch } from "./transport";

const sel = { start: { bar: 2, tick: 0 }, end: { bar: 3, tick: 0 } };

describe("resolveLaunch", () => {
  it("space with a selection starts at its beginning and continues", () =>
    expect(resolveLaunch(sel, { bar: 9, tick: 0 }, "continue")).toEqual({ from: { bar: 2, tick: 0 }, to: null }));
  it("shift+space stops at the selection end", () =>
    expect(resolveLaunch(sel, { bar: 9, tick: 0 }, "selectionOnly").to).toEqual({ bar: 3, tick: 0 }));
  it("without a selection it starts at the playback cursor", () =>
    expect(resolveLaunch(null, { bar: 5, tick: 40 }, "continue").from).toEqual({ bar: 5, tick: 40 }));
  it("shift+space without a selection plays on from the playback cursor", () =>
    expect(resolveLaunch(null, { bar: 5, tick: 40 }, "selectionOnly")).toEqual({ from: { bar: 5, tick: 40 }, to: null }));
  it("a selection never solos tracks", () => {
    const s = demoSong();
    resolveLaunch({ start: { bar: 0, tick: 0 }, end: { bar: 1, tick: 0 } }, { bar: 0, tick: 0 }, "continue");
    expect(s.tracks.some(t => t.solo)).toBe(false);
  });
  it("does not hand out the caller's objects", () => {
    const cursor = { bar: 1, tick: 2 }, l = resolveLaunch(null, cursor, "continue");
    l.from.tick = 99;
    expect(cursor.tick).toBe(2);
  });
});

describe("Transport", () => {
  const here = { track: 0, bar: 4, voice: 0, beat: 2 }, insertion = { bar: 4, tick: 100 };
  it("stop returns the launch position and forgets the launch", () => {
    const t = new Transport();
    t.begin({ from: { bar: 2, tick: 0 }, to: null });
    expect(t.stop(cursorKey(here))).toEqual({ bar: 2, tick: 0 });
    expect(t.launch).toBeNull();
    expect(t.stop(cursorKey(here))).toBeNull();
  });
  it("after a stop the playback cursor stays at the launch while the insertion cursor does not move", () => {
    const t = new Transport();
    t.begin({ from: { bar: 0, tick: 0 }, to: null });
    t.stop(cursorKey(here));
    expect(t.playCursor(cursorKey(here), insertion)).toEqual({ bar: 0, tick: 0 });
  });
  it("moving the insertion cursor puts the playback cursor back on it", () => {
    const t = new Transport();
    t.begin({ from: { bar: 0, tick: 0 }, to: null });
    t.stop(cursorKey(here));
    expect(t.playCursor(cursorKey({ ...here, beat: 3 }), { bar: 4, tick: 200 })).toEqual({ bar: 4, tick: 200 });
    expect(t.playCursor(cursorKey({ ...here, bar: 5 }), { bar: 5, tick: 0 })).toEqual({ bar: 5, tick: 0 });
  });
  it("stopping twice keeps the parked position", () => {
    const t = new Transport();
    t.begin({ from: { bar: 3, tick: 0 }, to: null });
    t.stop(cursorKey(here)); t.stop(cursorKey(here));
    expect(t.playCursor(cursorKey(here), insertion)).toEqual({ bar: 3, tick: 0 });
  });
  it("hands out a copy of the parked position", () => {
    const t = new Transport();
    t.begin({ from: { bar: 3, tick: 0 }, to: null });
    t.stop(cursorKey(here));
    t.playCursor(cursorKey(here), insertion).tick = 55;
    expect(t.playCursor(cursorKey(here), insertion).tick).toBe(0);
  });
  it("a new launch drops the parked position", () => {
    const t = new Transport();
    t.begin({ from: { bar: 0, tick: 0 }, to: null });
    t.stop(cursorKey(here));
    t.begin({ from: { bar: 7, tick: 0 }, to: null });
    expect(t.playCursor(cursorKey(here), insertion)).toEqual(insertion);
  });
  it("with nothing parked the playback cursor is the insertion cursor", () =>
    expect(new Transport().playCursor(cursorKey(here), insertion)).toEqual(insertion));
  it("the key tells tracks, bars, voices and beats apart but not the string", () => {
    expect(new Set([cursorKey(here), cursorKey({ ...here, track: 1 }), cursorKey({ ...here, bar: 5 }), cursorKey({ ...here, voice: 1 }), cursorKey({ ...here, beat: 0 })]).size).toBe(5);
    expect(cursorKey({ ...here, s: 3 } as typeof here)).toBe(cursorKey(here));
  });
});
