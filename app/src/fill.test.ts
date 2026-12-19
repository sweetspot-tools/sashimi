import { describe, expect, it } from "vitest";
import { convertFillToRests, fillIn, fillOf } from "./fill";
import { compilePlay } from "./perfplan";
import { Q, type Song, barContentTicks, emptySong, newTrack, voiceTicks } from "./model";

const half = (): Song => { const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 2, notes: [{ s: 0, f: 0 }] }]]; return s; };

describe("fillOf", () => {
  it("an underfull used voice reports the missing tail", () => expect(fillOf(half(), 0, 0, 0)).toEqual({ at: 2 * Q, len: 2 * Q }));
  it("a completely unused voice shows no fill", () => expect(fillOf(emptySong(), 0, 0, 0)).toBeNull());
  it("a full bar shows no fill", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 1, notes: [] }]];
    expect(fillOf(s, 0, 0, 0)).toBeNull();
  });
  it("an overfull voice shows no fill", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 1, notes: [] }, { d: 4, notes: [] }]];
    expect(fillOf(s, 0, 0, 0)).toBeNull();
  });
  it("a voice of rests only is used and gets its fill", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [] }]];
    expect(fillOf(s, 0, 0, 0)).toEqual({ at: Q, len: 3 * Q });
  });
  it("each voice has its own fill", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 2, notes: [{ s: 0, f: 0 }] }], [{ d: 4, notes: [{ s: 1, f: 0 }] }], []];
    expect(fillOf(s, 0, 0, 0)).toEqual({ at: 2 * Q, len: 2 * Q });
    expect(fillOf(s, 0, 0, 1)).toEqual({ at: Q, len: 3 * Q });
    expect(fillOf(s, 0, 0, 2)).toBeNull();
  });
  it("a missing voice, track or bar gives nothing", () => {
    const s = half();
    expect(fillOf(s, 0, 0, 5)).toBeNull();
    expect(fillOf(s, 0, 99, 0)).toBeNull();
    expect(fillOf(s, 3, 0, 0)).toBeNull();
    expect(fillOf(s, -1, 0, 0)).toBeNull();
  });
  it("a track bar that the song does not have gives nothing", () => {
    const s = half(); s.tracks[0].bars.push([[{ d: 4, notes: [{ s: 0, f: 0 }] }]]);
    expect(fillOf(s, 0, s.bars.length, 0)).toBeNull();
  });
  it("follows the meter of the bar", () => {
    const s = half(); s.bars[0].ts = [3, 4];
    expect(fillOf(s, 0, 0, 0)).toEqual({ at: 2 * Q, len: Q });
    s.bars[0].ts = [2, 4];
    expect(fillOf(s, 0, 0, 0)).toBeNull();
  });
  it("a pickup bar is as long as its longest voice, in any track", () => {
    const s = emptySong(); s.bars[0].pickup = true; s.tracks.push(newTrack("bass", "Basso", 8, "#000"));
    s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0 }] }]];
    s.tracks[1].bars[0] = [[{ d: 2, notes: [{ s: 0, f: 0 }] }]];
    expect(barContentTicks(s, 0)).toBe(2 * Q);
    expect(fillOf(s, 0, 0, 0)).toEqual({ at: Q, len: Q });
    expect(fillOf(s, 1, 0, 0)).toBeNull();
  });
  it("the fill is not part of the performance plan", () => {
    expect(compilePlay(half()).notes).toHaveLength(1);
  });
});

describe("fillIn", () => {
  it("gives the tail up to the cap for a used voice", () => {
    expect(fillIn([[{ d: 4, notes: [] }]], 0, 4 * Q)).toEqual({ at: Q, len: 3 * Q });
    expect(fillIn([[{ d: 1, notes: [] }]], 0, 4 * Q)).toBeNull();
    expect(fillIn([[]], 0, 4 * Q)).toBeNull();
    expect(fillIn([[{ d: 4, notes: [] }]], 2, 4 * Q)).toBeNull();
  });
  it("tuplets that add up to the bar leave no fill", () => {
    expect(fillIn([[{ d: 4, notes: [], tup: [3, 2] }, { d: 4, notes: [], tup: [3, 2] }, { d: 4, notes: [], tup: [3, 2] }, { d: 4, notes: [] }, { d: 4, notes: [] }]], 0, 4 * Q)).toBeNull();
  });
});

describe("convertFillToRests", () => {
  it("converting to rests makes the voice full", () => {
    const s = half();
    expect(convertFillToRests(s, 0, 0, 0)).toBe(true);
    expect(fillOf(s, 0, 0, 0)).toBeNull();
    expect(voiceTicks(s.tracks[0].bars[0][0])).toBe(4 * Q);
    expect(s.tracks[0].bars[0][0].slice(1)).toEqual([{ d: 2, notes: [] }]);
  });
  it("the first beat is untouched and the rests carry no notes", () => {
    const s = half(); const first = s.tracks[0].bars[0][0][0];
    convertFillToRests(s, 0, 0, 0);
    expect(s.tracks[0].bars[0][0][0]).toBe(first);
    expect(s.tracks[0].bars[0][0].slice(1).every(b => b.notes.length === 0)).toBe(true);
  });
  it("uses rests that sit on the beat: a quarter then a half after one quarter", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0 }] }]];
    convertFillToRests(s, 0, 0, 0);
    expect(s.tracks[0].bars[0][0].slice(1).map(b => b.d)).toEqual([4, 2]);
    expect(voiceTicks(s.tracks[0].bars[0][0])).toBe(4 * Q);
  });
  it("fills an odd gap with the smallest rests it can", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 2, notes: [{ s: 0, f: 0 }] }, { d: 8, notes: [{ s: 0, f: 0 }] }]];
    convertFillToRests(s, 0, 0, 0);
    expect(s.tracks[0].bars[0][0].slice(2).map(b => b.d)).toEqual([8, 4]);
    expect(fillOf(s, 0, 0, 0)).toBeNull();
  });
  it("a gap that falls off every rest grid stays a fill and nothing is written", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 2, notes: [], tup: [41, 40] }, { d: 2, notes: [], tup: [41, 40] }]];
    const gap = fillOf(s, 0, 0, 0)!, before = JSON.stringify(s);
    expect(gap.len).toBeGreaterThan(0);
    expect(convertFillToRests(s, 0, 0, 0)).toBe(false);
    expect(JSON.stringify(s)).toBe(before);
  });
  it("changes nothing when there is no fill", () => {
    const s = emptySong(), before = JSON.stringify(s);
    expect(convertFillToRests(s, 0, 0, 0)).toBe(false);
    expect(JSON.stringify(s)).toBe(before);
    const full = emptySong(); full.tracks[0].bars[0] = [[{ d: 1, notes: [] }]];
    expect(convertFillToRests(full, 0, 0, 0)).toBe(false);
  });
  it("never writes a rest longer than the gap, even when it sits on the beat", () => {
    const s = half(); s.bars[0].ts = [3, 4];
    expect(convertFillToRests(s, 0, 0, 0)).toBe(true);
    expect(s.tracks[0].bars[0][0].slice(1).map(b => b.d)).toEqual([4]);
    expect(voiceTicks(s.tracks[0].bars[0][0])).toBe(3 * Q);
  });
  it("only the chosen voice changes", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 2, notes: [{ s: 0, f: 0 }] }], [{ d: 2, notes: [{ s: 1, f: 0 }] }]];
    convertFillToRests(s, 0, 0, 1);
    expect(fillOf(s, 0, 0, 0)).not.toBeNull();
    expect(fillOf(s, 0, 0, 1)).toBeNull();
  });
});
