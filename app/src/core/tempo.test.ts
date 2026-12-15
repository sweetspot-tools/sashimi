import { describe, expect, it } from "vitest";
import { build } from "./fixtures";
import type { Id } from "./ids";
import { rat } from "./rational";
import { globalSegments, localToGlobal, resolveTempo, secondsFor } from "./tempo";
import type { TempoEvent } from "./types";

const A = "g:A" as Id, B = "g:B" as Id, profile = { strict: false };
const e = (segment: number, offset: ReturnType<typeof rat>, bpm: number, toBpm?: number): TempoEvent => ({
  id: `tempo:${segment}:${offset.n}/${offset.d}:${bpm}` as Id, segment, offset, bpm, transition: toBpm ? { kind: "ramp", toBpm } : { kind: "step" },
});

describe("tempo map", () => {
  it("whole-note segment, 120 bpm then 60 bpm at offset 1/2 lasts 3 s", () => {
    const r = resolveTempo([{ len: rat(1) }], [e(0, rat(0), 120), e(0, rat(1, 2), 60)], profile);
    expect(r.seconds[0]).toBeCloseTo(3, 9);
    expect(r.diagnostics).toEqual([]);
  });
  it("ramp 120 to 60 over one whole note lasts 4*ln(2) s", () => {
    expect(secondsFor(rat(1), 120, 60)).toBeCloseTo(4 * Math.log(2), 9);
    expect(secondsFor(rat(1), 120)).toBeCloseTo(2, 9);
    expect(secondsFor(rat(1), 100, 100)).toBeCloseTo(2.4, 9);
  });
  it("a ramp event runs to its target over the span until the next event", () => {
    const r = resolveTempo([{ len: rat(1) }], [e(0, rat(0), 120, 60)], profile);
    expect(r.seconds[0]).toBeCloseTo(4 * Math.log(2), 9);
  });
  it("the tempo carries into the next segment and defaults to 120", () => {
    const r = resolveTempo([{ len: rat(1) }, { len: rat(1) }], [e(0, rat(0), 60)], profile);
    expect(r.seconds).toEqual([4, 4]);
    expect(resolveTempo([{ len: rat(1) }], [], profile).seconds[0]).toBeCloseTo(2, 9);
  });
  it("an event beyond the segment length is kept and diagnosed TEMPO_UNREACHABLE", () => {
    const events = [e(0, rat(0), 120), e(0, rat(1), 60), e(3, rat(0), 90)], before = JSON.stringify(events);
    const r = resolveTempo([{ len: rat(1) }], events, profile);
    expect(r.diagnostics.map(d => d.code)).toEqual(["TEMPO_UNREACHABLE", "TEMPO_UNREACHABLE"]);
    expect(r.seconds[0]).toBeCloseTo(2, 9);
    expect(JSON.stringify(events)).toBe(before);
  });
  it("two events at the same position with different bpm are TEMPO_CONFLICT", () => {
    const r = resolveTempo([{ len: rat(1) }], [e(0, rat(0), 120), e(0, rat(0), 90)], profile);
    expect(r.diagnostics.map(d => d.code)).toEqual(["TEMPO_CONFLICT"]);
    expect(r.seconds[0]).toBeCloseTo(2, 9);
  });
  it("global segments follow the shared anchors", () => {
    const s = build([{ [A]: { bars: [[4, 4], [4, 4]] }, [B]: { bars: [[4, 4], [4, 4]] } }, { [A]: { bars: [[4, 4]] }, [B]: { bars: [[4, 4]] } }]);
    expect(globalSegments(s)).toEqual([{ start: rat(0), len: rat(2) }, { start: rat(2), len: rat(1) }]);
  });
  it("an edit initiated from group B local position maps to the same global event as group A", () => {
    const s = build([{ [A]: { bars: [[4, 4], [4, 4]] }, [B]: { bars: [[8, 8], [8, 8]] } }, { [A]: { bars: [[4, 4]] }, [B]: { bars: [[4, 4]] } }]);
    const mA = s.sections[0].segments[A].measures[1].id, mB = s.sections[0].segments[B].measures[1].id;
    expect(localToGlobal(s, A, mA, rat(1, 2))).toEqual({ segment: 0, offset: rat(3, 2) });
    expect(localToGlobal(s, A, mA, rat(1, 2))).toEqual(localToGlobal(s, B, mB, rat(1, 2)));
  });
  it("a position in a later instance lands in a later segment", () => {
    const s = build([{ [A]: { bars: [[4, 4]] }, [B]: { bars: [[4, 4]] } }, { [A]: { bars: [[4, 4]] }, [B]: { bars: [[4, 4]] } }]);
    expect(localToGlobal(s, A, s.sections[1].segments[A].measures[0].id, rat(1, 4))).toEqual({ segment: 1, offset: rat(1, 4) });
  });
  it("an unknown measure maps to null", () => expect(localToGlobal(build([{ [A]: { bars: [[4, 4]] }, [B]: { bars: [[4, 4]] } }]), A, "nope" as Id, rat(0))).toBeNull());
  it("a bpm of zero, a negative bpm and a ramp to nothing are TEMPO_INVALID and never produce NaN seconds", () => {
    const r = resolveTempo([{ len: rat(1) }], [e(0, rat(0), 0), e(0, rat(1, 4), -5), e(0, rat(1, 2), 100, -3)], profile);
    expect(r.diagnostics.map(d => d.code)).toEqual(["TEMPO_INVALID", "TEMPO_INVALID", "TEMPO_INVALID"]);
    expect(r.seconds[0]).toBeCloseTo(2, 9);
  });
  it("two events at one position with different transitions are a conflict", () => {
    const r = resolveTempo([{ len: rat(1) }], [e(0, rat(0), 100), e(0, rat(0), 100, 140)], profile);
    expect(r.diagnostics.map(d => d.code)).toEqual(["TEMPO_CONFLICT"]);
  });
});
