import { describe, expect, it } from "vitest";
import { analyzeLoss, fullSupport, isMaterial } from "./loss";
import { compareSongs } from "./lossdiff";
import { bt, songOf } from "./fixtures";
import type { Beat, Note, Song } from "./model";

/** Un movimento con una nota sola e le sue caratteristiche. */
const one = (d: Beat["d"], s: number, f: number, note: Partial<Note> = {}, beat: Partial<Beat> = {}): Beat => ({ d, ...beat, notes: [{ s, f, ...note }] });

/** Three bars: a bend in bar 2, a tuplet in bar 1, a repeat around bar 0 to 1. */
const rich = (): Song => {
  const s = songOf([[
    [[bt(4, "6/0"), bt(8, "5/2 4/2")]],
    [[one(8, 5, 3, { tie: true }), bt(8, "6/5", { tup: [3, 2] })]],
    [[one(4, 4, 2, { bend: 4, vibrato: "slight" })]],
  ]]);
  s.bars[0].repeatStart = true;
  s.bars[1].repeatEnd = 2;
  return s;
};

describe("compareSongs", () => {
  it("identical songs have no items", () => {
    const s = rich(), r = compareSongs(s, structuredClone(s));
    expect(r.entries).toEqual([]);
    expect(r.material).toBe(false);
    expect(r.lossy).toBe(false);
  });
  it("equivalent serialization is not a loss", () => {
    const s = rich(), back = structuredClone(s);
    const beat = back.tracks[0].bars[0][0][1];
    beat.notes.reverse();
    // same data, other key order, and a false flag written out
    back.tracks[0].bars[1][0][0] = Object.fromEntries(Object.entries(back.tracks[0].bars[1][0][0]).reverse()) as never;
    back.tracks[0].bars[0][0][0].notes[0].ghost = false;
    expect(compareSongs(s, back).entries).toEqual([]);
  });
  it("identities are not compared", () => {
    const s = rich(), back = structuredClone(s);
    back.tracks[0].bars[0][0][0].id = "other";
    back.bars[0].id = "other";
    back.tracks[0].id = "other";
    expect(compareSongs(s, back).entries).toEqual([]);
  });
  it("a dropped bend is deleted and material", () => {
    const s = rich(), back = structuredClone(s);
    delete back.tracks[0].bars[2][0][0].notes[0].bend;
    const r = compareSongs(s, back);
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0]).toMatchObject({ category: "omitted", feature: "bend", track: 0, bar: 2, material: true, count: 1 });
    expect(r.material).toBe(true);
    expect(r.lossy).toBe(true);
  });
  it("a changed duration and a changed tuplet are approximations", () => {
    const s = rich(), back = structuredClone(s);
    back.tracks[0].bars[1][0][1].tup = [5, 4];
    back.tracks[0].bars[0][0][0].d = 8;
    const r = compareSongs(s, back);
    expect(r.entries.map(e => [e.feature, e.category, e.bar])).toEqual([["d", "approximated", 0], ["tup", "approximated", 1]]);
    expect(r.entries.every(e => e.before !== undefined && e.after !== undefined)).toBe(true);
  });
  it("expanded repeats are flattened", () => {
    const s = rich(), back = structuredClone(s);
    back.bars = [...back.bars, structuredClone(back.bars[0]), structuredClone(back.bars[1])];
    back.tracks[0].bars = [...back.tracks[0].bars, back.tracks[0].bars[0], back.tracks[0].bars[1]];
    back.bars.forEach(b => { delete b.repeatStart; delete b.repeatEnd; });
    const r = compareSongs(s, back);
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0]).toMatchObject({ category: "reinterpreted", feature: "repeats", material: true });
  });
  it("lost bars are lost, and the bars that remain are still compared", () => {
    const s = rich(), back = structuredClone(s);
    back.bars.pop();
    back.tracks[0].bars.pop();
    delete back.tracks[0].bars[1][0][0].notes[0].tie;
    const r = compareSongs(s, back);
    expect(r.entries.map(e => [e.feature, e.category]).sort()).toEqual([["bars", "lost"], ["tie", "approximated"]].sort());
    expect(r.material).toBe(true);
  });
  it("a missing track is lost", () => {
    const s = songOf([[[[bt(4, "6/0")]]], [[[bt(4, "6/0")]]]]);
    const back = structuredClone(s);
    back.tracks.pop();
    const r = compareSongs(s, back);
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0]).toMatchObject({ category: "lost", feature: "track", track: 1, material: true });
  });
  it("a missing or changed note is a loss", () => {
    const s = rich(), back = structuredClone(s);
    back.tracks[0].bars[0][0][1].notes.pop();
    back.tracks[0].bars[0][0][0].notes[0].f = 1;
    const r = compareSongs(s, back);
    expect(r.entries.map(e => [e.feature, e.category, e.material]).sort()).toEqual([["f", "lost", true], ["note", "lost", true]].sort());
  });
  it("lyrics and text loss is material even if non musical", () => {
    const s = rich(), withText = structuredClone(s);
    withText.tracks[0].bars[0][0][0].text = "ciao";
    const back = structuredClone(withText);
    delete back.tracks[0].bars[0][0][0].text;
    const r = compareSongs(withText, back);
    expect(r.entries[0]).toMatchObject({ feature: "text", category: "omitted", material: true });
  });
  it("a changed track colour is not material, a changed name or title is", () => {
    const s = rich();
    const colour = structuredClone(s);
    colour.tracks[0].color = "#000000";
    const c = compareSongs(s, colour);
    expect(c.entries).toHaveLength(1);
    expect(c.entries[0]).toMatchObject({ feature: "color", material: false });
    expect(c.material).toBe(false);
    expect(c.lossy).toBe(true);
    const name = structuredClone(s);
    name.tracks[0].name = "Altra";
    expect(compareSongs(s, name).material).toBe(true);
    const title = structuredClone(s);
    title.title = "Altro";
    const t = compareSongs(s, title);
    expect(t.entries[0]).toMatchObject({ feature: "title", material: true, track: -1 });
  });
  it("playback settings count: volume and pan are material", () => {
    const s = rich(), back = structuredClone(s);
    back.tracks[0].volume = 10;
    expect(compareSongs(s, back).material).toBe(true);
  });
  it("fields only Sashimi knows are reported with their own category", () => {
    const s = rich(), back = structuredClone(s);
    s.bars[0].link = "g1";
    const r = compareSongs(s, back);
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0]).toMatchObject({ feature: "link", category: "reinterpreted", track: -1, bar: 0 });
  });
  const block = (track: number, payload: string, valid = true) => ({ source: "gp5@5.10", track, bar: 0, barHash: "", payload, valid });
  it("opaque blocks the file read back are not a loss, whatever bar they were anchored to", () => {
    const s = rich(), back = structuredClone(s);
    s.opaque = [block(0, "AQID"), { ...block(1, "BAUG"), bar: 3 }];
    back.opaque = [block(0, "AQID"), block(1, "BAUG")];
    expect(compareSongs(s, back).entries).toEqual([]);
  });
  it("a valid opaque block the file did not keep is an omission, material, one per block", () => {
    const s = rich(), back = structuredClone(s);
    s.opaque = [block(0, "AQID"), block(1, "BAUG")];
    back.opaque = [block(0, "AQID")];
    const r = compareSongs(s, back);
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0]).toMatchObject({ category: "omitted", feature: "opaque", track: 1, material: true });
    // a block that came back changed is not the block that was sent
    back.opaque = [block(0, "AQID"), block(1, "XXXX")];
    expect(compareSongs(s, back).entries).toHaveLength(1);
    // the same payload under another track is not the same block
    back.opaque = [block(0, "AQID"), block(0, "BAUG")];
    expect(compareSongs(s, back).entries).toHaveLength(1);
    // none came back at all
    delete back.opaque;
    expect(compareSongs(s, back).entries).toHaveLength(2);
  });
  it("an invalidated block is reported once, by the invalidation, not as an omission", () => {
    const s = rich(), back = structuredClone(s);
    s.opaque = [block(0, "AQID", false)];
    const r = compareSongs(s, back, { opaqueInvalidated: ["gp5@5.10 traccia 1 battuta 1"] });
    expect(r.entries.map(e => e.category)).toEqual(["invalidated"]);
  });
  it("section links Sashimi makes on its own at open are reported but never block a save", () => {
    const s = rich(), back = structuredClone(s);
    s.bars[0].link = "g1";
    const r = compareSongs(s, back);
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0].material).toBe(false);
    expect(r.material).toBe(false);
  });
  it("opaque invalidation is reported", () => {
    const s = rich(), r = compareSongs(s, structuredClone(s), { opaqueInvalidated: ["page-layout"] });
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0]).toMatchObject({ category: "invalidated", feature: "opaque:page-layout", material: true });
    expect(r.material).toBe(true);
  });
  it("validation messages are reported", () => {
    const s = rich(), r = compareSongs(s, structuredClone(s), { validation: ["Il file riletto non è valido"] });
    expect(r.entries[0]).toMatchObject({ category: "lost", feature: "validation:Il file riletto non è valido", material: true });
  });
  it("counts match items, and the report groups like the pre-write analysis", () => {
    const s = rich(), back = structuredClone(s);
    delete back.tracks[0].bars[2][0][0].notes[0].bend;
    delete back.tracks[0].bars[2][0][0].notes[0].vibrato;
    back.tracks[0].color = "#000";
    const r = compareSongs(s, back);
    const c = r.counts();
    expect(Object.values(c).reduce((a, b) => a + b, 0)).toBe(r.entries.length);
    expect(c.omitted).toBe(2);
    expect([...r.byFeature().keys()].sort()).toEqual(["bend", "color", "vibrato"]);
    expect(r.entries.map(e => [e.bar, e.track])).toEqual([[0, 0], [2, 0], [2, 0]]);
  });
  it("sections and groups are named from the complete song", () => {
    const s = rich(), back = structuredClone(s);
    s.bars[2].section = "Finale";
    delete back.tracks[0].bars[2][0][0].notes[0].bend;
    const e = compareSongs(s, back).entries.find(x => x.feature === "bend")!;
    expect(e.section).toBe("Finale");
  });
  it("the pre-write analysis marks its entries material by the same rule", () => {
    const s = rich();
    const none = analyzeLoss(s, fullSupport("x"));
    expect(none.material).toBe(false);
    const weak = { ...fullSupport("x"), notes: new Set([...fullSupport("x").notes].filter(k => k !== "bend")) };
    const r = analyzeLoss(s, weak);
    expect(r.entries.find(e => e.feature === "bend")?.material).toBe(true);
    expect(r.material).toBe(true);
  });
  it("nested values compare whatever the order of their keys", () => {
    const s = rich();
    s.bars[0].tempoUnit = { d: 4, dots: 1 };
    const back = structuredClone(s);
    back.bars[0].tempoUnit = { dots: 1, d: 4 };
    expect(compareSongs(s, back).entries).toEqual([]);
  });
  it("two notes on one string match by fret, not by the order the file lists them", () => {
    const s = songOf([[[[{ d: 4, notes: [{ s: 0, f: 2 }, { s: 0, f: 5 }] }]]]]);
    const back = structuredClone(s);
    back.tracks[0].bars[0][0][0].notes.reverse();
    expect(compareSongs(s, back).entries).toEqual([]);
  });
  it("something the file gained is an approximation, not silence", () => {
    const s = rich(), back = structuredClone(s);
    back.tracks[0].bars[0][0][0].notes[0].bend = 2;
    const r = compareSongs(s, back);
    expect(r.entries).toHaveLength(1);
    expect(r.entries[0]).toMatchObject({ feature: "bend", category: "approximated" });
  });
  it("beats and tracks that were not there are reported, not ignored", () => {
    const s = rich(), back = structuredClone(s);
    back.tracks[0].bars[0][0].push(bt(4, "6/0"));
    back.tracks.push(structuredClone(back.tracks[0]));
    const r = compareSongs(s, back);
    expect(r.entries.map(e => [e.feature, e.category, e.track]).sort()).toEqual([["beat", "reinterpreted", 0], ["track", "reinterpreted", 1]]);
  });
  it("preserved is never material", () => {
    expect(isMaterial("bend", "preserved")).toBe(false);
    expect(isMaterial("bend", "omitted")).toBe(true);
    expect(isMaterial("color", "omitted")).toBe(false);
  });
});
