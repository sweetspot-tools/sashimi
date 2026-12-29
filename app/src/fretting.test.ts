import { describe, expect, it } from "vitest";
import { newTrack } from "./model";
import { realize } from "./fretting";

const guitar = () => newTrack("electric", "Chitarra", 4, "#000");
const bass = () => newTrack("bass", "Basso", 4, "#000");

describe("realize", () => {
  it("realizes drum and keys pitches without fretting", () => {
    expect(realize(newTrack("drums", "Batteria", 4, "#000"), 38, [], 3)).toEqual({ s: 0, f: 38 });
    const k = realize(newTrack("keys", "Piano", 4, "#000"), 60, [], 3);
    expect("error" in k).toBe(false);
    expect((k as { f: number }).f).toBe(60);
  });
  it("keeps an explicit string and fret", () => {
    expect(realize(guitar(), 64, [], 3, { s: 1, f: 5 })).toEqual({ s: 1, f: 5 });
  });
  it("rejects a fixed fret that changes the pitch", () => {
    expect(realize(guitar(), 64, [], 3, { s: 1, f: 6 })).toEqual({ error: "constraint-impossible" });
  });
  it("bass 4 string cannot reach E1 below", () => {
    expect(realize(bass(), 27, [], 3)).toEqual({ error: "unreachable" });
  });
  it("used string is refused", () => {
    expect(realize(guitar(), 64, [0], 3, { s: 0 })).toEqual({ error: "string-taken" });
  });
  it("places the nearest free string like the editor does when nothing is fixed", () => {
    const t = guitar();
    expect(realize(t, 64, [], 0)).toEqual({ s: 0, f: 0 });
    expect(realize(t, 64, [], 3)).toEqual({ s: 1, f: 5 });
    expect(realize(t, 64, [0], 3)).toEqual({ s: 1, f: 5 });
  });
  it("only a fixed string finds the fret on it", () => {
    expect(realize(guitar(), 64, [], 3, { s: 2, f: undefined })).toEqual({ s: 2, f: 9 });
  });
  it("only a fixed fret finds the string that gives the pitch", () => {
    expect(realize(guitar(), 64, [], 3, { f: 5 })).toEqual({ s: 1, f: 5 });
  });
  it("a fixed fret no free string can sound is impossible", () => {
    expect(realize(guitar(), 64, [], 3, { f: 7 })).toEqual({ error: "constraint-impossible" });
  });
  it("a fixed string that cannot reach the pitch is impossible", () => {
    expect(realize(guitar(), 40, [], 3, { s: 0 })).toEqual({ error: "constraint-impossible" });
  });
  it("a fixed string past the twenty-fourth fret is impossible", () => {
    expect(realize(guitar(), 70, [], 3, { s: 5 })).toEqual({ error: "constraint-impossible" });
  });
  it("a fixed string that does not exist is impossible", () => {
    expect(realize(guitar(), 64, [], 3, { s: 9 })).toEqual({ error: "constraint-impossible" });
  });
  it("every string taken is string-taken, not unreachable", () => {
    expect(realize(guitar(), 64, [0, 1, 2, 3, 4, 5], 3)).toEqual({ error: "string-taken" });
  });
  it("a pitch no string reaches is unreachable even when some strings are taken", () => {
    expect(realize(guitar(), 20, [0], 3)).toEqual({ error: "unreachable" });
  });
  it("respects the capo", () => {
    const t = guitar(); t.capo = 2;
    expect(realize(t, 66, [], 3, { s: 0 })).toEqual({ s: 0, f: 0 });
  });
  it("on a drum track a fixed fret that is not the note is impossible", () => {
    expect(realize(newTrack("drums", "Batteria", 4, "#000"), 38, [], 3, { f: 40 })).toEqual({ error: "constraint-impossible" });
  });
});
