import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Q, Song } from "../model";
import type { Cursor } from "../state";
import { ensureIds } from "./ids";
import { ScopeError, contains, expandForStructural, extend, scopeFromSelection, suggestName, summary } from "./scope";

const cell = (): Beat[][] => [[bt(4, "1/0"), bt(4), bt(4), bt(4)]];
const make = (bars = 12, tracks = 2): Song => {
  const s = songOf(Array.from({ length: tracks }, () => Array.from({ length: bars }, () => cell())));
  s.tracks[0].name = "Chitarra solista"; s.tracks[1].name = "Basso";
  ensureIds(s);
  return s;
};
const cur = (bar: number, beat = 0, track = 0): Cursor => ({ track, bar, voice: 0, beat, s: 0 });
const id = (s: Song, i: number) => s.bars[i].id!;

describe("scopeFromSelection", () => {
  it("anchor to cursor over whole bars 9-10 of track 0 gives a range on that track only", () => {
    const s = make();
    const sc = scopeFromSelection(s, cur(9, 3), { bar: 8, beat: 0 });
    expect(sc).toEqual({ kind: "range", fromBar: id(s, 8), toBar: id(s, 9), tracks: [s.tracks[0].id] });
  });
  it("a partial selection records the tick bounds, whichever way it was drawn", () => {
    const s = make();
    const want = { kind: "range", fromBar: id(s, 8), toBar: id(s, 8), fromTick: Q, toTick: 3 * Q, tracks: [s.tracks[0].id] };
    expect(scopeFromSelection(s, cur(8, 2), { bar: 8, beat: 1 })).toEqual(want);
    expect(scopeFromSelection(s, cur(8, 1), { bar: 8, beat: 2 })).toEqual(want);
  });
  it("with no anchor the scope is the beat under the cursor", () => {
    const s = make();
    expect(scopeFromSelection(s, cur(2, 1), null)).toMatchObject({ kind: "range", fromBar: id(s, 2), toBar: id(s, 2), fromTick: Q, toTick: 2 * Q });
  });
  it("no anchor and kind 'song' gives all bars and tracks 'all'", () => {
    const s = make();
    expect(scopeFromSelection(s, cur(3), null, "song")).toEqual({ kind: "song", fromBar: id(s, 0), toBar: id(s, 11), tracks: "all" });
    expect(scopeFromSelection(s, cur(3), null, "arrangement")).toMatchObject({ kind: "arrangement", tracks: "all" });
  });
  it("measures and tracks-range cover every track", () => {
    const s = make();
    expect(scopeFromSelection(s, cur(5), { bar: 3, beat: 0 }, "measures")).toEqual({ kind: "measures", fromBar: id(s, 3), toBar: id(s, 5), tracks: "all" });
    expect(scopeFromSelection(s, cur(3, 2), { bar: 3, beat: 1 }, "tracks-range")).toMatchObject({ kind: "tracks-range", tracks: "all", fromTick: Q, toTick: 3 * Q });
  });
  it("moving the cursor does not change an existing scope", () => {
    const s = make(), c = cur(8, 1), sc = scopeFromSelection(s, c, null), before = JSON.stringify(sc);
    c.bar = 11; c.track = 1; c.beat = 3;
    expect(JSON.stringify(sc)).toBe(before);
  });
  it("section covers the whole section from any bar in it", () => {
    const s = make(); s.bars[4].section = "Ritornello"; s.bars[8].section = "Coda";
    expect(scopeFromSelection(s, cur(6), null, "section")).toEqual({ kind: "section", fromBar: id(s, 4), toBar: id(s, 7), tracks: "all" });
  });
  it("a linked section scopes the definition, the first occurrence, from any occurrence", () => {
    const s = make(); s.bars[0].section = "A"; s.bars[0].link = "k"; s.bars[4].section = "A"; s.bars[4].link = "k"; s.bars[8].section = "B";
    const sc = scopeFromSelection(s, cur(5), null, "section");
    expect(sc).toMatchObject({ fromBar: id(s, 0), toBar: id(s, 3) });
    expect(contains(s, sc, id(s, 5), s.tracks[1].id)).toBe(true);
    expect(contains(s, sc, id(s, 8), s.tracks[1].id)).toBe(false);
  });
  it("a segment is the repeat block with its endings, or the section when there is no repeat", () => {
    const s = make(); s.bars[8].section = "B"; s.bars[4].repeatStart = true; s.bars[6].ending = [1]; s.bars[6].repeatEnd = 2; s.bars[7].ending = [2];
    for (const b of [4, 5, 6, 7]) expect(scopeFromSelection(s, cur(b), null, "segment")).toMatchObject({ kind: "segment", fromBar: id(s, 4), toBar: id(s, 7), tracks: "all" });
    expect(scopeFromSelection(s, cur(9), null, "segment")).toMatchObject({ fromBar: id(s, 8), toBar: id(s, 11) });
  });
  it("throws when a bar has no identity", () => {
    const s = make(); delete s.bars[2].id;
    expect(() => scopeFromSelection(s, cur(2), null)).toThrow(ScopeError);
  });
});

describe("contains", () => {
  it("is false for the next bar and for another track, true inside", () => {
    const s = make(), sc = scopeFromSelection(s, cur(9, 3), { bar: 8, beat: 0 });
    expect(contains(s, sc, id(s, 8), s.tracks[0].id)).toBe(true);
    expect(contains(s, sc, id(s, 9), s.tracks[0].id)).toBe(true);
    expect(contains(s, sc, id(s, 10), s.tracks[0].id)).toBe(false);
    expect(contains(s, sc, id(s, 7), s.tracks[0].id)).toBe(false);
    expect(contains(s, sc, id(s, 9), s.tracks[1].id)).toBe(false);
  });
  it("honours the tick bounds on the first and last bar", () => {
    const s = make(), sc = scopeFromSelection(s, cur(8, 2), { bar: 8, beat: 1 });
    expect(contains(s, sc, id(s, 8), s.tracks[0].id, 0)).toBe(false);
    expect(contains(s, sc, id(s, 8), s.tracks[0].id, Q)).toBe(true);
    expect(contains(s, sc, id(s, 8), s.tracks[0].id, 3 * Q - 1)).toBe(true);
    expect(contains(s, sc, id(s, 8), s.tracks[0].id, 3 * Q)).toBe(false);
    expect(contains(s, sc, id(s, 8), s.tracks[0].id)).toBe(true);
  });
  it("is false for ids the song does not have", () => {
    const s = make(), sc = scopeFromSelection(s, cur(1), null, "song");
    expect(contains(s, sc, "zz", s.tracks[0].id)).toBe(false);
    expect(contains(s, sc, id(s, 1), "zz")).toBe(false);
  });
});

describe("summary and names", () => {
  it("summary lists bars from 1, sections and track names", () => {
    const s = make(); s.bars[8].section = "Ritornello";
    const sc = scopeFromSelection(s, cur(11, 3), { bar: 8, beat: 0 });
    expect(summary(s, sc)).toMatchObject({ bars: [9, 12], sections: ["Ritornello"], tracks: ["Chitarra solista"] });
  });
  it("suggestName for bars 9-12 of Ritornello on Chitarra solista mentions all three", () => {
    const s = make(); s.bars[8].section = "Ritornello";
    const n = suggestName(s, scopeFromSelection(s, cur(11, 3), { bar: 8, beat: 0 }));
    expect(n).toContain("Ritornello"); expect(n).toContain("9-12"); expect(n).toContain("Chitarra solista");
  });
  it("a scope over every track says so instead of listing them", () => {
    const s = make();
    expect(summary(s, scopeFromSelection(s, cur(0), null, "song")).tracks).toEqual(["Chitarra solista", "Basso"]);
    expect(suggestName(s, scopeFromSelection(s, cur(0), null, "song"))).toContain("tutte le tracce");
  });
});

describe("extend", () => {
  it("adds only new bars and tracks and reports them", () => {
    const s = make(), a = scopeFromSelection(s, cur(3, 3), { bar: 2, beat: 0 });
    const to = { ...a, toBar: id(s, 5), tracks: "all" as const };
    const r = extend(s, a, to);
    expect(r.added).toEqual({ bars: [id(s, 4), id(s, 5)], tracks: [s.tracks[1].id] });
    expect(r.scope).toMatchObject({ fromBar: id(s, 2), toBar: id(s, 5), tracks: "all" });
  });
  it("extending to the same scope adds nothing", () => {
    const s = make(), a = scopeFromSelection(s, cur(3, 3), { bar: 2, beat: 0 });
    expect(extend(s, a, a)).toEqual({ scope: a, added: { bars: [], tracks: [] } });
  });
  it("shrinking is rejected", () => {
    const s = make(), a = scopeFromSelection(s, cur(3, 3), { bar: 2, beat: 0 });
    expect(() => extend(s, a, { ...a, toBar: id(s, 2) })).toThrow(ScopeError);
    expect(() => extend(s, { ...a, tracks: "all" }, a)).toThrow(ScopeError);
    expect(() => extend(s, a, { ...a, fromBar: id(s, 3) })).toThrow(ScopeError);
  });
});

describe("expandForStructural", () => {
  it("over a repeat block returns the whole block and every track", () => {
    const s = make(); s.bars[4].repeatStart = true; s.bars[7].repeatEnd = 2;
    const a = scopeFromSelection(s, cur(5), null);
    const sc = expandForStructural(s, a, { bars: [id(s, 5)], tracks: [s.tracks[0].id] });
    expect(sc).toEqual({ kind: "segment", fromBar: id(s, 4), toBar: id(s, 7), tracks: "all" });
  });
  it("keeps what the scope already covered when it reaches beyond the segment", () => {
    const s = make(); s.bars[4].repeatStart = true; s.bars[7].repeatEnd = 2;
    const wide = { ...scopeFromSelection(s, cur(5), null, "measures"), fromBar: id(s, 2), toBar: id(s, 9) };
    expect(expandForStructural(s, wide, { bars: [id(s, 5)], tracks: [] })).toMatchObject({ fromBar: id(s, 2), toBar: id(s, 9), tracks: "all" });
  });
  it("with no repeat it keeps the scope's bars and widens to every track", () => {
    const s = make(); s.bars[4].section = "B"; s.bars[8].section = "C";
    expect(expandForStructural(s, scopeFromSelection(s, cur(5), null), { bars: [id(s, 5)], tracks: [] })).toEqual({ kind: "segment", fromBar: id(s, 5), toBar: id(s, 5), tracks: "all" });
  });
  it("a change in a bar the song does not have is an error", () => {
    const s = make();
    expect(() => expandForStructural(s, scopeFromSelection(s, cur(1), null), { bars: ["zz"], tracks: [] })).toThrow(ScopeError);
  });
});
