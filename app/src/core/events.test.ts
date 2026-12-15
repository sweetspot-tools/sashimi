import { describe, expect, it } from "vitest";
import { extractEvents } from "./events";
import { measure } from "./fixtures";
import { makeIdGen } from "./ids";
import { rat, type Length } from "./rational";
import type { Voice } from "./types";

const q: Length = { d: 4 }, h: Length = { d: 2 }, g = makeIdGen("e");
/** Voce con una nota per tempo; `tie` marca le note che continuano la precedente. */
const v = (...items: (Length | [Length, "tie"])[]): Voice => ({
  id: g("v"),
  beats: items.map(i => { const [len, tie] = Array.isArray(i) ? i : [i, ""]; return { id: g("b"), len, notes: [{ id: g("n"), written: 64, concert: 64, string: 1, ...(tie ? { tie: true } : {}) }] }; }),
});

describe("event extraction", () => {
  it("overfilled 4/4 yields four events and skips the fifth", () => {
    const r = extractEvents([measure()], [[v(q, q, q, q, q)]]);
    expect(r.events[0]).toHaveLength(4);
  });
  it("untied half note starting on beat 4 is truncated to the barline and diagnosed", () => {
    const r = extractEvents([measure()], [[v(q, q, q, h)]]);
    expect(r.events[0][3]).toMatchObject({ start: rat(3, 4), len: rat(1, 4) });
    expect(r.diagnostics.map(d => d.code)).toEqual(["NOTE_CROSSES_BARLINE"]);
  });
  it("tied note across the barline is one sustained event of 1/2", () => {
    const r = extractEvents([measure(), measure()], [[v(q, q, q, q)], [v([q, "tie"], q, q, q)]]);
    expect(r.events[0][3]).toMatchObject({ start: rat(3, 4), len: rat(1, 2) });
    expect(r.events[1]).toHaveLength(3);
    expect(r.diagnostics).toEqual([]);
  });
  it("ties inside one measure extend the first event", () => {
    const r = extractEvents([measure()], [[v(q, [q, "tie"], q, q)]]);
    expect(r.events[0]).toHaveLength(3);
    expect(r.events[0][0]).toMatchObject({ start: rat(0), len: rat(1, 2) });
  });
  it("a tie with nothing to tie to still sounds", () => {
    const r = extractEvents([measure()], [[v([q, "tie"], q, q, q)]]);
    expect(r.events[0]).toHaveLength(4);
  });
  it("following measure start is unaffected by overfill", () => {
    const r = extractEvents([measure(), measure()], [[v(q, q, q, q, q)], [v(q, q, q, q)]]);
    expect(r.events[1][0].start).toEqual(rat(0));
    expect(r.events[1]).toHaveLength(4);
  });
  it("does not mutate its input", () => {
    const input = [v(q, q, q, h)], before = JSON.stringify(input);
    extractEvents([measure()], [input]);
    expect(JSON.stringify(input)).toBe(before);
  });
  it("a tie does not jump over an empty measure", () => {
    const r = extractEvents([measure(), measure(), measure()], [[v(q, q, q, q)], [], [v([q, "tie"], q, q, q)]]);
    expect(r.events[0][3].len).toEqual(rat(1, 4));
    expect(r.events[2][0]).toMatchObject({ start: rat(0), len: rat(1, 4) });
  });
  it("a tie from an underfilled measure sounds as a new event and does not stretch the first", () => {
    const r = extractEvents([measure(), measure()], [[v(q, q)], [v([q, "tie"], q, q, q)]]);
    expect(r.events[0][1].len).toEqual(rat(1, 4));
    expect(r.events[1][0].start).toEqual(rat(0));
  });
});
