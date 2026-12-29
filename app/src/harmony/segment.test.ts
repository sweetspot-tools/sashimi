import { describe, expect, it } from "vitest";
import { Song, demoSong, emptySong, newTrack } from "../model";
import { setScaleDecl } from "./authored";
import { wholeScope } from "./scope";
import { possibleTonalChange, proposalId, proposeRegions } from "./segment";

/** Un brano di tastiera: `n` battute vuote, che `chordsIn` riempie con una progressione per battuta. */
function keysSong(n: number): Song {
  const s = emptySong();
  while (s.bars.length < n) s.bars.push({ ts: [4, 4], key: 0 });
  s.tracks = [newTrack("keys", "Piano", n, "#000")];
  return s;
}
/** Una battuta: basso, terza, quinta e basso all'ottava, un quarto ciascuno. */
function arpeggio(s: Song, bar: number, root: number, third: number, fifth: number, top = root + 12) {
  s.tracks[0].bars[bar] = [[root, third, fifth, top].map((m, i) => ({ d: 4 as const, notes: [{ s: 0, f: m + (i === 3 ? 0 : 0) }] }))];
}
const C = 48, F = 53, G = 55, D = 50;
const IN_C = [[C, C + 4, C + 7], [F, F + 4, F + 7], [G, G + 4, G + 7], [C, C + 4, C + 7]];
const IN_G = [[G, G + 4, G + 7], [C, C + 4, C + 7], [D, D + 4, D + 7], [G, G + 4, G + 7]]; // D major porta il fa diesis
const fill = (s: Song, from: number, to: number, prog: number[][]) => { for (let b = from; b <= to; b++) { const [r, t, f] = prog[(b - from) % prog.length]; arpeggio(s, b, r, t, f); } };

const cThenG = (a: number, b: number) => { const s = keysSong(a + b); fill(s, 0, a - 1, IN_C); fill(s, a, a + b - 1, IN_G); return s; };
const cMajorWithOneFSharp = () => { const s = keysSong(16); fill(s, 0, 15, IN_C); s.tracks[0].bars[8][0][1].notes[0].f = F + 1 + 12; return s; };
const cMajorKeyOneFlatTail = () => { const s = keysSong(16); fill(s, 0, 15, IN_C); for (let b = 8; b < 16; b++) s.bars[b].key = -1; return s; };

describe("tonal regions", () => {
  it("one local chromatic note does not create a boundary", () => {
    const s = cMajorWithOneFSharp();
    expect(proposeRegions(s, wholeScope(s))).toHaveLength(1);
  });
  it("a sustained change proposes a boundary at the first bar of the new region", () => {
    const s = cThenG(8, 8);
    const r = proposeRegions(s, wholeScope(s));
    expect(r.map(x => [x.from, x.to, x.best.tonic, x.best.scaleId])).toEqual([[0, 7, 0, "major"], [8, 15, 7, "major"]]);
  });
  it("a change shorter than the minimum region length is not a boundary", () => {
    const s = keysSong(16);
    fill(s, 0, 15, IN_C);
    fill(s, 6, 7, IN_G);
    expect(proposeRegions(s, wholeScope(s))).toHaveLength(1);
  });
  it("a strongly foreign two-bar passage is still not a region, whatever it would gain", () => {
    const s = keysSong(16);
    fill(s, 0, 15, IN_C);
    fill(s, 6, 7, [[54, 58, 61]]);
    const r = proposeRegions(s, wholeScope(s));
    expect(r.every(x => x.to - x.from + 1 >= 4)).toBe(true);
  });
  it("a long steady passage is one region, however long", () => {
    const s = keysSong(100);
    fill(s, 0, 99, IN_C);
    expect(proposeRegions(s, wholeScope(s)).map(x => [x.from, x.to])).toEqual([[0, 99]]);
  });
  it("a long song with one real change still finds it", () => {
    const s = keysSong(100);
    fill(s, 0, 59, IN_C);
    fill(s, 60, 99, IN_G);
    expect(proposeRegions(s, wholeScope(s)).map(x => [x.from, x.to, x.best.tonic])).toEqual([[0, 59, 0], [60, 99, 7]]);
  });
  it("an authored key is never moved", () => {
    const s = cThenG(8, 8);
    s.bars.forEach(b => { b.key = 0; });
    const before = JSON.stringify(s.bars);
    proposeRegions(s, wholeScope(s));
    possibleTonalChange(s, wholeScope(s));
    expect(JSON.stringify(s.bars)).toBe(before);
  });
  it("authored key and scale boundaries split the analysis: no region crosses them", () => {
    const s = cThenG(8, 8);
    s.bars[5].key = 2;
    const r = proposeRegions(s, wholeScope(s));
    for (const x of r) expect(x.from <= 5 && x.to >= 5 && x.from < 5).toBe(false);
    const t = cThenG(8, 8);
    setScaleDecl(t.bars, 3, { tonic: 0, id: "major" });
    for (const x of proposeRegions(t, wholeScope(t))) expect(x.from < 3 && x.to >= 3).toBe(false);
  });
  it("names what governs a region: the declared scale if there is one, else the key", () => {
    const s = cThenG(8, 8);
    setScaleDecl(s.bars, 8, { tonic: 7, id: "major" });
    const r = proposeRegions(s, wholeScope(s));
    expect(r.find(x => x.from === 8)?.governedBy).toBe("scale");
    expect(r.find(x => x.from === 0)?.governedBy).toBe("key");
  });
  it("material that conflicts with an authored key is reported as a possible change", () => {
    const s = cMajorKeyOneFlatTail();
    const p = possibleTonalChange(s, wholeScope(s));
    expect(p?.conflicts).toBe(true);
    expect(p?.from).toBe(8);
    expect(p?.reasons.some(r => r.code === "conflict-authored")).toBe(true);
  });
  it("a region that fits its authored key is not a conflict", () => {
    const s = cThenG(8, 8);
    s.bars.forEach((b, i) => { b.key = i < 8 ? 0 : 1; });
    for (const x of proposeRegions(s, wholeScope(s))) expect(x.conflicts).toBe(false);
    expect(possibleTonalChange(s, wholeScope(s))).toBeNull();
  });
  it("music that fits the authored key reports nothing", () => expect(possibleTonalChange(demoSong(), wholeScope(demoSong()))).toBeNull());
  it("a stray accidental in a fitting key stays below the conflict threshold", () => {
    const s = cMajorWithOneFSharp();
    expect(possibleTonalChange(s, wholeScope(s))).toBeNull();
  });
  it("a declared scale that fits the music overrides a key signature that does not", () => {
    const s = keysSong(8);
    fill(s, 0, 7, IN_C);
    s.bars.forEach(b => { b.key = 3; });
    setScaleDecl(s.bars, 0, { tonic: 0, id: "major" });
    expect(possibleTonalChange(s, wholeScope(s))).toBeNull();
    const t = keysSong(8);
    fill(t, 0, 7, IN_C);
    t.bars.forEach(b => { b.key = 3; });
    expect(possibleTonalChange(t, wholeScope(t))?.conflicts).toBe(true);
  });
  it("a declared scale is what the evidence is held against", () => {
    const s = keysSong(8);
    fill(s, 0, 7, IN_C);
    setScaleDecl(s.bars, 0, { tonic: 6, id: "major" });
    expect(possibleTonalChange(s, wholeScope(s))?.conflicts).toBe(true);
  });
  it("proposal id is stable until relevant content changes", () => {
    const s = cThenG(8, 8);
    const a = proposeRegions(s, wholeScope(s));
    expect(proposeRegions(cThenG(8, 8), wholeScope(cThenG(8, 8))).map(x => x.id)).toEqual(a.map(x => x.id));
    expect(new Set(a.map(x => x.id)).size).toBe(2);
    s.tracks[0].bars[10][0][0].notes[0].f += 1;
    const b = proposeRegions(s, wholeScope(s));
    expect(b[0].id).toBe(a[0].id);
    expect(b[1].id).not.toBe(a[1].id);
  });
  it("proposalId depends on the range, the candidate and the revision", () => {
    const p = { from: 0, to: 7, best: { tonic: 0, scaleId: "major", confidence: 0.9, reasons: [] } };
    expect(proposalId(p, "r1")).toBe(proposalId({ ...p }, "r1"));
    expect(proposalId(p, "r1")).not.toBe(proposalId(p, "r2"));
    expect(proposalId(p, "r1")).not.toBe(proposalId({ ...p, to: 8 }, "r1"));
    expect(proposalId(p, "r1")).not.toBe(proposalId({ ...p, best: { ...p.best, tonic: 7 } }, "r1"));
    expect(proposalId(p, "r1")).not.toBe(proposalId({ ...p, best: { ...p.best, scaleId: "minor-natural" } }, "r1"));
  });
  it("keeps the other readings as alternatives", () => {
    const s = cThenG(8, 8);
    const r = proposeRegions(s, wholeScope(s));
    expect(r[0].alternatives.length).toBeGreaterThan(0);
    expect(r[0].alternatives.some(a => a.tonic === 9 && a.scaleId === "minor-natural")).toBe(true);
  });
  it("insufficient evidence yields no proposal", () => {
    const s = emptySong();
    expect(proposeRegions(s, wholeScope(s))).toEqual([]);
    expect(possibleTonalChange(s, wholeScope(s))).toBeNull();
  });
  it("a scope restricts the bars read, and a track selection the tracks", () => {
    const s = cThenG(8, 8);
    expect(proposeRegions(s, { from: 0, to: 7, reason: "selection" }).map(x => [x.from, x.to])).toEqual([[0, 7]]);
    expect(proposeRegions(s, { from: 0, to: 15, reason: "selection", tracks: [3] })).toEqual([]);
  });
  it("is deterministic and does not change the song", () => {
    const s = cThenG(8, 8);
    const before = JSON.stringify(s);
    expect(proposeRegions(s, wholeScope(s))).toEqual(proposeRegions(s, wholeScope(s)));
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe("final review: a minor or blues reading under the key it belongs to is not a change of key", () => {
  const A = 57, Aprog = [[A, A + 3, A + 7], [A + 5, A + 8, A + 12], [A + 7, A + 11, A + 14], [A, A + 3, A + 7]]; // Am, Dm, E (con sol diesis), Am
  it("harmonic minor under the key of its relative major", () => {
    const s = keysSong(8); fill(s, 0, 7, Aprog);
    const ps = proposeRegions(s, wholeScope(s));
    expect(ps).toHaveLength(1);
    expect(ps[0].best.tonic).toBe(9);
    expect(ps[0].conflicts).toBe(false);
  });
  it("the same material under the wrong key is still a conflict", () => {
    const s = keysSong(8); fill(s, 0, 7, Aprog);
    for (const b of s.bars) b.key = 3; // La maggiore: fa, do, sol diesis non fanno la sua armatura quanto basta
    for (const x of proposeRegions(s, wholeScope(s))) expect(x.best.tonic === 9 ? x.conflicts : true).toBe(true);
  });
  it("a blues scale under the key of its relative major", () => {
    const s = keysSong(8);
    const bluesBar = (b: number) => { s.tracks[0].bars[b] = [[A, A + 3, A + 5, A + 6].map(m => ({ d: 4 as const, notes: [{ s: 0, f: m }] }))]; };
    for (let b = 0; b < 8; b++) bluesBar(b);
    for (let b = 1; b < 8; b += 2) s.tracks[0].bars[b] = [[A + 7, A + 10, A, A + 3].map(m => ({ d: 4 as const, notes: [{ s: 0, f: m }] }))];
    const ps = proposeRegions(s, wholeScope(s));
    expect(ps.length).toBeGreaterThan(0);
    for (const p of ps) if (p.best.scaleId.startsWith("blues-minor") && p.best.tonic === 9) expect(p.conflicts).toBe(false);
  });
});

describe("final minors: an unknown declared scale", () => {
  it("is not read as a conflict: the key signature governs until the declaration is understood", () => {
    const s = keysSong(8); fill(s, 0, 7, IN_C);
    setScaleDecl(s.bars, 0, { tonic: 0, id: "major" });
    s.bars[0].scale = { tonic: 0, id: "hirajoshi" }; // un file di un'altra versione
    const ps = proposeRegions(s, wholeScope(s));
    expect(ps.length).toBeGreaterThan(0);
    for (const p of ps) { expect(p.conflicts).toBe(false); expect(p.governedBy).toBe("key"); }
  });
});
