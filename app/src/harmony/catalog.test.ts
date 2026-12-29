import { describe, expect, it } from "vitest";
import { CATALOG_VERSION, SCALES, compatibleKey, scaleById, scalePitchClasses } from "./catalog";

describe("scale catalog", () => {
  it("lists the spec catalog with stable ids", () => expect(SCALES.map(s => s.id)).toEqual(["major", "minor-natural", "minor-harmonic", "minor-melodic", "dorian", "phrygian", "lydian", "mixolydian", "locrian", "pentatonic-major", "pentatonic-minor", "blues-minor", "blues-major"]));
  it("is versioned", () => expect(CATALOG_VERSION).toBe(1));
  it("gives every scale names in both languages and a sorted interval set starting at the tonic", () => {
    for (const s of SCALES) {
      expect(s.names.it.length).toBeGreaterThan(0);
      expect(s.names.en.length).toBeGreaterThan(0);
      expect(s.intervals[0]).toBe(0);
      expect([...s.intervals].sort((a, b) => a - b)).toEqual(s.intervals);
      expect(new Set(s.intervals).size).toBe(s.intervals.length);
    }
  });
  it("builds pitch classes", () => {
    expect(scalePitchClasses(0, "major")).toEqual([0, 2, 4, 5, 7, 9, 11]);
    expect(scalePitchClasses(9, "pentatonic-minor")).toEqual([0, 2, 4, 7, 9]);
  });
  it("wraps around the octave and stays sorted", () => expect(scalePitchClasses(10, "major")).toEqual([0, 2, 3, 5, 7, 9, 10]));
  it("compatible key", () => {
    expect(compatibleKey(0, "major")).toBe(0);
    expect(compatibleKey(9, "minor-natural")).toBe(0);
    expect(compatibleKey(2, "dorian")).toBe(0);
    expect(compatibleKey(10, "major")).toBe(-2);
    expect(compatibleKey(1, "major")).toBe(-5);
  });
  it("F#/Gb tie resolves to sharps and minor uses the relative major", () => {
    expect(compatibleKey(6, "major")).toBe(6);
    expect(compatibleKey(6, "minor-natural")).toBe(3);
    expect(compatibleKey(9, "blues-minor")).toBe(0);
  });
  it("every mode uses its parent major, whatever the tonic", () => {
    const parent: Record<string, number> = { dorian: 10, phrygian: 8, lydian: 7, mixolydian: 5, locrian: 1 };
    for (const [id, back] of Object.entries(parent)) for (let t = 0; t < 12; t++) expect(compatibleKey(t, id)).toBe(compatibleKey((t + back) % 12, "major"));
  });
  it("minor-family scales share the relative major's signature", () => {
    for (const id of ["minor-natural", "minor-harmonic", "minor-melodic", "pentatonic-minor", "blues-minor"]) for (let t = 0; t < 12; t++) expect(compatibleKey(t, id)).toBe(compatibleKey((t + 3) % 12, "major"));
  });
  it("always stays within -7..7", () => {
    for (const s of SCALES) for (let t = 0; t < 12; t++) { const k = compatibleKey(t, s.id); expect(k).toBeGreaterThanOrEqual(-7); expect(k).toBeLessThanOrEqual(7); }
  });
  it("unknown id is diagnosed, not remapped", () => {
    expect(scaleById("made-up")).toBeUndefined();
    expect(scalePitchClasses(0, "made-up")).toEqual([]);
    expect(() => compatibleKey(0, "made-up")).toThrow(RangeError);
  });
});
