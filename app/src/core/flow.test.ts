import { describe, expect, it } from "vitest";
import { performance_ } from "../audio";
import { demoSong } from "../model";
import { expandFlow } from "./flow";
import { fromSong } from "./fromSong";
import { measure } from "./fixtures";
import type { Measure } from "./types";

const range = (a: number, z: number) => Array.from({ length: z - a + 1 }, (_, i) => a + i);
const build = (n: number, flags: Record<number, Partial<Measure>> = {}): Measure[] => Array.from({ length: n }, (_, i) => ({ ...measure(), ...flags[i] }));
const idx = (ms: Measure[], limit?: number) => expandFlow(ms, limit).order.map(o => o.index);

describe("expandFlow", () => {
  it("repeat 2x over bars 4..7 of the demo expands as the prototype does", () => {
    const song = demoSong(), s = fromSong(song);
    const ms = s.sections.flatMap(d => d.segments[s.groups[0].id].measures);
    expect(idx(ms)).toEqual([...range(0, 7), ...range(4, 7), ...range(8, 15)]);
    expect(idx(ms)).toEqual(performance_(song).map(o => o.bar));
  });
  it("alternate endings A B C(1) D(2) E with repeatEnd 2 on C give A B C A B D E", () => {
    const ms = build(5, { 2: { ending: [1], repeatEnd: 2 }, 3: { ending: [2] }, 0: { repeatStart: true } });
    expect(idx(ms)).toEqual([0, 1, 2, 0, 1, 3, 4]);
    expect(expandFlow(ms).diagnostics).toEqual([]);
  });
  it("pass numbers are recorded", () => {
    const ms = build(8, { 4: { repeatStart: true }, 7: { repeatEnd: 2 } });
    expect(expandFlow(ms).order.filter(o => o.index === 4).map(o => o.pass)).toEqual([1, 2]);
  });
  it("an ending for pass 3 with repeat count 2 is FLOW_UNREACHABLE and not played", () => {
    const ms = build(4, { 0: { repeatStart: true }, 1: { repeatEnd: 2 }, 2: { ending: [3] } });
    const r = expandFlow(ms);
    expect(r.order.map(o => o.index)).toEqual([0, 1, 0, 1, 3]);
    expect(r.diagnostics.map(d => d.code)).toEqual(["FLOW_UNREACHABLE"]);
    expect(r.diagnostics[0].at.measureId).toBe(ms[2].id);
  });
  it("repeatEnd without a start repeats from the section start and is FLOW_MALFORMED", () => {
    const ms = build(3, { 1: { repeatEnd: 2 } });
    const r = expandFlow(ms);
    expect(r.order.map(o => o.index)).toEqual([0, 1, 0, 1, 2]);
    expect(r.diagnostics.map(d => d.code)).toEqual(["FLOW_MALFORMED"]);
  });
  it.each([0, -1, Infinity, 1.5])("repeat count %s is FLOW_MALFORMED and expands once", count => {
    const ms = build(3, { 0: { repeatStart: true }, 1: { repeatEnd: count } });
    const r = expandFlow(ms);
    expect(r.order.map(o => o.index)).toEqual([0, 1, 2]);
    expect(r.diagnostics.map(d => d.code)).toContain("FLOW_MALFORMED");
  });
  it("a loop that exceeds the limit returns FLOW_NONTERMINATING with the partial order", () => {
    const ms = build(2, { 0: { repeatStart: true }, 1: { repeatEnd: 99 } });
    const r = expandFlow(ms, 10);
    expect(r.order).toHaveLength(10);
    expect(r.diagnostics.map(d => d.code)).toContain("FLOW_NONTERMINATING");
  });
  it("does not truncate silently below the limit", () => {
    const ms = build(60, { 0: { repeatStart: true }, 59: { repeatEnd: 99 } });
    expect(expandFlow(ms).order).toHaveLength(60 * 99);
  });
  it("is deterministic and does not mutate its input", () => {
    const ms = build(4, { 0: { repeatStart: true }, 1: { repeatEnd: 3 } }), before = JSON.stringify(ms);
    expect(expandFlow(ms)).toEqual(expandFlow(ms));
    expect(JSON.stringify(ms)).toBe(before);
  });
});
