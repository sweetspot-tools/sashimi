import { describe, expect, it } from "vitest";
import { chordCandidates, chordPitchClasses, chordSymbol, parseChordSymbol } from "./chords";

const P = (pc: number, weight = 1, bass = false) => ({ pc, weight, bass });
const names = (c: ReturnType<typeof chordCandidates>) => c.map(x => x.symbol);

describe("chord symbols", () => {
  it.each(["Em9", "Cmaj7", "G", "D/F♯", "E5", "Bm7b5", "G7#9", "Csus4", "Cadd9", "C6", "Caug", "Cdim7", "C13b9"])("round-trips %s", s => expect(chordSymbol(parseChordSymbol(s)!)).toBe(s));
  it.each(["Csus2", "Cm", "Cdim", "C7", "Cm7", "Cm6", "C9", "Cmaj9", "C11", "Cmadd9", "CmMaj7", "C7b5", "C7#5", "C7b9", "C7#11", "C13", "Cmaj13", "Am9", "F♯m", "B♭7", "E♭maj7/G", "C/G"])("round-trips %s too", s => expect(chordSymbol(parseChordSymbol(s)!)).toBe(s));
  it("D/F# keeps an authored bass", () => expect(parseChordSymbol("D/F♯")).toMatchObject({ root: 2, bass: 6 }));
  it("reads the common spellings of the same chord", () => {
    expect(parseChordSymbol("Bb7")).toEqual(parseChordSymbol("B♭7"));
    expect(parseChordSymbol("F#m")).toEqual(parseChordSymbol("F♯m"));
    expect(parseChordSymbol("Cmin7")).toEqual(parseChordSymbol("Cm7"));
    expect(parseChordSymbol("C-7")).toEqual(parseChordSymbol("Cm7"));
    expect(parseChordSymbol("CM7")).toEqual(parseChordSymbol("Cmaj7"));
    expect(parseChordSymbol("Cm7♭5")).toEqual(parseChordSymbol("Cm7b5"));
    expect(parseChordSymbol("C+")).toEqual(parseChordSymbol("Caug"));
    expect(parseChordSymbol("C°7")).toEqual(parseChordSymbol("Cdim7"));
  });
  it("refuses what is not a chord, instead of guessing", () => {
    for (const bad of ["", "H", "C#x", "Cfoo", "7", "C/", "C/H", "Cmaj7b", " ", "C add9"]) expect(parseChordSymbol(bad), bad).toBeNull();
  });
  it("parses the roots", () => {
    expect(parseChordSymbol("C")!.root).toBe(0);
    expect(parseChordSymbol("A")!.root).toBe(9);
    expect(parseChordSymbol("Bb")!.root).toBe(10);
    expect(parseChordSymbol("C#")!.root).toBe(1);
    expect(parseChordSymbol("Fb")!.root).toBe(4);
  });
  it("gives the pitch classes of the vocabulary", () => {
    const pcs = (s: string) => chordPitchClasses(parseChordSymbol(s)!);
    expect(pcs("C")).toEqual([0, 4, 7]);
    expect(pcs("Am")).toEqual([0, 4, 9]);
    expect(pcs("Bdim")).toEqual([2, 5, 11]);
    expect(pcs("Caug")).toEqual([0, 4, 8]);
    expect(pcs("Csus2")).toEqual([0, 2, 7]);
    expect(pcs("Csus4")).toEqual([0, 5, 7]);
    expect(pcs("C6")).toEqual([0, 4, 7, 9]);
    expect(pcs("Cadd9")).toEqual([0, 2, 4, 7]);
    expect(pcs("C7")).toEqual([0, 4, 7, 10]);
    expect(pcs("Cmaj7")).toEqual([0, 4, 7, 11]);
    expect(pcs("Cm7")).toEqual([0, 3, 7, 10]);
    expect(pcs("Cdim7")).toEqual([0, 3, 6, 9]);
    expect(pcs("Cm7b5")).toEqual([0, 3, 6, 10]);
    expect(pcs("C9")).toEqual([0, 2, 4, 7, 10]);
    expect(pcs("C13")).toEqual([0, 2, 4, 7, 9, 10]);
    expect(pcs("C7b9")).toEqual([0, 1, 4, 7, 10]);
    expect(pcs("C7#9")).toEqual([0, 3, 4, 7, 10]);
    expect(pcs("C7#11")).toEqual([0, 4, 6, 7, 10]);
    expect(pcs("C7b5")).toEqual([0, 4, 6, 10]);
    expect(pcs("C7#5")).toEqual([0, 4, 8, 10]);
    expect(pcs("C13b9")).toEqual([0, 1, 4, 7, 9, 10]);
    expect(pcs("E5")).toEqual([4, 11]);
  });
  it("includes an authored bass even when it is outside the chord", () => {
    expect(chordPitchClasses(parseChordSymbol("D/F♯")!)).toEqual([2, 6, 9]);
    expect(chordPitchClasses(parseChordSymbol("C/D")!)).toEqual([0, 2, 4, 7]);
  });
});

describe("chord candidates", () => {
  it("a bare triad is not probable-only", () => {
    const c = chordCandidates([P(0, 1, true), P(4), P(7)]);
    expect(c[0].symbol).toBe("C");
    expect(c[0].probable).toBe(false);
    expect(c[0].rootless).toBe(false);
  });
  it("inversion is named with its bass", () => {
    const c = chordCandidates([P(4, 1, true), P(7), P(0)]);
    expect(c[0].symbol).toBe("C/E");
    expect(c[0].reasons).toContainEqual({ code: "inversion", detail: { bass: 4 } });
  });
  it("incomplete chord stays probable and lists the missing member", () => {
    const c = chordCandidates([P(0, 1, true), P(10), P(4)]);
    expect(c[0].symbol).toBe("C7");
    expect(c[0].probable).toBe(true);
    expect(c[0].reasons).toContainEqual({ code: "missing-member", detail: { pc: 7 } });
  });
  it("rootless collections are flagged uncertain, never authoritative", () => {
    const c = chordCandidates([P(4, 1, true), P(10), P(2), P(5)]);
    expect(c.some(x => x.rootless && x.probable)).toBe(true);
    for (const x of c.filter(y => y.rootless)) {
      expect(x.probable).toBe(true);
      expect(x.reasons.some(r => r.code === "rootless")).toBe(true);
    }
  });
  it("a rootless candidate never outranks a complete one with its root present", () => {
    const c = chordCandidates([P(0, 1, true), P(4), P(7), P(10), P(2)]);
    expect(c[0].rootless).toBe(false);
    expect(c[0].symbol).toBe("C9");
  });
  it("fewer than two distinct pitch classes gives no candidate", () => {
    expect(chordCandidates([P(0, 1, true)])).toEqual([]);
    expect(chordCandidates([P(0, 1, true), P(0, 2)])).toEqual([]);
    expect(chordCandidates([])).toEqual([]);
  });
  it("a fourth voice makes a seventh, not a triad with a stray note", () => {
    expect(chordCandidates([P(0, 1, true), P(4), P(7), P(11)])[0].symbol).toBe("Cmaj7");
    expect(chordCandidates([P(9, 1, true), P(0), P(4), P(7)])[0].symbol).toBe("Am7");
  });
  it("names the quality from the third", () => {
    expect(chordCandidates([P(9, 1, true), P(0), P(4)])[0].symbol).toBe("Am");
    expect(chordCandidates([P(11, 1, true), P(2), P(5)])[0].symbol).toBe("Bdim");
    expect(chordCandidates([P(0, 1, true), P(2), P(7)])[0].symbol).toMatch(/^Csus2/);
    expect(chordCandidates([P(0, 1, true), P(7)])[0].symbol).toBe("C5");
  });
  it("a passing tone with little weight lowers the chord less than a heavy foreign note, and is reported", () => {
    const light = chordCandidates([P(0, 1, true), P(4), P(7), P(2, 0.25)]);
    const heavy = chordCandidates([P(0, 1, true), P(4), P(7), P(1, 1)]);
    expect(light[0].symbol).toBe("C");
    expect(light[0].reasons).toContainEqual({ code: "non-chord-tone", detail: { pc: 2 } });
    expect(light[0].score).toBeGreaterThan(heavy[0].score);
  });
  it("an ambiguous sonority lists both readings and is marked probable", () => {
    const c = chordCandidates([P(0, 1, true), P(4), P(7), P(9)]);
    const s = names(c);
    expect(s).toContain("C6");
    expect(s).toContain("Am7/C");
    expect(c[0].probable).toBe(true);
  });
  it("a candidate must explain at least half of the weight", () => {
    const c = chordCandidates([P(0, 0.3, true), P(4, 0.3), P(1, 3), P(6, 3)]);
    expect(c[0].symbol).toBe("F♯5");
    expect(c.some(x => x.chord.root === 0)).toBe(false);
  });
  it("a tritone alone does not name a rootless chord", () => {
    expect(chordCandidates([P(4), P(10)])).toEqual([]);
  });
  it("aggregates repeated pitch classes and is order independent and deterministic", () => {
    const a = chordCandidates([P(0, 0.5, true), P(4), P(7), P(0, 0.5)]);
    const b = chordCandidates([P(7), P(0, 0.5), P(4), P(0, 0.5, true)]);
    expect(a).toEqual(b);
    expect(a).toEqual(chordCandidates([P(0, 0.5, true), P(4), P(7), P(0, 0.5)]));
  });
  it("scores stay ordered, best first", () => {
    const c = chordCandidates([P(0, 1, true), P(3), P(7), P(10)]);
    for (let i = 1; i < c.length; i++) expect(c[i - 1].score).toBeGreaterThanOrEqual(c[i].score);
    expect(c[0].symbol).toBe("Cm7");
  });
  it("every candidate symbol parses back to the chord it came from", () => {
    for (const c of chordCandidates([P(0, 1, true), P(3), P(6), P(9), P(10), P(4)])) expect(parseChordSymbol(c.symbol), c.symbol).toEqual(c.chord);
  });
});
