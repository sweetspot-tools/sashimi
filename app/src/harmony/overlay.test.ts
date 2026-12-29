import { describe, expect, it } from "vitest";
import { newTrack } from "../model";
import { ScaleDecl } from "./authored";
import { parseChordSymbol } from "./chords";
import { PitchMark, ScaleContext, fretPitches, markPitch, scaleStatus } from "./overlay";

const authored = (tonic: number, id: string): ScaleContext => ({ source: "authored", decl: { tonic, id } as ScaleDecl });
const derived = (tonic: number, id: string, confidence: number): ScaleContext => ({ source: "derived", decl: { tonic, id } as ScaleDecl, confidence });
const off = { chordOverlay: false, selected: [] as number[] };
const withChord = (ctx: ScaleContext, sym: string, source: "authored" | "derived" = "authored"): ScaleContext => ({ ...ctx, chord: { chord: parseChordSymbol(sym)!, source } });

describe("markPitch", () => {
  it("tonic, scale member and chromatic differ by shape, not only color", () => {
    const ctx = authored(0, "major");
    const [t, s, c] = [60, 62, 61].map(m => markPitch(m, ctx, off));
    expect([t.role, s.role, c.role]).toEqual(["tonic", "scale", "chromatic"]);
    expect(new Set([t.shape, s.shape, c.shape]).size).toBe(3);
  });
  it("a chromatic note is never labeled forbidden", () => {
    for (const m of [61, 63, 66, 68, 70]) expect(markPitch(m, authored(0, "major"), off).ariaLabel).not.toMatch(/vietat|errat|wrong|forbidden|sbagliat|proibit/i);
  });
  it("a chromatic note says only that it is outside the scale", () => expect(markPitch(61, authored(0, "major"), off).ariaLabel).toMatch(/fuori dalla scala/));
  it("every role has its own shape", () => {
    const ctx = withChord(authored(0, "major"), "Am");
    const marks: PitchMark[] = [
      markPitch(60, ctx, { chordOverlay: false, selected: [] }), markPitch(62, ctx, off), markPitch(61, ctx, off),
      markPitch(64, ctx, { chordOverlay: true, selected: [] }), markPitch(65, ctx, { chordOverlay: false, selected: [65] }),
    ];
    expect(marks.map(m => m.role)).toEqual(["tonic", "scale", "chromatic", "chord", "selected"]);
    expect(new Set(marks.map(m => m.shape)).size).toBe(5);
  });
  it("chord overlay is off by default and does not hide the scale", () => {
    const ctx = withChord(authored(0, "major"), "Am");
    expect(markPitch(64, ctx, off).role).toBe("scale");
    expect(markPitch(64, ctx, { chordOverlay: true, selected: [] }).role).toBe("chord");
    expect(markPitch(62, ctx, { chordOverlay: true, selected: [] }).role).toBe("scale");
  });
  it("overlay on without a chord changes nothing", () => expect(markPitch(64, authored(0, "major"), { chordOverlay: true, selected: [] }).role).toBe("scale"));
  it("the tonic keeps its role under the chord overlay and the chord is still named", () => {
    const m = markPitch(60, withChord(authored(0, "major"), "Am"), { chordOverlay: true, selected: [] });
    expect(m.role).toBe("tonic");
    expect(m.ariaLabel).toMatch(/tonica/);
    expect(m.ariaLabel).toMatch(/accordo Am/);
  });
  it("a chord tone outside the scale is a chord member and says it is outside the scale", () => {
    const m = markPitch(66, withChord(authored(0, "major"), "D7"), { chordOverlay: true, selected: [] });
    expect(m.role).toBe("chord");
    expect(m.ariaLabel).toMatch(/fuori dalla scala/);
  });
  it("a derived chord is named as derived", () => {
    expect(markPitch(64, withChord(authored(0, "major"), "Am", "derived"), { chordOverlay: true, selected: [] }).ariaLabel).toMatch(/derivato|proposto/);
    expect(markPitch(64, withChord(authored(0, "major"), "Am", "authored"), { chordOverlay: true, selected: [] }).ariaLabel).not.toMatch(/derivato|proposto/);
  });
  it("selected pitch outranks scale role but keeps its name and its scale facts", () => {
    const m = markPitch(62, authored(0, "major"), { chordOverlay: false, selected: [62] });
    expect(m.role).toBe("selected");
    expect(m.ariaLabel).toMatch(/Re/);
    expect(m.ariaLabel).toMatch(/selezionata/);
    expect(m.ariaLabel).toMatch(/nella scala/);
  });
  it("selection is by pitch class and octave: another octave is not selected", () => {
    expect(markPitch(74, authored(0, "major"), { chordOverlay: false, selected: [62] }).role).toBe("scale");
    expect(markPitch(62, authored(0, "major"), { chordOverlay: false, selected: [62, 64] }).role).toBe("selected");
  });
  it("a selected tonic is shown as selected and still named as the tonic", () => {
    const m = markPitch(60, authored(0, "major"), { chordOverlay: false, selected: [60] });
    expect(m.role).toBe("selected");
    expect(m.ariaLabel).toMatch(/selezionata/);
    expect(m.ariaLabel).toMatch(/tonica/);
  });
  it("source none ignores any scale it carries", () => {
    expect(markPitch(60, { source: "none", decl: { tonic: 0, id: "major" } }, off).shape).toBe("plain");
    expect(scaleStatus({ source: "none", decl: { tonic: 0, id: "major" } })).toBe("Nessuna scala affidabile");
  });
  it("a tonic in another octave is still the tonic", () => expect(markPitch(72 + 12, authored(0, "major"), off).role).toBe("tonic"));
  it("works for a non-zero tonic and a pentatonic scale", () => {
    const ctx = authored(9, "pentatonic-minor");
    expect([57, 60, 62, 64, 67, 59].map(m => markPitch(m, ctx, off).role)).toEqual(["tonic", "scale", "scale", "scale", "scale", "chromatic"]);
  });
  it("with no scale nothing is marked and nothing is judged", () => {
    const m = markPitch(61, { source: "none" }, off);
    expect(m.shape).toBe("plain");
    expect(m.ariaLabel).toBe("Do♯4");
    expect(m.label).toBe("Do♯");
  });
  it("with no scale a selected pitch still shows as selected", () => {
    const m = markPitch(61, { source: "none" }, { chordOverlay: false, selected: [61] });
    expect(m.role).toBe("selected");
    expect(m.ariaLabel).not.toMatch(/scala/);
  });
  it("an unknown scale id behaves as no scale", () => expect(markPitch(60, { source: "authored", decl: { tonic: 0, id: "nope" } }, off).shape).toBe("plain"));
  it("the label is the note name and the aria label carries the octave", () => {
    const m = markPitch(64, authored(0, "major"), off);
    expect(m.label).toBe("Mi");
    expect(m.ariaLabel).toMatch(/^Mi4/);
  });
  it("a derived scale marks the same roles but the aria label says it is a proposal", () => {
    const m = markPitch(60, derived(0, "major", 0.8), off);
    expect(m.role).toBe("tonic");
    expect(m.ariaLabel).toMatch(/proposta/);
    expect(markPitch(60, authored(0, "major"), off).ariaLabel).not.toMatch(/proposta/);
  });
  it("negative and large pitches stay in range", () => {
    expect(markPitch(0, authored(0, "major"), off).role).toBe("tonic");
    expect(markPitch(127, authored(7, "major"), off).role).toBe("tonic");
  });
});

describe("scaleStatus", () => {
  it("authored versus derived is part of the accessible text", () => {
    expect(scaleStatus(derived(9, "minor-natural", 0.8))).toMatch(/proposta|derivata/i);
    expect(scaleStatus(authored(9, "minor-natural"))).toMatch(/dichiarata/i);
  });
  it("names tonic and scale", () => {
    expect(scaleStatus(authored(9, "pentatonic-minor"))).toBe("Scala dichiarata: La pentatonica minore");
    expect(scaleStatus(derived(7, "major", 0.9))).toBe("Scala proposta (derivata): Sol maggiore");
  });
  it("no reliable scale is stated, not guessed", () => expect(scaleStatus({ source: "none" })).toBe("Nessuna scala affidabile"));
  it("an authored or derived context without a known scale is stated as no scale", () => {
    expect(scaleStatus({ source: "authored" })).toBe("Nessuna scala affidabile");
    expect(scaleStatus({ source: "derived", decl: { tonic: 0, id: "nope" }, confidence: 0.9 })).toBe("Nessuna scala affidabile");
  });
});

describe("fretPitches", () => {
  it("honors drop D, capo and a 7-string", () => {
    const t = newTrack("electric", "G", 1, "#000");
    t.strings = [64, 59, 55, 50, 45, 38];
    t.capo = 2;
    expect(fretPitches(t)(5, 0)).toBe(40);
    expect(fretPitches(t)(0, 5)).toBe(71);
    t.strings = [64, 59, 55, 50, 45, 40, 35];
    expect(fretPitches(t)(6, 0)).toBe(37);
  });
  it("adds the transposition of the part, so marks speak in sounding pitch", () => {
    const t = newTrack("electric", "G", 1, "#000");
    t.transpose = -12;
    const base = newTrack("electric", "G", 1, "#000");
    expect(fretPitches(t)(2, 3)).toBe(fretPitches(base)(2, 3) - 12);
  });
  it("a track without transpose adds nothing", () => {
    const t = newTrack("bass", "B", 1, "#000");
    expect(fretPitches(t)(3, 0)).toBe(t.strings[3] + t.capo);
  });
});

describe("final minors: a declared scale the catalog does not know", () => {
  it("is diagnosed by name, not reported as no reliable scale", () => {
    const st = scaleStatus({ source: "authored", decl: { tonic: 2, id: "hirajoshi" } });
    expect(st).toMatch(/sconosciut/i);
    expect(st).toContain("hirajoshi");
    expect(st).not.toMatch(/Nessuna scala affidabile/);
  });
  it("marks nothing as in or out of the scale", () => {
    const m = markPitch(62, { source: "authored", decl: { tonic: 2, id: "hirajoshi" } }, { chordOverlay: false, selected: [] });
    expect(m.role).toBe("chromatic");
  });
});

describe("final minors: a pitch in the audition set says so", () => {
  const ctx: ScaleContext = { source: "authored", decl: { tonic: 0, id: "major" } };
  it("is named in listening, not as selected, when it comes from the audition set", () => {
    const m = markPitch(64, ctx, { chordOverlay: false, selected: [], auditioned: [64] });
    expect(m.role).toBe("selected");
    expect(m.ariaLabel).toContain("in ascolto");
    expect(m.ariaLabel).not.toContain("selezionata");
  });
  it("a written note keeps the selected name", () => {
    const m = markPitch(64, ctx, { chordOverlay: false, selected: [64], auditioned: [] });
    expect(m.ariaLabel).toContain("selezionata");
    expect(m.ariaLabel).not.toContain("in ascolto");
  });
  it("both at once name both", () => {
    const m = markPitch(64, ctx, { chordOverlay: false, selected: [64], auditioned: [64] });
    expect(m.ariaLabel).toContain("selezionata");
    expect(m.ariaLabel).toContain("in ascolto");
  });
});
