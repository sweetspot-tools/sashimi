import { describe, expect, it } from "vitest";
import { exportTempoMap } from "./tempomap";
import { PPQ, compilePlay } from "./perfplan";
import { Q, demoSong, emptySong, setRepeat } from "./model";
import { parseSmf } from "./smf";

describe("exportTempoMap", () => {
  it("contains no notes and one track", () => {
    const p = parseSmf(exportTempoMap(compilePlay(demoSong())));
    expect(p.format).toBe(1);
    expect(p.tracks).toHaveLength(1);
    expect(p.tracks[0].some(e => e.type === "on" || e.type === "off")).toBe(false);
  });
  it("ends exactly at the unrolled duration", () => {
    const plan = compilePlay(demoSong());
    const t = parseSmf(exportTempoMap(plan)).tracks[0];
    expect(t.at(-1)).toMatchObject({ type: "end", at: Math.round(((plan.leadTicks + plan.durationTicks) * PPQ) / Q) });
  });
  it("contains tempo, meter, key and section markers at performance positions", () => {
    const t = parseSmf(exportTempoMap(compilePlay(demoSong()))).tracks[0];
    expect(t.filter(e => e.type === "tempo").map(e => (e as { usPerQuarter: number }).usPerQuarter)).toEqual([555556, 517241]);
    expect(t.filter(e => e.type === "marker").map(e => (e as { text: string }).text)).toEqual(["Intro", "Strofa", "Strofa", "Ritornello", "Solo"]);
    expect(t.find(e => e.type === "key")).toMatchObject({ sf: 1 });
  });
  it("a pickup shifts everything by the missing silence", () => {
    const s = emptySong(); s.bars[0].pickup = true; s.bars[1].marker = "A"; s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0 }] }]];
    const t = parseSmf(exportTempoMap(compilePlay(s))).tracks[0];
    expect(t.find(e => e.type === "marker")!.at).toBe(4 * PPQ);
  });
  it("a range marker exports only its start", () => {
    const s = emptySong(); s.bars[1].marker = "Hook"; s.bars[1].markerEnd = 3;
    const m = parseSmf(exportTempoMap(compilePlay(s))).tracks[0].filter(e => e.type === "marker");
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ text: "Hook", at: 4 * PPQ });
  });
  it("the meter and the key at the start sit on tick zero even after a pickup", () => {
    const s = emptySong(); s.bars[0].pickup = true; s.bars[0].ts = [3, 4]; s.bars[0].key = 2;
    s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0 }] }]];
    const t = parseSmf(exportTempoMap(compilePlay(s))).tracks[0];
    expect(t.find(e => e.type === "meter")).toEqual({ at: 0, type: "meter", num: 3, den: 4 });
    expect(t.find(e => e.type === "key")).toEqual({ at: 0, type: "key", sf: 2 });
  });
  it("a meter and key change land on their bar in the unrolled timeline, once per change", () => {
    const s = emptySong(); s.bars[2].ts = [6, 8]; s.bars[3].ts = [6, 8]; s.bars[4].key = -2;
    const t = parseSmf(exportTempoMap(compilePlay(s))).tracks[0];
    expect(t.filter(e => e.type === "meter")).toEqual([{ at: 0, type: "meter", num: 4, den: 4 }, { at: 8 * PPQ, type: "meter", num: 6, den: 8 }, { at: 14 * PPQ, type: "meter", num: 4, den: 4 }]);
    expect(t.filter(e => e.type === "key").map(e => [e.at, (e as { sf: number }).sf])).toEqual([[0, 0], [14 * PPQ, -2], [18 * PPQ, 0]]);
  });
  it("repeats are unrolled: a marker in a repeated bar appears on both passes", () => {
    const s = emptySong(); s.bars[0].marker = "Tema"; setRepeat(s.bars, 0, 0, 2);
    const m = parseSmf(exportTempoMap(compilePlay(s))).tracks[0].filter(e => e.type === "marker");
    expect(m.map(e => e.at)).toEqual([0, 4 * PPQ]);
  });
  it("a section name and a marker on the same bar are both written, with their own names", () => {
    const s = emptySong(); s.bars[0].section = "Strofa"; s.bars[0].marker = "Attacco";
    const m = parseSmf(exportTempoMap(compilePlay(s))).tracks[0].filter(e => e.type === "marker").map(e => (e as { text: string }).text);
    expect(m).toEqual(["Strofa", "Attacco"]);
  });
  it("is deterministic", () => expect(exportTempoMap(compilePlay(demoSong()))).toEqual(exportTempoMap(compilePlay(demoSong()))));
});

describe("a pickup in the middle of the song", () => {
  it("the bar grid of the file follows the shortened bar and the written meter comes back", () => {
    const s = emptySong(); s.bars[2].section = "B"; s.bars[2].pickup = true;
    s.tracks[0].bars[2] = [[{ d: 4, notes: [{ s: 0, f: 0 }] }]];
    const meters = parseSmf(exportTempoMap(compilePlay(s))).tracks[0].filter(e => e.type === "meter");
    expect(meters.map(e => e.type === "meter" && [e.at, e.num, e.den])).toEqual([[0, 4, 4], [2 * 4 * PPQ, 1, 4], [2 * 4 * PPQ + PPQ, 4, 4]]);
  });
});

