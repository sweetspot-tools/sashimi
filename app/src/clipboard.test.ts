import { describe, expect, it } from "vitest";
import { copyPayload, mapDestination, realize } from "./clipboard";
import { bt, songOf } from "./fixtures";
import { midiOf, newTrack } from "./model";
import { Selection, selectStructuralMeasure } from "./selection";

const bar = () => [[bt(4, "6/0"), bt(4, "5/2"), bt(4), bt(4)]];
const sel = (level: Selection["level"], fromTick: number, toTick: number, bars = [1, 1] as [number, number]): Selection => ({ level, from: { bar: bars[0], tick: fromTick }, to: { bar: bars[1], tick: toTick }, scope: { kind: "current" } });
const song = () => songOf([[bar(), bar(), bar()], [bar(), bar(), bar()]]);

describe("copyPayload", () => {
  it("all beats of a complete bar copy as a fragment, not a block", () => {
    const p = copyPayload(song(), sel("range", 0, 80640), [0]);
    expect(p.kind).toBe("fragment");
    if (p.kind === "fragment") expect(p.span).toBe(80640);
  });
  it("a structural measure selection copies a block", () => {
    const p = copyPayload(song(), selectStructuralMeasure(1, 1, { kind: "all" }), [0, 1]);
    expect(p.kind).toBe("block");
    if (p.kind === "block") { expect(p.bars).toHaveLength(1); expect(p.parts).toHaveLength(2); }
  });
  it("a block carries no section name and no link, so pasted copies are independent", () => {
    const s = song();
    s.bars[1].section = "Ponte"; s.bars[1].link = "xyz";
    const p = copyPayload(s, selectStructuralMeasure(1, 1, { kind: "all" }), [0]);
    if (p.kind !== "block") throw new Error("not a block");
    expect(p.bars[0].section).toBeUndefined();
    expect(p.bars[0].link).toBeUndefined();
    expect(s.bars[1].section).toBe("Ponte");
  });
  it("fragment parts keep exact offsets", () => {
    const s = songOf([[[[bt(4), bt(8), bt(8), bt(4)]]]]);
    const p = copyPayload(s, sel("range", 0, 70560, [0, 0]), [0]);
    expect(p.kind === "fragment" && p.parts[0].voices[0].map(x => x.at)).toEqual([0, 20160, 30240, 40320]);
  });
  it("a fragment taken in the middle of a bar counts offsets from its own start", () => {
    const p = copyPayload(song(), sel("range", 20160, 60480), [0]);
    expect(p.kind === "fragment" && p.parts[0].voices[0].map(x => x.at)).toEqual([0, 20160]);
    expect(p.kind === "fragment" && p.span).toBe(40320);
  });
  it("copying with scope current gives one part, scope all gives all tracks and the same span", () => {
    const one = copyPayload(song(), sel("range", 0, 80640), [0]), all = copyPayload(song(), sel("range", 0, 80640), [0, 1]);
    expect(one.kind === "fragment" && one.parts).toHaveLength(1);
    expect(all.kind === "fragment" && all.parts).toHaveLength(2);
    expect(all.kind === "fragment" && one.kind === "fragment" && all.span === one.span).toBe(true);
  });
  it("a copy is independent of the song", () => {
    const s = song(), p = copyPayload(s, sel("range", 0, 80640), [0]);
    s.tracks[0].bars[1][0][0].notes[0].f = 9;
    expect(p.kind === "fragment" && p.parts[0].voices[0][0].beat.notes[0].f).toBe(0);
  });
  it("only the given voice is copied when one is named", () => {
    const s = songOf([[[[bt(1, "6/0")], [bt(1, "5/0")]]]]);
    const p = copyPayload(s, sel("range", 0, 80640, [0, 0]), [0], 1);
    expect(p.kind === "fragment" && p.parts[0].voices.map(v => v.length)).toEqual([0, 1]);
  });
  it("a section selection is a reference", () => {
    const s = song(); s.bars[0].link = "L";
    const p = copyPayload(s, sel("section", 0, 0, [0, 2]), [0]);
    expect(p).toMatchObject({ kind: "section-ref", link: "L" });
  });
});

describe("destination mapping", () => {
  const part = (kind: "electric" | "bass" | "drums" = "electric", voices = 1) => {
    const t = songOf([[[[bt(4, "1/0")]]]]).tracks[0];
    t.kind = kind;
    return { track: { ...t, bars: [] }, voices: Array.from({ length: voices }, () => [{ at: 0, beat: bt(4, "1/0") }]) };
  };
  const frag = (parts: ReturnType<typeof part>[]) => ({ kind: "fragment" as const, span: 20160, parts });
  const four = () => songOf([[[[bt(4)]]], [[[bt(4)]]], [[[bt(4)]]], [[[bt(4)]]]]);

  it("same score without destination keeps source tracks", () => {
    expect(mapDestination(four(), frag([part(), part()]), {}, [0, 1])).toEqual({ ok: true, tracks: [0, 1], confirm: [] });
  });
  it("explicit destination maps in visible order", () => {
    expect(mapDestination(four(), frag([part(), part()]), { tracks: [3, 2] }, [0, 1])).toMatchObject({ ok: true, tracks: [2, 3] });
  });
  it("differing track counts need an explicit mapping and never paste a subset", () => {
    const r = mapDestination(four(), frag([part(), part()]), { tracks: [1, 2, 3] }, [0, 1]);
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.diagnostics[0].code).toBe("track-count-mismatch");
  });
  it("voices map by number and a missing voice needs confirmation, nothing is created", () => {
    const s = four(), before = structuredClone(s);
    const r = mapDestination(s, frag([part("electric", 2)]), { tracks: [0] }, [0]);
    expect(r).toMatchObject({ ok: true, confirm: ["voice"] });
    expect(mapDestination(s, frag([part("electric", 2)]), { tracks: [0], createVoices: true }, [0])).toMatchObject({ ok: true, confirm: [] });
    expect(s).toEqual(before);
  });
  it("a voice map sends a source voice to another destination voice", () => {
    const s = songOf([[[[bt(4)], [bt(4)]]]]);
    expect(mapDestination(s, frag([part("electric", 2)]), { tracks: [0], voiceMap: [1, 0] }, [0])).toMatchObject({ ok: true, confirm: [] });
    expect(mapDestination(s, frag([part("electric", 2)]), { tracks: [0], voiceMap: [0, 2] }, [0])).toMatchObject({ ok: true, confirm: ["voice"] });
  });
  it("drums to a fretted track is refused as incompatible", () => {
    const r = mapDestination(four(), frag([part("drums")]), { tracks: [0] }, [0]);
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.diagnostics[0].code).toBe("incompatible");
  });
  it("pitch is preserved across tunings", () => {
    const bass = newTrack("bass", "B", 1, "#000"), p = part();
    const r = realize(p, bass);
    const n = r.part.voices[0][0].beat.notes[0];
    expect(midiOf(bass, n)).toBe(64);
    expect([n.s, n.f]).toEqual([0, 21]);
    expect(r.diagnostics).toEqual([]);
  });
  it("the same tuning keeps the written strings and frets", () => {
    const guitar = newTrack("electric", "G", 1, "#000"), p = part();
    p.voices[0][0].beat = bt(4, "3/7");
    const n = realize(p, guitar).part.voices[0][0].beat.notes[0];
    expect([n.s, n.f]).toEqual([2, 7]);
  });
  it("an unreachable pitch stays visible and diagnosed, nothing is discarded", () => {
    const bass = newTrack("bass", "B", 1, "#000"), p = part();
    p.voices[0][0].beat = bt(4, "1/16");
    const r = realize(p, bass), n = r.part.voices[0][0].beat.notes[0];
    expect(n.unassigned).toBe(80);
    expect(midiOf(bass, n)).toBe(80);
    expect(r.diagnostics.map(d => d.code)).toEqual(["unassigned"]);
  });
  it("two notes of a chord never take the same string", () => {
    const bass = newTrack("bass", "B", 1, "#000"), p = part();
    p.voices[0][0].beat = bt(4, "6/0 5/0");
    const notes = realize(p, bass).part.voices[0][0].beat.notes;
    expect(new Set(notes.map(n => n.s)).size).toBe(2);
  });
});
