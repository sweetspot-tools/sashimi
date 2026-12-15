import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song } from "../model";
import { acceptCombination, changeCombination, integrateRemote, serialize } from "./combination";
import { ensureIds } from "./ids";
import { createAlternative, createGroup, setActive } from "./lifecycle";
import { parseExperiments } from "./parse";
import type { Experiments, Op, Scope } from "./types";
import { activeCombination } from "./view";

const cell = (f = 0): Beat[][] => [[bt(4, `1/${f}`), bt(4), bt(4), bt(4)]];
const make = (n = 12): Song => { const s = songOf(Array.from({ length: 2 }, () => Array.from({ length: n }, () => cell()))); ensureIds(s); return s; };
const rng = (s: Song, a: number, b: number): Scope => ({ kind: "measures", fromBar: s.bars[a].id!, toBar: s.bars[b].id!, tracks: "all" });
const cellOp = (s: Song, bar: number, f: number): Op => ({ op: "cell", bar: s.bars[bar].id!, track: s.tracks[0].id, cell: cell(f) });
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

/** Un gruppo con le alternative A e B, ognuna con una modifica alla battuta `bar`. */
function addGroup(exp: Experiments, s: Song, a: number, b: number, bar: number, name: string): { exp: Experiments; gid: string; A: string; B: string } {
  let e = createGroup(exp, s, rng(s, a, b), name);
  const gid = e.groups[e.groups.length - 1].id;
  const A = createAlternative(e, s, gid); e = A.exp;
  const B = createAlternative(e, s, gid, "original"); e = B.exp;
  e = { groups: e.groups.map(g => (g.id !== gid ? g : { ...g, active: "original", alternatives: g.alternatives.map((x, i) => ({ ...x, changes: [cellOp(s, bar, 5 + i)] })) })) };
  return { exp: e, gid, A: A.id, B: B.id };
}
/** Due gruppi lontani, compatibili, e un terzo che tocca la stessa cella del primo. */
function world() {
  const s = make(), one = addGroup({ groups: [] }, s, 1, 3, 2, "Strofa"), two = addGroup(one.exp, s, 6, 8, 7, "Ritornello"), three = addGroup(two.exp, s, 1, 4, 2, "Ponte");
  return { s, one, two, three, exp: three.exp };
}
const now = 1_700_000_000_000;

describe("changeCombination", () => {
  it("produces a hidden technical commit that is not a musical revision", () => {
    const w = world(), r = changeCombination(w.exp, { [w.one.gid]: w.one.A }, "me", now);
    expect(r.commit).toEqual({ kind: "active-combination", combination: activeCombination(r.exp), author: "me", at: now, hidden: true, countsAsMusicalRevision: false });
    expect(r.exp.groups.find(g => g.id === w.one.gid)!.active).toBe(w.one.A);
  });
  it("leaves the contents of every group and alternative identical", () => {
    const w = world(), r = changeCombination(w.exp, { [w.one.gid]: w.one.A, [w.two.gid]: w.two.B }, "me", now);
    r.exp.groups.forEach((g, i) => {
      const { active: _a, ...rest } = g, { active: _b, ...before } = w.exp.groups[i];
      expect(rest).toEqual(before);
      g.alternatives.forEach((a, k) => expect(a).toBe(w.exp.groups[i].alternatives[k]));
    });
  });
  it("groups the next combination does not name keep their state", () => {
    const w = world(), base = { groups: w.exp.groups.map(g => (g.id === w.two.gid ? { ...g, active: w.two.A } : g)) };
    const r = changeCombination(base, { [w.one.gid]: w.one.B }, "me", now);
    expect(activeCombination(r.exp)).toEqual({ [w.one.gid]: w.one.B, [w.two.gid]: w.two.A, [w.three.gid]: "original" });
  });
  it("an unchanged combination returns the same experiments", () => {
    const w = world();
    expect(changeCombination(w.exp, activeCombination(w.exp), "me", now).exp).toBe(w.exp);
  });
  it("an unknown group or alternative is refused", () => {
    const w = world();
    expect(() => changeCombination(w.exp, { nope: "original" }, "me", now)).toThrow();
    expect(() => changeCombination(w.exp, { [w.one.gid]: "nope" }, "me", now)).toThrow();
  });
  it("two conflicting groups cannot be activated together", () => {
    const w = world();
    expect(() => changeCombination(w.exp, { [w.one.gid]: w.one.A, [w.three.gid]: w.three.A }, "me", now)).toThrow(/conflitt|compatib/i);
  });
});

describe("acceptCombination", () => {
  const all = () => true;
  it("accepts a combination whose payloads are all available", () => {
    const w = world(), r = acceptCombination(w.exp, { [w.one.gid]: w.one.A, [w.two.gid]: w.two.B }, all);
    expect(r.accepted).toBe(true);
    if (r.accepted) expect(activeCombination(r.exp)).toEqual({ [w.one.gid]: w.one.A, [w.two.gid]: w.two.B, [w.three.gid]: "original" });
  });
  it("a missing payload keeps the prior combination and names the missing alternative", () => {
    const w = world(), prior = changeCombination(w.exp, { [w.one.gid]: w.one.A }, "me", now).exp;
    const r = acceptCombination(prior, { [w.one.gid]: w.one.B, [w.two.gid]: w.two.A }, (_g, a) => a !== w.two.A);
    expect(r.accepted).toBe(false);
    if (!r.accepted) { expect(r.missing).toEqual([{ groupId: w.two.gid, altId: w.two.A }]); expect(r.kept).toEqual(activeCombination(prior)); }
  });
  it("never falls back to Original silently", () => {
    const w = world(), prior = changeCombination(w.exp, { [w.one.gid]: w.one.A }, "me", now).exp;
    const r = acceptCombination(prior, { [w.one.gid]: w.one.B }, () => false);
    expect(r.accepted).toBe(false);
    if (!r.accepted) { expect(r.kept[w.one.gid]).toBe(w.one.A); expect(r.kept).toEqual(activeCombination(prior)); }
  });
  it("Original needs no payload", () => {
    const w = world(), prior = changeCombination(w.exp, { [w.one.gid]: w.one.A }, "me", now).exp;
    const r = acceptCombination(prior, { [w.one.gid]: "original" }, () => false);
    expect(r.accepted).toBe(true);
  });
  it("an alternative the open composition does not have counts as missing even if the store has it", () => {
    const w = world(), r = acceptCombination(w.exp, { [w.one.gid]: "zzz" }, all);
    expect(r.accepted).toBe(false);
    if (!r.accepted) expect(r.missing).toEqual([{ groupId: w.one.gid, altId: "zzz" }]);
  });
  it("an incoming combination activating two conflicting groups is refused", () => {
    const w = world(), r = acceptCombination(w.exp, { [w.one.gid]: w.one.A, [w.three.gid]: w.three.A }, all);
    expect(r.accepted).toBe(false);
    if (!r.accepted) { expect(r.missing).toEqual([]); expect(r.conflicts.length).toBeGreaterThan(0); expect(r.kept).toEqual(activeCombination(w.exp)); }
  });
});

describe("serialize", () => {
  it("is canonical: key order does not matter", () => {
    const w = world(), shuffled = clone(w.exp) as Experiments;
    shuffled.groups = shuffled.groups.map(g => Object.fromEntries(Object.entries(g).reverse()) as typeof g);
    expect(serialize(shuffled)).toBe(serialize(w.exp));
  });
  it("round trips through parseExperiments", () => {
    const w = world(), exp = setActive(w.exp, w.one.gid, w.one.B), parsed = parseExperiments(JSON.parse(serialize(exp)), w.s);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value).toEqual(exp);
  });
  it("sorts keys at every depth", () => {
    expect(serialize({ groups: [], z: 1, a: { y: 1, b: 2 } } as unknown as Experiments)).toBe('{"a":{"b":2,"y":1},"groups":[],"z":1}');
  });
});

describe("integrateRemote", () => {
  it("without confirmation returns the open composition unchanged", () => {
    const w = world(), remote = changeCombination(w.exp, { [w.one.gid]: w.one.A }, "you", now).exp;
    expect(integrateRemote(w.exp, remote, false)).toBe(w.exp);
  });
  it("with confirmation adopts the remote combination", () => {
    const w = world(), remote = changeCombination(w.exp, { [w.one.gid]: w.one.A }, "you", now).exp, r = integrateRemote(w.exp, remote, true);
    expect(activeCombination(r)).toEqual(activeCombination(remote));
  });
  it("with confirmation keeps the open composition when the remote combination cannot be accepted", () => {
    const w = world(), remote = { groups: w.exp.groups.map(g => (g.id === w.one.gid ? { ...g, active: "zzz" } : g)) };
    expect(integrateRemote(w.exp, remote, true)).toBe(w.exp);
  });
  it("with confirmation and an equal combination returns the same experiments", () => {
    const w = world();
    expect(integrateRemote(w.exp, clone(w.exp), true)).toBe(w.exp);
  });
});
