import { describe, expect, it } from "vitest";
import { Song, emptySong, midiOf, newTrack } from "../model";
import { Candidate, NoteSpec, Op } from "./proposal";
import { buildPreview, closure, resultOf, uniqueName } from "./preview";
import { CONTRACT } from "./contract";

const q = (...pitches: number[]): NoteSpec => ({ d: 4, pitches });
const bar = (p: number): NoteSpec[] => [q(p), q(p), q(p), q(p)];
function song(): Song {
  const s = emptySong();
  s.tracks = [newTrack("electric", "Chitarra", 8, "#000"), newTrack("drums", "Batteria", 8, "#000")];
  s.tracks[0].bars[2] = [[{ d: 1, notes: [{ s: 0, f: 0 }] }]];
  s.tracks[0].bars[3] = [[{ d: 1, notes: [{ s: 0, f: 3 }] }], [{ d: 1, notes: [{ s: 1, f: 0 }] }]];
  return s;
}
const refs = { T1: 0, T2: 1 };
const add: Op = { op: "addTrack", id: "bass1", kind: "bass", name: "Basso essenziale" };
const bassNotes: Op = { op: "setBars", track: "bass1", from: 2, to: 3, bars: [bar(40), bar(38)] };
const guitarNotes: Op = { op: "setBars", track: "T1", from: 2, to: 2, bars: [[q(64, 67), q(), q(), q()]] };
const cand: Candidate = { name: "Arrangiamento", ops: [add, bassNotes, guitarNotes] };
const make = () => buildPreview(song(), cand, refs, "Basso essenziale");
const nameOf = (s: Song, i: number) => s.tracks[i].name;

describe("preview changes", () => {
  it("new bass track and its notes are one dependency group", () => {
    const p = make();
    const bass = p.changes.find(c => /Note su «Basso essenziale»/.test(c.label))!, guitar = p.changes.find(c => /«Chitarra»/.test(c.label))!, track = p.changes.find(c => /Nuova traccia/.test(c.label))!;
    expect(bass.needs).toEqual([track.id]);
    expect(closure(p, [bass.id])).toEqual([track.id, bass.id]);
    expect(closure(p, [guitar.id])).toEqual([guitar.id]);
  });
  it("picking the track alone does not bring its notes", () => {
    const p = make(), track = p.changes.find(c => /Nuova traccia/.test(c.label))!;
    expect(closure(p, [track.id])).toEqual([track.id]);
  });
  it("closure keeps the order of the proposal, drops repeats and ignores ids that do not exist", () => {
    const p = make(), ids = p.changes.map(c => c.id);
    expect(closure(p, [...ids].reverse().concat(ids, ["zz"]))).toEqual(ids);
    expect(closure(p, [])).toEqual([]);
  });
  it("operations of one kind on one track are one change, and the label lists the bars", () => {
    const c: Candidate = { name: "x", ops: [{ op: "setBars", track: "T1", from: 2, to: 3, bars: [bar(64), bar(64)] }, { op: "setBars", track: "T1", from: 5, to: 5, bars: [bar(64)] }, { op: "clearBars", track: "T1", from: 6, to: 6 }] };
    const p = buildPreview(song(), c, refs, "x");
    expect(p.changes).toHaveLength(2);
    expect(p.changes[0].ops).toEqual([0, 1]);
    expect(p.changes[0].label).toBe("Note su «Chitarra», battute 3-4, 6 (sostituisce: seconda voce)");
    expect(p.changes[1].label).toBe("Svuota «Chitarra», battute 7");
  });
  it("every change is picked by a distinct id", () => {
    const p = make();
    expect(new Set(p.changes.map(c => c.id)).size).toBe(p.changes.length);
  });
  it("a section move is a change of its own", () => {
    const p = buildPreview(song(), { name: "x", ops: [{ op: "moveSection", from: 0, to: 2 }] }, refs, "x");
    expect(p.changes).toHaveLength(1);
    expect(p.changes[0].label).toBe("Sposta la sezione 1 in fondo");
  });
  it("a section move names the section and says where it goes", () => {
    const s = song(); s.bars[0].section = "Strofa"; s.bars[2].section = "Ritornello";
    const at = (to: number) => buildPreview(s, { name: "x", ops: [{ op: "moveSection", from: 1, to }] }, refs, "x").changes[0].label;
    expect(at(0)).toBe("Sposta «Ritornello» (sezione 2) prima della sezione 1");
    expect(at(2)).toBe("Sposta «Ritornello» (sezione 2) in fondo");
  });
});

describe("preview result", () => {
  it("resultOf bass only leaves guitar untouched", () => {
    const p = make(), bass = p.changes.find(c => /Note su «Basso/.test(c.label))!;
    const r = resultOf(p, [bass.id]);
    expect(r.tracks).toHaveLength(3);
    expect(nameOf(r, 2)).toBe("Basso essenziale");
    expect(r.tracks[0]).toEqual(p.base.tracks[0]);
    expect(r.tracks[1]).toEqual(p.base.tracks[1]);
    expect(r.tracks[2].bars[2][0]).toHaveLength(4);
    expect(r.tracks[2].bars[0]).toEqual([[]]);
  });
  it("the guitar alone adds no bass", () => {
    const p = make(), g = p.changes.find(c => /«Chitarra»/.test(c.label))!;
    const r = resultOf(p, [g.id]);
    expect(r.tracks).toHaveLength(2);
    expect(r.tracks[0].bars[2][0].map(b => b.notes.length)).toEqual([2, 0, 0, 0]);
    expect(r.tracks[0].bars[2][0][1].rest).toBe(true);
  });
  it("setBars replaces every voice of the bar", () => {
    const p = buildPreview(song(), { name: "x", ops: [{ op: "setBars", track: "T1", from: 3, to: 3, bars: [bar(64)] }] }, refs, "x");
    expect(resultOf(p, [p.changes[0].id]).tracks[0].bars[3]).toHaveLength(1);
    expect(CONTRACT).toMatch(/replaces everything/);
  });
  it("base is not mutated", () => {
    const s = song(), before = JSON.stringify(s), p = buildPreview(s, cand, refs, "x");
    resultOf(p, p.changes.map(c => c.id));
    expect(JSON.stringify(s)).toBe(before);
    expect(JSON.stringify(p.base)).toBe(before);
  });
  it("the base is a copy: editing the song afterwards does not change the preview", () => {
    const s = song(), p = buildPreview(s, cand, refs, "x"), before = JSON.stringify(p.base);
    s.tracks[0].bars[2][0][0].notes[0].f = 9; s.title = "cambiato";
    expect(JSON.stringify(p.base)).toBe(before);
  });
  it("the candidate is a copy too", () => {
    const c: Candidate = structuredClone(cand), p = buildPreview(song(), c, refs, "x");
    (c.ops[1] as { from: number }).from = 99;
    expect((p.candidate.ops[1] as { from: number }).from).toBe(2);
  });
  it("fixed string and fret survive realization", () => {
    const op: Op = { op: "setBars", track: "T1", from: 2, to: 2, bars: [[{ d: 1, pitches: [64], s: 1, f: 5 }]] };
    const p = buildPreview(song(), { name: "x", ops: [op] }, refs, "x");
    expect(resultOf(p, [p.changes[0].id]).tracks[0].bars[2][0][0].notes).toEqual([{ s: 1, f: 5 }]);
  });
  it("ordinary pitches realize via fretting", () => {
    const p = make(), bass = p.changes.find(c => /Note su «Basso/.test(c.label))!, r = resultOf(p, [bass.id]), t = r.tracks[2];
    const n = t.bars[2][0][0].notes[0];
    expect(midiOf(t, n)).toBe(40);
    expect(n.s).toBeGreaterThanOrEqual(0); expect(n.s).toBeLessThan(4);
    expect(n.f).toBeGreaterThanOrEqual(0); expect(n.f).toBeLessThanOrEqual(24);
    expect(midiOf(t, t.bars[3][0][0].notes[0])).toBe(38);
  });
  it("a chord lands on different strings", () => {
    const p = make(), g = p.changes.find(c => /«Chitarra»/.test(c.label))!, r = resultOf(p, [g.id]);
    const notes = r.tracks[0].bars[2][0][0].notes;
    expect(new Set(notes.map(n => n.s)).size).toBe(2);
    expect(notes.map(n => midiOf(r.tracks[0], n)).sort()).toEqual([64, 67]);
  });
  it("technique, text and chord ride along", () => {
    const op: Op = { op: "setBars", track: "T1", from: 2, to: 2, bars: [[{ d: 1, pitches: [64], tech: { hopo: true, bend: 2 }, text: "dolce", chord: "Am" }]] };
    const p = buildPreview(song(), { name: "x", ops: [op] }, refs, "x");
    const b = resultOf(p, [p.changes[0].id]).tracks[0].bars[2][0][0];
    expect(b).toMatchObject({ text: "dolce", chord: "Am" });
    expect(b.notes[0]).toMatchObject({ hopo: true, bend: 2 });
  });
  it("dotted, tuplet and rest beats keep their shape", () => {
    const op: Op = { op: "setBars", track: "T1", from: 2, to: 2, bars: [[{ d: 4, dots: 1, pitches: [64] }, { d: 8, tup: [3, 2], pitches: [] }]] };
    const p = buildPreview(song(), { name: "x", ops: [op] }, refs, "x");
    const v = resultOf(p, [p.changes[0].id]).tracks[0].bars[2][0];
    expect(v[0]).toMatchObject({ d: 4, dots: 1 });
    expect(v[1]).toMatchObject({ d: 8, tup: [3, 2], rest: true });
  });
  it("clearBars empties the bars and nothing else", () => {
    const p = buildPreview(song(), { name: "x", ops: [{ op: "clearBars", track: "T1", from: 2, to: 2 }] }, refs, "x");
    const r = resultOf(p, [p.changes[0].id]);
    expect(r.tracks[0].bars[2]).toEqual([[]]);
    expect(r.tracks[0].bars[3]).toEqual(p.base.tracks[0].bars[3]);
  });
  it("clearBars removes every voice of the bar", () => {
    const p = buildPreview(song(), { name: "x", ops: [{ op: "clearBars", track: "T1", from: 3, to: 3 }] }, refs, "x");
    expect(p.base.tracks[0].bars[3]).toHaveLength(2);
    expect(resultOf(p, [p.changes[0].id]).tracks[0].bars[3]).toEqual([[]]);
  });
  it("building the result twice gives the same song, so a track the proposal adds has a stable identity", () => {
    const p = make(), all = p.changes.map(c => c.id);
    expect(resultOf(p, all)).toEqual(resultOf(p, all));
    expect(resultOf(p, all).tracks[2].id).toBe(`ai-${p.id}-bass1`);
  });
  it("picking nothing gives the base", () => {
    const p = make();
    expect(resultOf(p, [])).toEqual(p.base);
  });
  it("a new track takes a colour and as many bars as the song", () => {
    const p = make(), r = resultOf(p, [p.changes[0].id]);
    expect(r.tracks[2].bars).toHaveLength(r.bars.length);
    expect(r.tracks[2].color).toMatch(/^#/);
    expect(r.tracks[2].kind).toBe("bass");
  });
});

describe("preview names", () => {
  it("is descriptive, and unique among a list when the name collides", () => {
    const a = buildPreview(song(), cand, refs, "Basso essenziale", undefined, ["Basso essenziale"]);
    expect(a.name).toBe("Basso essenziale 2");
    expect(buildPreview(song(), cand, refs, "Basso essenziale", undefined, ["Basso essenziale", "Basso essenziale 2"]).name).toBe("Basso essenziale 3");
    expect(buildPreview(song(), cand, refs, "Altro", undefined, ["Basso essenziale"]).name).toBe("Altro");
  });
  it("an empty name falls back to a name", () => {
    expect(uniqueName("   ", [])).toBe("Proposta");
    expect(uniqueName("", ["Proposta"])).toBe("Proposta 2");
  });
  it("previews have distinct ids and record what they revise", () => {
    const a = make(), b = buildPreview(song(), cand, refs, "x", a.id);
    expect(a.id).not.toBe(b.id);
    expect(b.revises).toBe(a.id);
    expect("revises" in a).toBe(false);
  });
});

describe("what a rewrite takes away", () => {
  const rich = () => {
    const b = song();
    b.tracks[0].bars[2] = [[{ d: 4, notes: [{ s: 0, f: 3 }], dyn: "mf", fermata: true }], [{ d: 4, notes: [{ s: 1, f: 2 }] }]];
    return b;
  };
  const cand = (from: number, to: number) => ({ name: "x", ops: [{ op: "setBars" as const, track: "T1", from, to, bars: Array.from({ length: to - from + 1 }, () => [q(64), q(64), q(64), q(64)]) }] });
  it("the label says which expression and which voice the rewrite replaces", () => {
    const p = buildPreview(rich(), cand(2, 3), { T1: 0 }, "x");
    expect(p.changes[0].label).toBe("Note su «Chitarra», battute 3-4 (sostituisce: dinamica, fermata, seconda voce)");
  });
  it("a rewrite of plain bars says nothing extra", () => {
    const p = buildPreview(rich(), cand(5, 5), { T1: 0 }, "x");
    expect(p.changes[0].label).toBe("Note su «Chitarra», battute 6");
  });
  it("a clear is not a rewrite: it already says it empties the bars", () => {
    const p = buildPreview(rich(), { name: "x", ops: [{ op: "clearBars", track: "T1", from: 2, to: 2 }] }, { T1: 0 }, "x");
    expect(p.changes[0].label).toBe("Svuota «Chitarra», battute 3");
  });
});
