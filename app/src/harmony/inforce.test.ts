import { describe, expect, it } from "vitest";
import { Song, emptySong, newTrack } from "../model";
import { chordInForce } from "./inforce";

const song = (): Song => { const s = emptySong(); while (s.bars.length < 4) s.bars.push({ ts: [4, 4], key: 0 }); s.tracks = [newTrack("keys", "A", 4, "#000"), newTrack("keys", "B", 4, "#000")]; return s; };
const beats = (...chords: (string | undefined)[]) => chords.map(c => ({ d: 4 as const, notes: [{ s: 0, f: 60 }], ...(c ? { chord: c } : {}) }));
const at = (bar: number, beat: number, track = 0) => ({ track, bar, voice: 0, beat });

describe("authored chord in force", () => {
  it("is the last symbol at or before the cursor", () => {
    const s = song(); s.tracks[0].bars[0] = [beats("C", undefined, "G", undefined)];
    expect(chordInForce(s, at(0, 1))?.chord.root).toBe(0);
    expect(chordInForce(s, at(0, 2))?.chord.root).toBe(7);
    expect(chordInForce(s, at(1, 0))?.chord.root).toBe(7);
  });
  it("is none before any symbol", () => {
    const s = song(); s.tracks[0].bars[1] = [beats("C")];
    expect(chordInForce(s, at(0, 0))).toBeUndefined();
  });
  it("N.C. ends the chord in force", () => {
    const s = song(); s.tracks[0].bars[0] = [beats("C", undefined, "N.C.", undefined)];
    expect(chordInForce(s, at(0, 1))?.chord.root).toBe(0);
    expect(chordInForce(s, at(0, 3))).toBeUndefined();
    expect(chordInForce(s, at(1, 0))).toBeUndefined();
  });
  it("a symbol that cannot be read also ends it, it does not let the earlier one stand", () => {
    const s = song(); s.tracks[0].bars[0] = [beats("C", "Xyz")];
    expect(chordInForce(s, at(0, 1))).toBeUndefined();
  });
  it("another track is searched only up to the cursor, never a later symbol", () => {
    const s = song(); s.tracks[0].bars[0] = [beats(undefined, undefined, undefined, undefined)]; s.tracks[1].bars[0] = [beats(undefined, undefined, "G", undefined)];
    expect(chordInForce(s, at(0, 1))).toBeUndefined();
    expect(chordInForce(s, at(0, 2))?.chord.root).toBe(7);
    expect(chordInForce(s, at(1, 0))?.chord.root).toBe(7);
  });
  it("the cursor's own track wins over another", () => {
    const s = song(); s.tracks[0].bars[0] = [beats("C")]; s.tracks[1].bars[0] = [beats("G")];
    expect(chordInForce(s, at(0, 0))?.chord.root).toBe(0);
    expect(chordInForce(s, at(0, 0, 1))?.chord.root).toBe(7);
  });
  it("a cursor on a track without symbols falls to another track's", () => {
    const s = song(); s.tracks[1].bars[0] = [beats("D")];
    expect(chordInForce(s, at(0, 0))?.chord.root).toBe(2);
  });
});
