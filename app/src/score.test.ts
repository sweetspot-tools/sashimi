import { describe, expect, it } from "vitest";
import { bt, songOf } from "./fixtures";
import { Beat, Note, Song } from "./model";
import { parseScore, serializeScore } from "./score";
import { BEAT, NOTE } from "./snapshot";

const sample = (): Song => {
  const s = songOf([[[[bt(4, "6/0"), bt(4, "5/2 4/2"), bt(2)]], [[bt(1, "1/12")]]]]);
  s.bars[1].section = "Strofa"; s.bars[1].link = "L1";
  return s;
};

describe("serializeScore", () => {
  it("serialize_is_canonical: key order does not change the output", () => {
    const a = sample();
    const b = JSON.parse(JSON.stringify(a), (_k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v)) as Song;
    expect(serializeScore(a)).toBe(serializeScore(b));
  });
  it("drops undefined fields", () => {
    const s = sample();
    (s.bars[0] as unknown as Record<string, unknown>).section = undefined;
    expect(serializeScore(s)).not.toContain("undefined");
    expect(serializeScore(s)).toBe(serializeScore(JSON.parse(JSON.stringify(s)) as Song));
  });
});

describe("parseScore", () => {
  it("roundtrip_preserves_every_note_and_beat_field", () => {
    const note: Record<string, unknown> = { s: 2, f: 5 };
    for (const k of Object.keys(NOTE) as (keyof Note)[]) if (k !== "s" && k !== "f") note[k] = k === "accent" ? "heavy" : true;
    const beat: Record<string, unknown> = { d: 8, notes: [note], tup: [3, 2] };
    for (const k of Object.keys(BEAT) as (keyof Beat)[]) if (k !== "d") beat[k] = k === "dots" ? 1 : k === "text" || k === "chord" ? "x" : true;
    const s = sample();
    s.tracks[0].bars[0] = [[beat as unknown as Beat]];
    const back = parseScore(serializeScore(s));
    expect(back).toEqual(s);
    const n = back.tracks[0].bars[0][0][0].notes[0] as unknown as Record<string, unknown>;
    for (const k of Object.keys(NOTE)) expect(n[k], `note field ${k}`).toBeDefined();
    const b = back.tracks[0].bars[0][0][0] as unknown as Record<string, unknown>;
    for (const k of Object.keys(BEAT)) expect(b[k], `beat field ${k}`).toBeDefined();
  });
  it("roundtrip_preserves_links_and_sections", () => {
    const s = sample();
    const back = parseScore(serializeScore(s));
    expect(back.bars[1].section).toBe("Strofa");
    expect(back.bars[1].link).toBe("L1");
    expect(back.tracks[0].id).toBe(s.tracks[0].id);
  });
  it("keeps an invalid provisional state: a bar with too many beats", () => {
    const s = sample();
    s.tracks[0].bars[0] = [Array.from({ length: 7 }, () => bt(4, "6/0"))];
    expect(parseScore(serializeScore(s))).toEqual(s);
  });
  it("parse_rejects_wrong_shape_with_message", () => {
    expect(() => parseScore("not json")).toThrow(/documento/i);
    expect(() => parseScore("[]")).toThrow(/documento/i);
    expect(() => parseScore(JSON.stringify({ title: "x", artist: "", bars: [], tracks: "no" }))).toThrow(/tracce/i);
    const bad = sample();
    (bad.tracks[0].bars[0][0][0] as unknown as Record<string, unknown>).notes = "no";
    expect(() => parseScore(JSON.stringify(bad))).toThrow(/battuta 1/i);
    const short = sample();
    short.tracks[0].bars.pop();
    expect(() => parseScore(JSON.stringify(short))).toThrow(/battute/i);
  });
});
