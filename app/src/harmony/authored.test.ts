import { describe, expect, it } from "vitest";
import { emptySong, midiOf, newTrack } from "../model";
import { restore, snapshot } from "../snapshot";
import { activeScale, keyBoundaries, setScaleDecl, soundingMidi } from "./authored";

const bars = (n: number) => emptySong().bars.slice(0, n);

describe("authored assistant scale", () => {
  it("scale applies from its bar until the next scale event", () => {
    const b = bars(6);
    setScaleDecl(b, 1, { tonic: 9, id: "pentatonic-minor" });
    setScaleDecl(b, 4, { tonic: 0, id: "major" });
    expect(activeScale(b, 0)).toBeNull();
    expect(activeScale(b, 3)).toEqual({ decl: { tonic: 9, id: "pentatonic-minor" }, from: 1 });
    expect(activeScale(b, 5)?.from).toBe(4);
  });
  it("scale and key are independent", () => {
    const b = bars(3);
    b[1].key = 2;
    b[2].key = 2;
    setScaleDecl(b, 2, { tonic: 2, id: "dorian" });
    expect(keyBoundaries(b)).toEqual([0, 1]);
    expect(keyBoundaries(bars(3).map((x, i) => ({ ...x, key: i === 1 ? 2 : 0 })))).toEqual([0, 1, 2]);
    expect(activeScale(b, 1)).toBeNull();
  });
  it("a key change does not move or remove a scale event, and the reverse", () => {
    const b = bars(4);
    setScaleDecl(b, 2, { tonic: 0, id: "major" });
    b[2].key = 3;
    expect(b[2].scale).toEqual({ tonic: 0, id: "major" });
    setScaleDecl(b, 2, null);
    expect(b[2].key).toBe(3);
  });
  it("null deletes the event at that bar and only that one", () => {
    const b = bars(5);
    setScaleDecl(b, 1, { tonic: 0, id: "major" });
    setScaleDecl(b, 3, { tonic: 7, id: "major" });
    setScaleDecl(b, 3, null);
    expect(b[3].scale).toBeUndefined();
    expect(activeScale(b, 4)?.from).toBe(1);
  });
  it("an index past the end reads the last scale in force", () => {
    const b = bars(3);
    setScaleDecl(b, 1, { tonic: 0, id: "major" });
    expect(activeScale(b, 99)?.from).toBe(1);
    expect(activeScale(b, -1)).toBeNull();
  });
  it("refuses a scale the catalog does not know, a bad tonic and a bar outside the song", () => {
    const b = bars(2);
    expect(() => setScaleDecl(b, 0, { tonic: 0, id: "made-up" })).toThrow(RangeError);
    expect(() => setScaleDecl(b, 0, { tonic: 12, id: "major" })).toThrow(RangeError);
    expect(() => setScaleDecl(b, 0, { tonic: 1.5, id: "major" })).toThrow(RangeError);
    expect(() => setScaleDecl(b, 2, { tonic: 0, id: "major" })).toThrow(RangeError);
    expect(b.every(x => x.scale === undefined)).toBe(true);
  });
  it("stores a copy: changing the declaration object later does not change the bar", () => {
    const b = bars(1), d = { tonic: 2, id: "dorian" };
    setScaleDecl(b, 0, d);
    d.tonic = 5;
    expect(b[0].scale).toEqual({ tonic: 2, id: "dorian" });
  });
  it("transposition shifts sounding pitch only", () => {
    const t = newTrack("electric", "Sax", 1, "#000");
    t.transpose = -2;
    expect(soundingMidi(t, { s: 0, f: 0 })).toBe(midiOf(t, { s: 0, f: 0 }) - 2);
    expect(midiOf(t, { s: 0, f: 0 })).toBe(64);
  });
  it("no transposition leaves the written pitch", () => {
    const t = newTrack("electric", "G", 1, "#000");
    expect(soundingMidi(t, { s: 1, f: 3 })).toBe(midiOf(t, { s: 1, f: 3 }));
  });
  it("undo snapshots keep scale and transpose", () => {
    const s = emptySong();
    setScaleDecl(s.bars, 0, { tonic: 0, id: "major" });
    s.tracks[0].transpose = 3;
    const snap = snapshot(s, null);
    const back = restore(snap, snapshot(emptySong(), null));
    expect(back.bars[0].scale).toEqual({ tonic: 0, id: "major" });
    expect(back.tracks[0].transpose).toBe(3);
  });
  it("a changed scale makes a new snapshot of the bar and an unchanged one reuses it", () => {
    const s = emptySong();
    const a = snapshot(s, null);
    expect(snapshot(s, a)).toBe(a);
    setScaleDecl(s.bars, 2, { tonic: 0, id: "major" });
    expect(snapshot(s, a)).not.toBe(a);
  });
});
