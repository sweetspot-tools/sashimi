import { describe, expect, it } from "vitest";
import { Song, emptySong, newTrack } from "../model";
import { Position, authorizeNewTrack, defaultScope, initialTarget, rangeFor, widenRead } from "./scope";

const song = (bars = 12, tracks = 3): Song => {
  const s = emptySong();
  while (s.bars.length < bars) s.bars.push({ ts: [4, 4], key: 0 });
  s.bars.length = bars;
  s.tracks = Array.from({ length: tracks }, (_, i) => newTrack("electric", `T${i + 1}`, bars, "#000"));
  return s;
};
const caret = (bar: number, section = { from: 4, to: 7 }): Position => ({ bar, anchor: null, section });

describe("request scope", () => {
  it("selection preselects Selection", () => {
    const sc = defaultScope(song(), { bar: 5, anchor: 2, section: { from: 4, to: 7 } });
    expect(sc.time).toBe("selection");
    expect(sc.read).toEqual({ from: 2, to: 5 });
  });
  it("a selection made backwards is put in order", () => {
    expect(rangeFor(song(), { bar: 2, anchor: 5, section: { from: 0, to: 3 } }, "selection")).toEqual({ from: 2, to: 5 });
  });
  it("caret defaults to current section", () => {
    const sc = defaultScope(song(), caret(5));
    expect(sc.time).toBe("section");
    expect(sc.read).toEqual({ from: 4, to: 7 });
    expect(sc.tracks).toEqual([0, 1, 2]);
  });
  it("tracks start all selected, or in the order the conversation kept", () => {
    expect(defaultScope(song(), caret(5), [2, 0]).tracks).toEqual([2, 0]);
  });
  it("a kept track filter naming a track that is gone drops it", () => {
    expect(defaultScope(song(12, 2), caret(5), [1, 5, 0]).tracks).toEqual([1, 0]);
  });
  it("the choices of time map to ranges", () => {
    const s = song(), p = caret(5);
    expect(rangeFor(s, p, "measure")).toEqual({ from: 5, to: 5 });
    expect(rangeFor(s, p, "section")).toEqual({ from: 4, to: 7 });
    expect(rangeFor(s, p, "song")).toEqual({ from: 0, to: 11 });
  });
  it("selection with no anchor is the current measure", () => {
    expect(rangeFor(song(), caret(5), "selection")).toEqual({ from: 5, to: 5 });
  });
  it("a position past the end is clamped into the song", () => {
    expect(rangeFor(song(4), { bar: 9, anchor: null, section: { from: 8, to: 11 } }, "section")).toEqual({ from: 3, to: 3 });
    expect(rangeFor(song(4), { bar: 9, anchor: null, section: { from: 8, to: 11 } }, "measure")).toEqual({ from: 3, to: 3 });
  });
  it("whole song read keeps selection target", () => {
    const s = song(), p: Position = { bar: 5, anchor: 2, section: { from: 4, to: 7 } };
    const sc = defaultScope(s, p), tg = initialTarget(sc, p);
    const w = widenRead(tg, sc, "song", s, p);
    expect(w.scope.read).toEqual({ from: 0, to: 11 });
    expect(w.scope.time).toBe("song");
    expect(w.target.range).toEqual({ from: 2, to: 5 });
  });
  it("whole song read in Complete keeps the section target of a caret", () => {
    const s = song(), p = caret(5), sc = defaultScope(s, p), tg = initialTarget(sc, p);
    expect(widenRead(tg, sc, "song", s, p).target.range).toEqual({ from: 4, to: 7 });
  });
  it("widening does not mutate its inputs", () => {
    const s = song(), p = caret(5), sc = defaultScope(s, p), tg = initialTarget(sc, p);
    const a = JSON.stringify([sc, tg]);
    widenRead(tg, sc, "song", s, p);
    expect(JSON.stringify([sc, tg])).toBe(a);
  });
  it("selection on one track keeps others as reference", () => {
    const s = song(), p: Position = { bar: 5, anchor: 2, section: { from: 4, to: 7 } }, sc = defaultScope(s, p);
    const tg = initialTarget(sc, p, [0]);
    expect(tg.tracks).toEqual([0]);
    expect(sc.tracks).toEqual([0, 1, 2]);
  });
  it("without a selection the target tracks are the scope tracks", () => {
    const s = song(), p = caret(5);
    expect(initialTarget(defaultScope(s, p, [1, 2]), p).tracks).toEqual([1, 2]);
  });
  it("a selection of tracks outside the scope is limited to the scope", () => {
    const s = song(), p = caret(5);
    expect(initialTarget(defaultScope(s, p, [1]), p, [0, 1]).tracks).toEqual([1]);
  });
  it("target after measure choice is that measure", () => {
    const s = song(), p = caret(5), sc = { ...defaultScope(s, p), time: "measure" as const, read: { from: 5, to: 5 } };
    expect(initialTarget(sc, p).range).toEqual({ from: 5, to: 5 });
  });
  it("new track needs time range", () => {
    const range = { from: 4, to: 7 };
    expect(authorizeNewTrack({ range, tracks: [0], newTrack: { kind: "bass", name: "Basso", range } })).toBe(true);
    expect(authorizeNewTrack({ range, tracks: [0] })).toBe(false);
  });
  it("a new track with an empty or reversed range, or no name, is not authorized", () => {
    const range = { from: 4, to: 7 };
    expect(authorizeNewTrack({ range, tracks: [0], newTrack: { kind: "bass", name: "Basso", range: { from: 7, to: 4 } } })).toBe(false);
    expect(authorizeNewTrack({ range, tracks: [0], newTrack: { kind: "bass", name: "  ", range } })).toBe(false);
  });
  it("a new track outside the edit range is not authorized", () => {
    const range = { from: 4, to: 7 };
    expect(authorizeNewTrack({ range, tracks: [0], newTrack: { kind: "bass", name: "Basso", range: { from: 2, to: 9 } } })).toBe(false);
  });
});
