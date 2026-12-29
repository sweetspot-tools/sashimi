import { describe, expect, it } from "vitest";
import { Song, demoSong, emptySong, setRepeat } from "../model";
import { setScaleDecl } from "./authored";
import { DEFAULT_MAX_MEASURES, chooseScope, wholeScope } from "./scope";

const demo = demoSong();
const note = (f: number) => ({ d: 4 as const, notes: [{ s: 0, f }] });

/** `n` battute, una sola nota ogni `every` battute: l'evidenza è poca e va cercata nei vicini. */
function sparseSong(n: number, every = 4): Song {
  const s = emptySong();
  while (s.bars.length < n) s.bars.push({ ts: [4, 4], key: 0 });
  s.tracks[0].bars = Array.from({ length: n }, (_, i) => (i % every === 0 ? [[note(i % 12)]] : [[{ d: 1 as const, notes: [], rest: true }]]));
  return s;
}
const size = (r: { from: number; to: number }) => r.to - r.from + 1;

describe("analysis scope", () => {
  it("selection has priority", () => expect(chooseScope(demo, 2, { selection: { from: 9, to: 10, tracks: [1] } })).toEqual({ from: 9, to: 10, reason: "selection", tracks: [1] }));
  it("a selection without tracks carries no tracks key, and a reversed one is put in order and clamped", () => {
    expect(chooseScope(demo, 2, { selection: { from: 5, to: 3 } })).toEqual({ from: 3, to: 5, reason: "selection" });
    expect(chooseScope(demo, 2, { selection: { from: -4, to: 99 } })).toEqual({ from: 0, to: 15, reason: "selection" });
  });
  it("a selection may cross an authored boundary: the author asked for it", () => {
    const s = demoSong();
    s.bars[6].key = 3;
    expect(chooseScope(s, 2, { selection: { from: 4, to: 9 } })).toMatchObject({ from: 4, to: 9, reason: "selection" });
  });
  it("never crosses an authored key change", () => {
    const s = demoSong();
    s.bars[6].key = 3;
    const r = chooseScope(s, 4);
    expect(r.to).toBeLessThanOrEqual(5);
    expect(r.from).toBeGreaterThanOrEqual(4);
  });
  it("never crosses an authored scale declaration either", () => {
    const s = demoSong();
    setScaleDecl(s.bars, 10, { tonic: 7, id: "major" });
    expect(chooseScope(s, 9).to).toBeLessThanOrEqual(9);
    expect(chooseScope(s, 11).from).toBeGreaterThanOrEqual(10);
  });
  it("the bar that starts a boundary belongs to the region it opens", () => {
    const s = demoSong();
    s.bars[6].key = 3;
    const r = chooseScope(s, 6);
    expect(r.from).toBeGreaterThanOrEqual(6);
    expect(r.to).toBeLessThanOrEqual(7);
  });
  it("prefers the section when it has enough evidence", () => expect(chooseScope(demo, 9)).toMatchObject({ from: 8, to: 11, reason: "section" }));
  it("prefers the repeat region when the cursor is inside one", () => {
    const s = demoSong();
    s.bars[4].section = undefined;
    delete s.bars[4].section;
    expect(chooseScope(s, 5)).toMatchObject({ from: 4, to: 7, reason: "repeat" });
  });
  it("expands over neighbors when the section is too small, capped at eight", () => {
    const r = chooseScope(sparseSong(20), 10);
    expect(size(r)).toBeLessThanOrEqual(8);
    expect(["expanded", "capped"]).toContain(r.reason);
    expect(r.from).toBeLessThanOrEqual(10);
    expect(r.to).toBeGreaterThanOrEqual(10);
  });
  it("a plain stretch is read whole up to the cap, around the cursor, however little evidence a bar has", () => {
    const r = chooseScope(sparseSong(20, 2), 10);
    expect(size(r)).toBe(DEFAULT_MAX_MEASURES);
    expect(r.reason).toBe("capped");
    expect(r.from).toBeLessThanOrEqual(10);
    expect(r.to).toBeGreaterThanOrEqual(10);
  });
  it("a plain stretch shorter than the cap is read whole and says it was widened", () => {
    expect(chooseScope(sparseSong(8, 1), 2)).toEqual({ from: 0, to: 7, reason: "expanded" });
  });
  it("max is configurable", () => {
    const r = chooseScope(sparseSong(20), 10, { maxMeasures: 4 });
    expect(size(r)).toBeLessThanOrEqual(4);
    expect(r.reason).toBe("capped");
  });
  it("a section longer than the maximum is cut around the cursor", () => {
    const s = sparseSong(20, 1);
    s.bars[0].section = "Lunga";
    const r = chooseScope(s, 12);
    expect(size(r)).toBe(8);
    expect(r.reason).toBe("capped");
    expect(r.from).toBeLessThanOrEqual(12);
    expect(r.to).toBeGreaterThanOrEqual(12);
  });
  it("expands backwards when there is nothing after the cursor", () => {
    const r = chooseScope(sparseSong(20), 19);
    expect(r.to).toBe(19);
    expect(r.from).toBeLessThan(19);
  });
  it("the narrower of repeat and section wins", () => {
    const s = demoSong();
    setRepeat(s.bars, 4, 7, 1);
    setRepeat(s.bars, 5, 6, 2);
    expect(chooseScope(s, 5)).toMatchObject({ from: 5, to: 6, reason: "repeat" });
  });
  it("a section narrower than the repeat wins", () => {
    const s = demoSong();
    s.bars[5].section = "Ponte";
    expect(chooseScope(s, 6)).toMatchObject({ from: 5, to: 7, reason: "section" });
  });
  it("a cut window keeps the cursor near its middle, so later bars count too", () => {
    const s = sparseSong(20, 1);
    s.bars[0].section = "Lunga";
    const r = chooseScope(s, 12);
    expect(r).toMatchObject({ from: 8, to: 15 });
  });
  it("includes bars after the cursor", () => expect(chooseScope(sparseSong(20), 0).to).toBeGreaterThan(0));
  it("an out-of-range cursor is clamped", () => {
    expect(chooseScope(demo, 99).to).toBe(15);
    expect(chooseScope(demo, -3).from).toBe(0);
  });
  it("whole-composition scope covers every bar", () => expect(wholeScope(demo)).toMatchObject({ from: 0, to: 15, reason: "whole" }));
  it("whole-composition scope ignores the maximum and the boundaries", () => {
    const s = sparseSong(30);
    s.bars[5].key = 2;
    expect(wholeScope(s)).toMatchObject({ from: 0, to: 29 });
  });
  it("does not change the song and is deterministic", () => {
    const s = demoSong();
    const before = JSON.stringify(s);
    expect(chooseScope(s, 9)).toEqual(chooseScope(s, 9));
    expect(JSON.stringify(s)).toBe(before);
  });
  it("a repeated region counts once: the same scope as without the repeat marks", () => {
    const s = demoSong();
    setRepeat(s.bars, 4, 7, 4);
    expect(chooseScope(s, 5)).toMatchObject({ from: 4, to: 7 });
  });
});

describe("final review: a song with no sections or repeats", () => {
  const plain = (n: number) => { const s = sparseSong(n, 1); return s; };
  it("does not read one bar at a time: the declared stretch around the cursor up to the cap", () => {
    expect(chooseScope(plain(8), 3)).toMatchObject({ from: 0, to: 7 });
    expect(chooseScope(plain(8), 0)).toMatchObject({ from: 0, to: 7 });
  });
  it("a long plain song gets a window of the cap that follows the cursor", () => {
    const r = chooseScope(plain(40), 20);
    expect(size(r)).toBe(DEFAULT_MAX_MEASURES);
    expect(r.from).toBeLessThanOrEqual(20);
    expect(r.to).toBeGreaterThanOrEqual(20);
  });
  it("stays inside the declarations of the author", () => {
    const s = plain(16);
    setScaleDecl(s.bars, 8, { tonic: 7, id: "major" });
    expect(chooseScope(s, 3)).toMatchObject({ from: 0, to: 7 });
    expect(chooseScope(s, 10)).toMatchObject({ from: 8, to: 15 });
  });
  it("a one-bar song is one bar", () => {
    const s = plain(1);
    s.bars.length = 1; s.tracks[0].bars.length = 1;
    expect(chooseScope(s, 0)).toMatchObject({ from: 0, to: 0 });
  });
});
