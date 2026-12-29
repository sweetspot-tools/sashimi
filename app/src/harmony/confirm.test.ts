import { describe, expect, it } from "vitest";
import { Song, demoSong, emptySong, newTrack, soundingMidi } from "../model";
import { spell } from "../render";
import { activeScale, setScaleDecl } from "./authored";
import { parseChordSymbol } from "./chords";
import { ConfirmOptions, applyConfirm, confirmChord, previewConfirm } from "./confirm";
import { wholeScope } from "./scope";
import { TonalProposal, proposeRegions } from "./segment";

/** Tastiera: il tasto è la nota MIDI. */
function keysSong(n: number): Song {
  const s = emptySong();
  while (s.bars.length < n) s.bars.push({ ts: [4, 4], key: 0 });
  s.tracks = [newTrack("keys", "Piano", n, "#000")];
  return s;
}
const beat = (...midis: number[]) => ({ d: 4 as const, notes: midis.map((m, i) => ({ s: i, f: m })) });
const arp = (s: Song, bar: number, [r, t, f]: number[], track = 0) => { s.tracks[track].bars[bar] = [[beat(r), beat(t), beat(f), beat(r + 12)]]; };
const C = 48, F = 53, G = 55, D = 50;
const IN_C = [[C, C + 4, C + 7], [F, F + 4, F + 7], [G, G + 4, G + 7], [C, C + 4, C + 7]];
const IN_G = [[G, G + 4, G + 7], [C, C + 4, C + 7], [D, D + 4, D + 7], [G, G + 4, G + 7]];
const fill = (s: Song, from: number, to: number, prog: number[][]) => { for (let b = from; b <= to; b++) arp(s, b, prog[(b - from) % prog.length]); };
const cThenG = () => { const s = keysSong(16); fill(s, 0, 7, IN_C); fill(s, 8, 15, IN_G); return s; };
const gProposal = (s: Song): TonalProposal => proposeRegions(s, wholeScope(s)).find(p => p.from === 8)!;

const pitches = (s: Song) => s.tracks.flatMap((t, k) => t.bars.flatMap((cell, b) => cell.flatMap((v, vi) => v.flatMap((bt, i) => bt.notes.map(n => [k, b, vi, i, n.s, soundingMidi(t, n)])))));
const opts: ConfirmOptions = { at: 8, key: true, scale: true, respell: true };
/** La grafia che il rigo mostra: lettera e alterazione, senza ottava. */
const shown = (s: Song, track: number, bar: number, beatIx: number, ix = 0) => {
  const n = s.tracks[track].bars[bar][0][beatIx].notes[ix], q = spell(s.tracks[track].strings[n.s] + s.tracks[track].capo + n.f, s.bars[bar].key, n.flip);
  return [((q.diat % 7) + 7) % 7, q.alt];
};

describe("confirming a tonal proposal", () => {
  it("sounding pitches are identical after confirm", () => {
    const s = cThenG(), p = gProposal(s), before = pitches(s);
    applyConfirm(s, p, opts);
    expect(pitches(s)).toEqual(before);
  });
  it("writes both events at the proposal boundary, not at the cursor", () => {
    const s = cThenG(), p = gProposal(s);
    applyConfirm(s, p, opts);
    expect(s.bars[8].key).toBe(1);
    expect(s.bars[8].scale).toEqual({ tonic: 7, id: "major" });
    expect(s.bars[7].key).toBe(0);
    expect(s.bars[7].scale).toBeUndefined();
    expect(s.bars.slice(8).every(b => b.key === 1)).toBe(true);
  });
  it("the boundary can be moved: the event lands where the user put it", () => {
    const s = cThenG(), p = gProposal(s);
    applyConfirm(s, p, { ...opts, at: 10 });
    expect(s.bars[9].key).toBe(0);
    expect(s.bars[10].key).toBe(1);
    expect(s.bars[10].scale).toEqual({ tonic: 7, id: "major" });
    expect(s.bars[8].scale).toBeUndefined();
  });
  it("an end before the proposal's end leaves the later bars alone", () => {
    const s = cThenG(), p = gProposal(s);
    applyConfirm(s, p, { ...opts, to: 11 });
    expect(s.bars.slice(8, 12).every(b => b.key === 1)).toBe(true);
    expect(s.bars.slice(12).every(b => b.key === 0)).toBe(true);
  });
  it("scale only touches no key and no spelling", () => {
    const s = cThenG(), p = gProposal(s), keys = JSON.stringify(s.bars.map(x => x.key)), notes = JSON.stringify(s.tracks);
    applyConfirm(s, p, { ...opts, key: false });
    expect(JSON.stringify(s.bars.map(x => x.key))).toBe(keys);
    expect(JSON.stringify(s.tracks)).toBe(notes);
    expect(s.bars[8].scale).toEqual({ tonic: 7, id: "major" });
    expect(previewConfirm(s, p, { ...opts, key: false }).respellings).toEqual([]);
  });
  it("key only leaves the previous scale in force", () => {
    const s = cThenG(), p = gProposal(s);
    setScaleDecl(s.bars, 0, { tonic: 0, id: "major" });
    const was = activeScale(s.bars, 9);
    applyConfirm(s, p, { ...opts, scale: false, respell: false });
    expect(activeScale(s.bars, 9)).toEqual(was);
    expect(s.bars[8].key).toBe(1);
  });
  it("neither key nor scale writes nothing", () => {
    const s = cThenG(), p = gProposal(s), before = JSON.stringify(s);
    applyConfirm(s, p, { ...opts, key: false, scale: false });
    expect(JSON.stringify(s)).toBe(before);
  });
  it("preview lists replaced declarations and the editable boundary", () => {
    const s = cThenG(), p = gProposal(s);
    s.bars[10].key = 2;
    setScaleDecl(s.bars, 12, { tonic: 2, id: "dorian" });
    const pv = previewConfirm(s, p, opts);
    expect(pv.key).toEqual({ from: 8, to: 15 });
    expect(pv.scale).toEqual({ tonic: 7, id: "major" });
    expect(pv.replaced).toEqual(expect.arrayContaining(["key@10", "scale@12"]));
    expect(pv.diagnostics).toEqual([]);
  });
  it("preview names the run of the old key that the new region cuts", () => {
    const s = cThenG();
    const pv = previewConfirm(s, gProposal(s), { ...opts, at: 4 });
    expect(pv.replaced).toContain("split@4");
  });
  it("preview does not change the song", () => {
    const s = cThenG(), before = JSON.stringify(s);
    previewConfirm(s, gProposal(s), opts);
    expect(JSON.stringify(s)).toBe(before);
  });

  it("respelling writes the spelling the new key reads best: a flat note under a flat key", () => {
    const s = keysSong(8);
    s.tracks[0].bars[0] = [[beat(70), beat(69), beat(72), beat(65)]];
    s.tracks[0].bars[0][0][0].notes[0].flip = true; // Si bemolle scritto a mano sotto Do maggiore (la grafia di partenza è La diesis)
    const p: TonalProposal = { id: "x", from: 0, to: 7, best: { tonic: 5, scaleId: "major", confidence: 0.9, reasons: [] }, alternatives: [], governedBy: "key", conflicts: false, reasons: [] };
    const pv = previewConfirm(s, p, { at: 0, key: true, scale: true, respell: true });
    expect(pv.respellings).toEqual([{ track: 0, bar: 0, voice: 0, beat: 0, s: 0, flip: false }]);
    applyConfirm(s, p, { at: 0, key: true, scale: true, respell: true });
    expect(s.bars[0].key).toBe(-1);
    expect(s.tracks[0].bars[0][0][0].notes[0].flip).toBeUndefined();
    expect(shown(s, 0, 0, 0)).toEqual([6, -1]); // Si bemolle
  });
  it("a blue note keeps the spelling the scale gives it: A blues minor writes E flat, key only does not", () => {
    const s = keysSong(8);
    s.tracks[0].bars[0] = [[beat(57), beat(60), beat(62), beat(63)], [], ].slice(0, 1);
    const p: TonalProposal = { id: "x", from: 0, to: 7, best: { tonic: 9, scaleId: "blues-minor", confidence: 0.9, reasons: [] }, alternatives: [], governedBy: "key", conflicts: false, reasons: [] };
    const both = previewConfirm(s, p, { at: 0, key: true, scale: true, respell: true });
    expect(both.respellings).toEqual([{ track: 0, bar: 0, voice: 0, beat: 3, s: 0, flip: true }]);
    applyConfirm(s, p, { at: 0, key: true, scale: true, respell: true });
    expect(shown(s, 0, 0, 3)).toEqual([2, -1]); // Mi bemolle
    const t = keysSong(8);
    t.tracks[0].bars[0] = [[beat(57), beat(60), beat(62), beat(63)]];
    expect(previewConfirm(t, p, { at: 0, key: true, scale: false, respell: true }).respellings).toEqual([]);
  });
  it("respell off writes the key and no spelling", () => {
    const s = keysSong(8);
    s.tracks[0].bars[0] = [[beat(70), beat(69), beat(72), beat(65)]];
    s.tracks[0].bars[0][0][0].notes[0].flip = true;
    const p: TonalProposal = { id: "x", from: 0, to: 7, best: { tonic: 5, scaleId: "major", confidence: 0.9, reasons: [] }, alternatives: [], governedBy: "key", conflicts: false, reasons: [] };
    expect(previewConfirm(s, p, { at: 0, key: true, scale: true, respell: true }).respellings).toHaveLength(1);
    expect(previewConfirm(s, p, { at: 0, key: true, scale: true, respell: false }).respellings).toEqual([]);
    applyConfirm(s, p, { at: 0, key: true, scale: true, respell: false });
    expect(s.bars[0].key).toBe(-1);
    expect(s.tracks[0].bars[0][0][0].notes[0].flip).toBe(true);
  });
  it("notes outside the region keep the spelling they have, and so do dead notes", () => {
    const s = keysSong(8);
    s.tracks[0].bars[0] = [[beat(70), beat(69), beat(72), beat(65)]];
    s.tracks[0].bars[0][0][0].notes[0].flip = true;
    s.tracks[0].bars[1] = [[beat(70), beat(69), beat(72), beat(65)]];
    s.tracks[0].bars[1][0][0].notes[0].flip = true;
    s.tracks[0].bars[0][0][1].notes[0].dead = true;
    s.tracks[0].bars[0][0][1].notes[0].flip = true;
    const p: TonalProposal = { id: "x", from: 0, to: 0, best: { tonic: 5, scaleId: "major", confidence: 0.9, reasons: [] }, alternatives: [], governedBy: "key", conflicts: false, reasons: [] };
    const pv = previewConfirm(s, p, { at: 0, key: true, scale: true, respell: true });
    expect(pv.respellings).toEqual([{ track: 0, bar: 0, voice: 0, beat: 0, s: 0, flip: false }]);
  });
  it("a scale declared inside the region is replaced by the new one", () => {
    const s = cThenG(), p = gProposal(s);
    setScaleDecl(s.bars, 12, { tonic: 2, id: "dorian" });
    applyConfirm(s, p, opts);
    expect(s.bars[12].scale).toBeUndefined();
    expect(activeScale(s.bars, 13)?.decl).toEqual({ tonic: 7, id: "major" });
  });
  it("lydian spells its raised fourth as a fourth, not as a flat fifth", () => {
    const s = keysSong(8);
    s.tracks[0].bars[0] = [[beat(65), beat(67), beat(69), beat(71)]];
    const p: TonalProposal = { id: "x", from: 0, to: 7, best: { tonic: 5, scaleId: "lydian", confidence: 0.9, reasons: [] }, alternatives: [], governedBy: "key", conflicts: false, reasons: [] };
    expect(previewConfirm(s, p, { at: 0, key: true, scale: true, respell: true }).respellings).toEqual([]);
  });
  it("a region that runs past the end of the song is clamped", () => {
    const s = cThenG(), p = gProposal(s);
    applyConfirm(s, { ...p, to: 99 }, opts);
    expect(s.bars.slice(8).every(b => b.key === 1)).toBe(true);
    expect(previewConfirm(s, { ...p, to: 99 }, opts).key).toEqual({ from: 8, to: 15 });
  });
  it("an individual choice can be turned off", () => {
    const s = keysSong(8);
    s.tracks[0].bars[0] = [[beat(70), beat(69), beat(72), beat(65)]];
    s.tracks[0].bars[0][0][0].notes[0].flip = true;
    const p: TonalProposal = { id: "x", from: 0, to: 7, best: { tonic: 5, scaleId: "major", confidence: 0.9, reasons: [] }, alternatives: [], governedBy: "key", conflicts: false, reasons: [] };
    const o = { at: 0, key: true, scale: true, respell: true, overrides: { "0:0:0:0:0": false } };
    expect(previewConfirm(s, p, o).respellings).toEqual([]);
    applyConfirm(s, p, o);
    expect(s.tracks[0].bars[0][0][0].notes[0].flip).toBe(true);
  });
  it("drum tracks and transposing parts are not respelled", () => {
    const s = keysSong(8);
    s.tracks[0].bars[0] = [[beat(70), beat(69), beat(72), beat(65)]];
    s.tracks[0].bars[0][0][0].notes[0].flip = true;
    s.tracks[0].transpose = -2;
    const drums = newTrack("drums", "Batteria", 8, "#000");
    drums.bars[0] = [[beat(70), beat(38), beat(42), beat(46)]];
    drums.bars[0][0][0].notes[0].flip = true;
    s.tracks.push(drums);
    const p: TonalProposal = { id: "x", from: 0, to: 7, best: { tonic: 5, scaleId: "major", confidence: 0.9, reasons: [] }, alternatives: [], governedBy: "key", conflicts: false, reasons: [] };
    const pv = previewConfirm(s, p, { at: 0, key: true, scale: true, respell: true });
    expect(pv.respellings).toEqual([]);
    expect(pv.skippedTracks).toEqual([0]);
  });

  it("a tie chain keeps one spelling when the head is before the boundary", () => {
    const s = keysSong(8);
    s.tracks[0].bars[3] = [[beat(60), beat(62), beat(64), beat(70)]];
    s.tracks[0].bars[4] = [[{ d: 4, notes: [{ s: 0, f: 70, tie: true }] }, beat(60), beat(62), beat(64)]];
    const p: TonalProposal = { id: "x", from: 4, to: 7, best: { tonic: 5, scaleId: "major", confidence: 0.9, reasons: [] }, alternatives: [], governedBy: "key", conflicts: false, reasons: [] };
    const opt = { at: 4, key: true, scale: true, respell: true };
    const before = shown(s, 0, 3, 3);
    applyConfirm(s, p, opt);
    expect(s.bars[4].key).toBe(-1);
    expect(shown(s, 0, 4, 0)).toEqual(before);
    expect(s.tracks[0].bars[4][0][0].notes[0].flip).toBe(true);
  });
  it("a tie chain inside the region follows the head, and its tail outside the region follows it too", () => {
    const s = keysSong(8);
    s.tracks[0].bars[3] = [[beat(60), beat(62), beat(64), beat(70)]];
    s.tracks[0].bars[4] = [[{ d: 4, notes: [{ s: 0, f: 70, tie: true }] }, beat(60), beat(62), beat(64)]];
    s.tracks[0].bars[3][0][3].notes[0].flip = true; // Si bemolle sotto Do
    const p: TonalProposal = { id: "x", from: 0, to: 3, best: { tonic: 5, scaleId: "major", confidence: 0.9, reasons: [] }, alternatives: [], governedBy: "key", conflicts: false, reasons: [] };
    applyConfirm(s, p, { at: 0, key: true, scale: true, respell: true });
    expect(shown(s, 0, 3, 3)).toEqual([6, -1]);
    expect(shown(s, 0, 4, 0)).toEqual([6, -1]);
  });
  it("a tie chain whose members cannot share a spelling refuses the edit", () => {
    const s = keysSong(8);
    s.tracks[0].bars[3] = [[beat(60), beat(62), beat(64), beat(70)]];
    s.tracks[0].bars[4] = [[{ d: 4, notes: [{ s: 0, f: 71, tie: true }] }, beat(60), beat(62), beat(64)]];
    const p: TonalProposal = { id: "x", from: 0, to: 7, best: { tonic: 5, scaleId: "major", confidence: 0.9, reasons: [] }, alternatives: [], governedBy: "key", conflicts: false, reasons: [] };
    const pv = previewConfirm(s, p, { at: 0, key: true, scale: true, respell: true });
    expect(pv.diagnostics.length).toBeGreaterThan(0);
    expect(() => applyConfirm(s, p, { at: 0, key: true, scale: true, respell: true })).toThrow();
  });

  /** Due occorrenze collegate della sezione A (battute 0..3 e 8..11) e una B in mezzo. */
  const linked = () => {
    const s = keysSong(12);
    fill(s, 0, 3, IN_C);
    fill(s, 4, 7, IN_G);
    fill(s, 8, 11, IN_C);
    s.bars[0].section = "A"; s.bars[0].link = "x";
    s.bars[4].section = "B";
    s.bars[8].section = "A"; s.bars[8].link = "x";
    s.tracks[0].bars[1][0][0].notes[0].f = 70; s.tracks[0].bars[1][0][0].notes[0].flip = true;
    s.tracks[0].bars[9][0][0].notes[0].f = 70; s.tracks[0].bars[9][0][0].notes[0].flip = true;
    return s;
  };
  const linkedP: TonalProposal = { id: "x", from: 0, to: 3, best: { tonic: 5, scaleId: "major", confidence: 0.9, reasons: [] }, alternatives: [], governedBy: "key", conflicts: false, reasons: [] };
  it("a linked occurrence follows: key, scale and spelling land on every occurrence", () => {
    const s = linked();
    const pv = previewConfirm(s, linkedP, { at: 0, key: true, scale: true, respell: true });
    expect(pv.linked).toEqual([{ from: 8, to: 11 }]);
    applyConfirm(s, linkedP, { at: 0, key: true, scale: true, respell: true });
    expect(s.bars.slice(0, 4).map(b => b.key)).toEqual([-1, -1, -1, -1]);
    expect(s.bars.slice(8, 12).map(b => b.key)).toEqual([-1, -1, -1, -1]);
    expect(s.bars[8].scale).toEqual({ tonic: 5, id: "major" });
    expect(s.bars[4].key).toBe(0);
    expect(shown(s, 0, 9, 0)).toEqual(shown(s, 0, 1, 0));
    expect(s.tracks[0].bars[9][0][0].notes[0].flip).toBeUndefined();
  });
  it("a track that the other occurrence keeps apart is not respelled there", () => {
    const s = linked();
    s.tracks[0].id = "t0";
    s.bars[8].apart = ["t0"];
    applyConfirm(s, linkedP, { at: 0, key: true, scale: true, respell: true });
    expect(s.tracks[0].bars[9][0][0].notes[0].flip).toBe(true);
    expect(s.tracks[0].bars[1][0][0].notes[0].flip).toBeUndefined();
  });
  it("a frozen section refuses the edit with a diagnostic, from any occurrence", () => {
    const s = linked();
    s.bars[8].frozen = true;
    const pv = previewConfirm(s, linkedP, { at: 0, key: true, scale: true, respell: true });
    expect(pv.diagnostics.length).toBeGreaterThan(0);
    expect(() => applyConfirm(s, linkedP, { at: 0, key: true, scale: true, respell: true })).toThrow();
  });
  it("a refused edit changes nothing", () => {
    const s = linked();
    s.bars[8].frozen = true;
    const before = JSON.stringify(s);
    expect(() => applyConfirm(s, linkedP, { at: 0, key: true, scale: true, respell: true })).toThrow();
    expect(JSON.stringify(s)).toBe(before);
  });

  it("refuses a boundary outside the song, an inverted range and a scale the catalog does not know", () => {
    const s = cThenG(), p = gProposal(s);
    expect(previewConfirm(s, p, { ...opts, at: 99 }).diagnostics.length).toBeGreaterThan(0);
    expect(previewConfirm(s, p, { ...opts, at: 12, to: 9 }).diagnostics.length).toBeGreaterThan(0);
    expect(previewConfirm(s, { ...p, best: { ...p.best, scaleId: "nope" } }, opts).diagnostics.length).toBeGreaterThan(0);
  });
  it("the demo song confirms its own reading without moving a note", () => {
    const s = demoSong(), p = proposeRegions(s, wholeScope(s))[0], before = pitches(s);
    applyConfirm(s, p, { at: 0, key: true, scale: true, respell: true });
    expect(pitches(s)).toEqual(before);
  });
});

describe("confirming a chord", () => {
  it("writes an ordinary symbol at the given place", () => {
    const s = demoSong();
    confirmChord(s, { bar: 0, beat: 0 }, parseChordSymbol("Am")!);
    expect(s.tracks[0].bars[0][0][0].chord).toBe("Am");
  });
  it("writes on the track and voice named, and replaces a symbol already there", () => {
    const s = demoSong();
    confirmChord(s, { bar: 4, beat: 0, track: 2 }, parseChordSymbol("D/F♯")!);
    expect(s.tracks[2].bars[4][0][0].chord).toBe("D/F♯");
    confirmChord(s, { bar: 4, beat: 0, track: 2 }, parseChordSymbol("Bm7b5")!);
    expect(s.tracks[2].bars[4][0][0].chord).toBe("Bm7b5");
  });
  it("refuses a place that does not exist", () => {
    const s = demoSong();
    expect(() => confirmChord(s, { bar: 99, beat: 0 }, parseChordSymbol("C")!)).toThrow();
    expect(() => confirmChord(s, { bar: 0, beat: 99 }, parseChordSymbol("C")!)).toThrow();
    expect(() => confirmChord(s, { bar: 0, beat: 0, track: 99 }, parseChordSymbol("C")!)).toThrow();
  });
  it("never restores a deleted symbol by itself", () => {
    const s = demoSong();
    confirmChord(s, { bar: 0, beat: 0 }, parseChordSymbol("Am")!);
    delete s.tracks[0].bars[0][0][0].chord;
    proposeRegions(s, wholeScope(s));
    expect(s.tracks[0].bars[0][0][0].chord).toBeUndefined();
  });
});

describe("final review: the scale that was in force comes back after the region", () => {
  const A = 57;
  const IN_A = [[A, A + 4, A + 7], [A + 5, A + 9, A + 12], [A + 7, A + 11, A + 14], [A, A + 4, A + 7]];
  const threeParts = () => { const s = keysSong(24); fill(s, 0, 7, IN_C); fill(s, 8, 15, IN_A); fill(s, 16, 23, IN_C); setScaleDecl(s.bars, 0, { tonic: 0, id: "major" }); return s; };
  const aProposal = (s: Song) => proposeRegions(s, wholeScope(s)).find(p => p.from === 8)!;
  it("re-declares the earlier scale where the region ends and lists it in the preview", () => {
    const s = threeParts(), p = aProposal(s);
    const pv = previewConfirm(s, p, { at: 8, to: 15, key: true, scale: true, respell: false });
    expect(pv.replaced).toContain("scale-restore@16");
    applyConfirm(s, p, { at: 8, to: 15, key: true, scale: true, respell: false });
    expect(s.bars[8].scale).toMatchObject({ id: "major" });
    expect(s.bars[16].scale).toEqual({ tonic: 0, id: "major" });
    expect(activeScale(s.bars, 20)?.decl).toEqual({ tonic: 0, id: "major" });
  });
  it("leaves a declaration the author already put at the end alone", () => {
    const s = threeParts(); setScaleDecl(s.bars, 16, { tonic: 7, id: "major" });
    const p = aProposal(s);
    applyConfirm(s, p, { at: 8, to: 15, key: true, scale: true, respell: false });
    expect(s.bars[16].scale).toEqual({ tonic: 7, id: "major" });
    expect(previewConfirm(s, p, { at: 8, to: 15, key: true, scale: true, respell: false }).replaced).not.toContain("scale-restore@16");
  });
  it("adds nothing when no scale was in force before the region", () => {
    const s = threeParts(); setScaleDecl(s.bars, 0, null);
    const p = aProposal(s);
    applyConfirm(s, p, { at: 8, to: 15, key: true, scale: true, respell: false });
    expect(s.bars[16].scale).toBeUndefined();
  });
  it("adds nothing when the region runs to the end of the song", () => {
    const s = threeParts();
    const p = aProposal(s);
    applyConfirm(s, p, { at: 8, to: 23, key: true, scale: true, respell: false });
    expect(s.bars.every((b, i) => i === 0 || i === 8 || !b.scale)).toBe(true);
  });
  it("does nothing about it when the scale is not being written", () => {
    const s = threeParts(), p = aProposal(s);
    applyConfirm(s, p, { at: 8, to: 15, key: true, scale: false, respell: false });
    expect(s.bars[16].scale).toBeUndefined();
  });
});
