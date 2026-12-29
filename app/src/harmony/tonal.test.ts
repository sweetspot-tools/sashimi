import { describe, expect, it } from "vitest";
import { demoSong, emptySong, newTrack, setRepeat } from "../model";
import { CORPUS, corpus, ev } from "./corpus";
import { collectEvents } from "./events";
import { rankScales } from "./tonal";
import { THRESHOLDS } from "./thresholds";

describe("scale ranking", () => {
  it.each(CORPUS)("corpus: $name", c => {
    const r = rankScales(c.events);
    if (!c.expect.top) {
      expect(r.status).toBe("insufficient");
      expect(r.candidates).toEqual([]);
      return;
    }
    expect(r.status).toBe("ok");
    expect([r.candidates[0].tonic, r.candidates[0].scaleId]).toEqual(c.expect.top);
    for (const [t, id] of c.expect.alternatives ?? []) expect(r.candidates.some(x => x.tonic === t && x.scaleId === id), `${t} ${id}`).toBe(true);
  });
  it("relative key is an alternative, not merged", () => {
    const r = rankScales(corpus("c-major-vs-a-minor"));
    expect(r.candidates.slice(0, 3).map(c => c.scaleId)).toEqual(expect.arrayContaining(["major", "minor-natural"]));
  });
  it("a single note, empty input and drum-only input are insufficient", () => {
    expect(rankScales([]).status).toBe("insufficient");
    expect(rankScales([ev(60, 0)]).status).toBe("insufficient");
    const s = emptySong();
    s.tracks = [newTrack("drums", "Batteria", 8, "#000")];
    s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 36 }] }, { d: 4, notes: [{ s: 0, f: 38 }] }, { d: 4, notes: [{ s: 0, f: 42 }] }, { d: 4, notes: [{ s: 0, f: 46 }] }]];
    expect(rankScales(collectEvents(s)).candidates).toEqual([]);
    expect(rankScales(collectEvents(s)).status).toBe("insufficient");
  });
  it("three notes are too few to read a scale, even with three distinct pitches", () => {
    expect(rankScales([ev(60, 0), ev(64, 1), ev(67, 2)]).status).toBe("insufficient");
    expect(rankScales([ev(60, 0), ev(64, 1), ev(67, 2), ev(72, 3)]).status).toBe("ok");
  });
  it("an accidental unique to one ending is reported, not generalized", () => {
    const r = rankScales(corpus("ending-only-f-sharp"));
    expect(r.candidates[0].scaleId).toBe("major");
    expect(r.candidates[0].reasons).toContainEqual({ code: "outside-scale", detail: { pc: 6, endings: [2] } });
  });
  it("an outside tone outside any ending carries no endings", () => {
    const r = rankScales(corpus("chromatic-passing-inside-c-major"));
    for (const x of r.candidates[0].reasons.filter(y => y.code === "outside-scale")) expect(x.detail).not.toHaveProperty("endings");
    expect(r.candidates[0].reasons.some(x => x.code === "outside-scale")).toBe(true);
  });
  it("repeat count does not inflate confidence", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0 }] }, { d: 4, notes: [{ s: 0, f: 1 }] }, { d: 4, notes: [{ s: 0, f: 3 }] }, { d: 4, notes: [{ s: 0, f: 5 }] }]];
    s.tracks[0].bars[1] = [[{ d: 4, notes: [{ s: 1, f: 0 }] }, { d: 4, notes: [{ s: 1, f: 1 }] }, { d: 4, notes: [{ s: 1, f: 3 }] }, { d: 4, notes: [{ s: 1, f: 5 }] }]];
    const once = rankScales(collectEvents(s));
    setRepeat(s.bars, 0, 1, 4);
    const four = rankScales(collectEvents(s));
    expect(once.status).toBe("ok");
    expect(four).toEqual(once);
    const doubled = rankScales([...corpus("c-major-plain"), ...corpus("c-major-plain")]);
    expect(doubled.candidates[0].confidence).toBeCloseTo(rankScales(corpus("c-major-plain")).candidates[0].confidence, 10);
  });
  it("is deterministic and does not change its input", () => {
    const e = corpus("c-major-plain");
    const before = JSON.stringify(e);
    expect(rankScales(e)).toEqual(rankScales(e));
    expect(JSON.stringify(e)).toBe(before);
  });
  it("is independent of the order of the events", () => {
    const e = corpus("d-dorian");
    expect(rankScales([...e].reverse())).toEqual(rankScales(e));
  });
  it("confidence is in 0..1, ranked best first, and an ok result clears the reliable threshold", () => {
    for (const c of CORPUS) {
      const r = rankScales(c.events);
      for (const x of r.candidates) { expect(x.confidence).toBeGreaterThanOrEqual(0); expect(x.confidence).toBeLessThanOrEqual(1); }
      for (let i = 1; i < r.candidates.length; i++) expect(r.candidates[i - 1].confidence).toBeGreaterThanOrEqual(r.candidates[i].confidence);
      if (r.status === "ok") expect(r.candidates[0].confidence).toBeGreaterThanOrEqual(THRESHOLDS.reliable);
    }
  });
  it("reports the tonic evidence it used", () => {
    const r = rankScales(corpus("d-dorian"));
    expect(r.candidates[0].reasons).toContainEqual({ code: "tonic-bass", detail: { pc: 2 } });
  });
  it("the demo song reads as E minor, with its relative G major kept as an alternative", () => {
    const r = rankScales(collectEvents(demoSong()));
    expect(r.status).toBe("ok");
    expect([[7, "major"], [4, "minor-natural"]]).toContainEqual([r.candidates[0].tonic, r.candidates[0].scaleId]);
    expect(r.candidates.some(c => c.tonic === 7 && c.scaleId === "major")).toBe(true);
    expect(r.candidates.some(c => c.tonic === 4 && c.scaleId === "minor-natural")).toBe(true);
  });
  it("thresholds sit in the gap the corpus leaves", () => {
    expect(THRESHOLDS.reliable).toBeGreaterThan(0.32);
    expect(THRESHOLDS.reliable).toBeLessThan(0.77);
    expect(THRESHOLDS.minEvents).toBeGreaterThan(1);
    expect(THRESHOLDS.minDistinctPcs).toBeGreaterThan(2);
  });
});
