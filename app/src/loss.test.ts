import { describe, expect, it } from "vitest";
import { bt, songOf } from "./fixtures";
import { BAR_LOSS, BEAT_LOSS, NOTE_LOSS, TargetSupport, analyzeLoss, fullSupport, levelOf } from "./loss";
import { Bar, Beat, Note, Song } from "./model";
import { BEAT, NOTE } from "./snapshot";

const bars = (n = 4) => Array.from({ length: n }, () => [[bt(4, "6/0"), bt(4, "5/2"), bt(4, "4/2"), bt(4, "3/0")]]);
const song = (): Song => {
  const s = songOf([bars(), bars()]);
  s.bars[0].section = "Intro"; s.bars[2].section = "Strofa"; s.bars[2].link = "L";
  return s;
};
const without = (t: TargetSupport, ...drop: string[]): TargetSupport => {
  const sets = { ...t, notes: new Set(t.notes), beats: new Set(t.beats), bars: new Set(t.bars) };
  for (const d of drop) { sets.notes.delete(d as keyof Note); sets.beats.delete(d as keyof Beat); sets.bars.delete(d as keyof Bar); }
  return sets;
};
const deepFreeze = <T>(o: T): T => { if (o && typeof o === "object") { Object.values(o).forEach(deepFreeze); Object.freeze(o); } return o; };

describe("analyzeLoss", () => {
  it("lossless_when_target_supports_everything", () => {
    const s = song();
    s.tracks[0].bars[1][0][0].notes[0].bend = 2;
    const r = analyzeLoss(s, fullSupport("native"));
    expect(r.lossy).toBe(false);
    expect(r.entries).toEqual([]);
  });
  it("unsupported_note_effect_is_omitted_and_located", () => {
    const s = song();
    s.tracks[1].bars[3][0][1].notes[0].bend = 2;
    const r = analyzeLoss(s, without(fullSupport("gp5"), "bend"));
    expect(r.lossy).toBe(true);
    expect(r.entries).toEqual([expect.objectContaining({ category: "omitted", feature: "bend", track: 1, bar: 3, count: 1 })]);
  });
  it("counts every occurrence in a bar as one entry", () => {
    const s = song();
    for (const b of s.tracks[0].bars[0][0]) b.notes[0].palmMute = true;
    const r = analyzeLoss(s, without(fullSupport("t"), "palmMute"));
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0].count).toBe(4);
  });
  it("groups_by_section_and_feature", () => {
    const s = song();
    s.tracks[0].bars[0][0][0].notes[0].bend = 1;   // Intro
    s.tracks[0].bars[3][0][0].notes[0].bend = 1;   // Strofa
    s.tracks[0].bars[3][0][1].notes[0].vibrato = "wide";
    const r = analyzeLoss(s, without(fullSupport("t"), "bend", "vibrato"));
    expect([...r.bySection().keys()].sort()).toEqual(["Intro", "Strofa"]);
    expect(r.bySection().get("Strofa")).toHaveLength(2);
    expect([...r.byFeature().keys()].sort()).toEqual(["bend", "vibrato"]);
    expect(r.byFeature().get("bend")).toHaveLength(2);
  });
  it("link_group_carried_into_entries", () => {
    const s = song();
    s.tracks[0].bars[3][0][0].notes[0].bend = 1;
    s.tracks[0].bars[0][0][0].notes[0].bend = 1;
    const r = analyzeLoss(s, without(fullSupport("t"), "bend"));
    expect(r.entries.find(e => e.bar === 3)?.group).toBe("L");
    expect(r.entries.find(e => e.bar === 0)?.group).toBeNull();
  });
  it("extra_strings_are_lost", () => {
    const s = song();
    s.tracks[0].strings = [64, 59, 55, 50, 45, 40, 35];
    s.tracks[0].bars[1][0][0].notes = [{ s: 6, f: 0 }];
    const r = analyzeLoss(s, { ...fullSupport("gp5"), maxStrings: 6 });
    expect(r.entries).toEqual([expect.objectContaining({ category: "lost", feature: "string", track: 0, bar: 1, count: 1 })]);
  });
  it("tracks beyond the target limit are lost", () => {
    const r = analyzeLoss(song(), { ...fullSupport("t"), maxTracks: 1 });
    expect(r.entries).toEqual([expect.objectContaining({ category: "lost", feature: "track", track: 1 })]);
  });
  it("unsupported beat and bar features are reported where they are", () => {
    const s = song();
    s.tracks[0].bars[2][0][0].text = "ciao";
    s.bars[1].repeatStart = true;
    const r = analyzeLoss(s, without(fullSupport("t"), "text", "repeatStart"));
    expect(r.entries.map(e => [e.feature, e.bar, e.track])).toEqual([["repeatStart", 1, -1], ["text", 2, 0]]);
  });
  it("structure that the target cannot hold is reinterpreted, not dropped", () => {
    const s = song();
    const r = analyzeLoss(s, without(fullSupport("gp5"), "link"));
    expect(r.entries).toEqual([expect.objectContaining({ category: "reinterpreted", feature: "link", bar: 2, track: -1 })]);
  });
  it("analyze_does_not_mutate_song", () => {
    const s = song();
    s.tracks[0].bars[0][0][0].notes[0].bend = 1;
    const before = JSON.stringify(s);
    deepFreeze(s);
    const r = analyzeLoss(s, without(fullSupport("t"), "bend")); // a write to the frozen song would throw
    expect(r.lossy).toBe(true);
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe("classification tables", () => {
  it("every_note_field_is_classified", () => {
    for (const k of Object.keys(NOTE)) expect(NOTE_LOSS[k as keyof Note], `note field ${k}`).toBeTruthy();
  });
  it("every beat field is classified", () => {
    for (const k of Object.keys(BEAT)) expect(BEAT_LOSS[k as keyof Omit<Beat, "notes" | "tup">], `beat field ${k}`).toBeTruthy();
    expect(BEAT_LOSS.tup).toBeTruthy();
  });
  it("a bar identity is internal and never reported as a loss", () => {
    const s = songOf([bars(), bars()]);
    s.bars.forEach((b, i) => { b.id = "b" + i; });
    expect(analyzeLoss(s, without(fullSupport("t"), "id")).entries.filter(e => e.feature === "id")).toEqual([]);
  });
  it("note and beat identities are internal and never reported as a loss", () => {
    const s = songOf([bars(), bars()]);
    s.tracks[0].bars[0] = [[{ id: "e1", d: 4, notes: [{ id: "n1", s: 0, f: 3 }] }]];
    const r = analyzeLoss(s, without(fullSupport("t"), "id"));
    expect(r.entries.filter(e => e.feature === "id")).toEqual([]);
  });
  it("every bar field is classified", () => {
    const sample: Bar = { id: "b1", ts: [4, 4], key: 0, section: "s", link: "l", apart: [], frozen: true, tempo: 1, repeatStart: true, repeatEnd: 2, ending: [1], double: true, sign: "coda" };
    for (const k of Object.keys(sample)) expect(BAR_LOSS[k as keyof Bar], `bar field ${k}`).toBeTruthy();
  });
  it("read-side issue levels map onto the six categories", () => {
    expect(levelOf("approx")).toBe("approximated");
    expect(levelOf("missing")).toBe("omitted");
    expect(levelOf("lost")).toBe("lost");
  });
});
