import { describe, expect, it } from "vitest";
import { beats, measure, voice } from "./fixtures";
import { nominal, performed, validateMeasures, voiceLength } from "./measures";
import { rat, type Length } from "./rational";
import type { Measure } from "./types";

const q: Length = { d: 4 }, e: Length = { d: 8 };
const codes = (ms: Measure[], vs: ReturnType<typeof voice>[][], strict = false) => validateMeasures(ms, vs, { strict }).map(d => d.code);

describe("measure validity", () => {
  it("underfilled 4/4 keeps nominal length and adds no rest", () => {
    const m = measure(), v = voice(q, q, q);
    expect(performed(m)).toEqual(rat(1));
    expect(codes([m], [[v]])).toEqual(["MEASURE_UNDERFILLED"]);
    expect(v.beats).toHaveLength(3);
  });
  it("overfilled 4/4 keeps five quarters and diagnoses the excess", () => {
    const v = voice(q, q, q, q, q);
    expect(codes([measure()], [[v]])).toEqual(["MEASURE_OVERFILLED"]);
    expect(v.beats).toHaveLength(5);
  });
  it("an empty measure is not underfilled", () => expect(codes([measure()], [[voice()]])).toEqual([]));
  it("a full measure has no diagnostics", () => expect(codes([measure()], [[voice(q, q, q, q)]])).toEqual([]));
  it("eleven sixteenths in the time of eight fill a half measure exactly", () => {
    const v = voice(...Array.from({ length: 11 }, () => ({ d: 16, tup: [11, 8] }) as Length));
    expect(voiceLength(v)).toEqual(rat(1, 2));
    expect(codes([measure([2, 4])], [[v]])).toEqual([]);
  });
  it("pickup 1/4 plus complement 3/4 in 4/4 has no diagnostics", () => {
    const p = { ...measure([4, 4], "pickup"), declared: rat(1, 4) }, c = { ...measure([4, 4], "complement"), declared: rat(3, 4) };
    expect(codes([p, c], [[voice(q)], [voice(q, q, q)]])).toEqual([]);
  });
  it("pickup 1/4 plus complement 1/2 warns PICKUP_UNPAIRED and the strict profile makes it an error", () => {
    const p = { ...measure([4, 4], "pickup"), declared: rat(1, 4) }, c = { ...measure([4, 4], "complement"), declared: rat(1, 2) };
    const vs = [[voice(q)], [voice(q, q)]];
    expect(codes([p, c], vs)).toEqual(["PICKUP_UNPAIRED"]);
    expect(validateMeasures([p, c], vs, { strict: false })[0].severity).toBe("warning");
    expect(validateMeasures([p, c], vs, { strict: true })[0].severity).toBe("error");
  });
  it("a pickup with no complement is unpaired", () => {
    const p = { ...measure([4, 4], "pickup"), declared: rat(1, 4) };
    expect(codes([p, measure()], [[voice(q)], [voice(q, q, q, q)]])).toEqual(["PICKUP_UNPAIRED"]);
  });
  it("partial measure 3/8 with three eighths is valid and not padded", () => {
    const m = { ...measure([4, 4], "partial"), declared: rat(3, 8) }, v = voice(e, e, e);
    expect(performed(m)).toEqual(rat(3, 8));
    expect(nominal(m)).toEqual(rat(1));
    expect(codes([m], [[v]])).toEqual([]);
  });
  it("free measure never produces length diagnostics", () => {
    expect(codes([measure([4, 4], "free")], [[voice(q, q, q, q, q, q)]])).toEqual([]);
    expect(beats(q)).toHaveLength(1);
  });
});
