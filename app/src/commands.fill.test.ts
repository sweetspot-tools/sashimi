import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { setItem: () => {}, getItem: () => null });

import { applyKeys, cmd } from "./commands";
import { bt, songOf } from "./fixtures";
import { fillOf } from "./fill";
import { Q, voiceTicks } from "./model";
import { prefs, st } from "./state";

const half = () => [bt(2, "6/0")];
beforeEach(() => {
  prefs.keys = {}; applyKeys();
  st.song = songOf([[[half()], [half()], [[bt(1, "6/0")]]]]);
  st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 }; st.anchor = null; st.structural = null; st.hint = ""; st.mode = "written";
});
const gap = (bar: number, voice = 0) => fillOf(st.song, 0, bar, voice);

describe("fillToRests command", () => {
  it("writes real rests for the voice under the cursor bar and nothing elsewhere", () => {
    expect(gap(0)).not.toBeNull();
    expect(gap(1)).not.toBeNull();
    cmd("fillToRests").run!();
    expect(gap(0)).toBeNull();
    expect(voiceTicks(st.song.tracks[0].bars[0][0])).toBe(4 * Q);
    expect(st.song.tracks[0].bars[0][0].at(-1)).toMatchObject({ d: 2, notes: [] });
    expect(gap(1)).not.toBeNull();
  });
  it("covers every selected bar of the track", () => {
    st.anchor = { bar: 1, beat: 0 };
    cmd("fillToRests").run!();
    expect(gap(0)).toBeNull();
    expect(gap(1)).toBeNull();
  });
  it("a selection made backwards covers the same bars", () => {
    st.cur.bar = 1; st.anchor = { bar: 0, beat: 0 };
    cmd("fillToRests").run!();
    expect(gap(0)).toBeNull();
    expect(gap(1)).toBeNull();
  });
  it("every used voice of the bar is filled, an unused one stays unused", () => {
    st.song = songOf([[[half(), half(), []]]]);
    cmd("fillToRests").run!();
    expect(gap(0, 0)).toBeNull();
    expect(gap(0, 1)).toBeNull();
    expect(st.song.tracks[0].bars[0][2]).toEqual([]);
  });
  it("is off when nothing is missing and does nothing if run anyway", () => {
    st.cur.bar = 2;
    expect(cmd("fillToRests").off!()).toBe(true);
    const before = JSON.stringify(st.song);
    cmd("fillToRests").run!();
    expect(JSON.stringify(st.song)).toBe(before);
  });
  it("says so when a gap cannot become rests, and still converts what can", () => {
    st.song = songOf([[[half()]]]);
    st.song.tracks[0].bars[0] = [[{ d: 2, notes: [], tup: [41, 40] }, { d: 2, notes: [], tup: [41, 40] }]];
    cmd("fillToRests").run!();
    expect(st.hint).toBe("Part of the silence cannot be written as rests: it stays as it is");
  });
  it("says nothing when every gap became rests", () => {
    cmd("fillToRests").run!();
    expect(st.hint).toBe("");
  });
  it("is on when the cursor bar has a gap", () => expect(cmd("fillToRests").off!()).toBe(false));
  it("only the current track changes", () => {
    st.song = songOf([[[half()]], [[half()]]]);
    cmd("fillToRests").run!();
    expect(fillOf(st.song, 0, 0, 0)).toBeNull();
    expect(fillOf(st.song, 1, 0, 0)).not.toBeNull();
  });
  it("works on the track under the cursor, not the first", () => {
    st.song = songOf([[[half()]], [[half()]]]); st.cur.track = 1;
    cmd("fillToRests").run!();
    expect(fillOf(st.song, 0, 0, 0)).not.toBeNull();
    expect(fillOf(st.song, 1, 0, 0)).toBeNull();
    expect(cmd("fillToRests").off!()).toBe(true);
  });
  it("counts the voices of the track under the cursor", () => {
    st.song = songOf([[[half()]], [[half(), half()]]]); st.cur.track = 1;
    cmd("fillToRests").run!();
    expect(fillOf(st.song, 1, 0, 0)).toBeNull();
    expect(fillOf(st.song, 1, 0, 1)).toBeNull();
  });
  it("refuses in a read-only view like any edit", () => {
    st.mode = "performance";
    const before = JSON.stringify(st.song);
    cmd("fillToRests").run!();
    expect(JSON.stringify(st.song)).toBe(before);
    st.mode = "written";
  });
});
