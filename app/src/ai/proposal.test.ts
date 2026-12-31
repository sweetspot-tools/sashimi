import { describe, expect, it } from "vitest";
import { Song, emptySong, newTrack } from "../model";
import { Candidate, NoteSpec, Op, parseResponse, specTicks, validate } from "./proposal";
import { Target } from "./scope";

const q = (...pitches: number[]): NoteSpec => ({ d: 4, pitches });
const whole = (p: number): NoteSpec[] => [q(p), q(p), q(p), q(p)];
function song(): Song {
  const s = emptySong();
  while (s.bars.length < 8) s.bars.push({ ts: [4, 4], key: 0 });
  s.bars.length = 8;
  s.tracks = [newTrack("electric", "Chitarra", 8, "#000"), newTrack("bass", "Basso", 8, "#000"), newTrack("drums", "Batteria", 8, "#000"), newTrack("keys", "Piano", 8, "#000")];
  return s;
}
const refs = { T1: 0, T2: 1, T3: 2, T4: 3 };
const target = (over: Partial<Target> = {}): Target => ({ range: { from: 2, to: 5 }, tracks: [0, 1, 2, 3], ...over });
const cand = (...ops: Op[]): Candidate => ({ name: "c", ops });
const set = (track: string, from: number, bars: NoteSpec[][]): Op => ({ op: "setBars", track, from, to: from + bars.length - 1, bars });
const check = (c: Candidate, t = target(), o = {}) => validate(c, song(), t, refs, o);
const codes = (c: Candidate, t = target(), o = {}) => check(c, t, o).diagnostics.map(d => d.code);

describe("validate: bars must fill the measure exactly", () => {
  it("rejects beats that overflow the measure", () => {
    const r = check(cand(set("T1", 2, [[q(64), q(64), q(64), q(64), q(64)]])));
    expect(r.diagnostics.map(d => d.code)).toEqual(["overflow"]);
    expect(r.ok).toEqual([]);
  });
  it("rejects beats that underfill the measure", () => {
    expect(codes(cand(set("T1", 2, [[q(64), q(64), q(64)]])))).toEqual(["overflow"]);
  });
  it("accepts dotted and tuplet beats that fill the bar exactly", () => {
    const dotted: NoteSpec[] = [{ d: 4, dots: 1, pitches: [64] }, { d: 8, pitches: [64] }, { d: 2, pitches: [64] }];
    const triplet: NoteSpec[] = [{ d: 8, tup: [3, 2], pitches: [64] }, { d: 8, tup: [3, 2], pitches: [66] }, { d: 8, tup: [3, 2], pitches: [67] }, q(64), q(64), q(64)];
    const doubleDot: NoteSpec[] = [{ d: 2, dots: 2, pitches: [64] }, { d: 8, pitches: [64] }];
    const r = check(cand(set("T1", 2, [dotted, triplet, doubleDot])));
    expect(r.diagnostics).toEqual([]);
    expect(r.ok).toHaveLength(1);
  });
  it("a rest is a group with no pitches and counts for its duration", () => {
    expect(check(cand(set("T1", 2, [[q(64), q(), { d: 2, pitches: [] }]]))).diagnostics).toEqual([]);
  });
  it("counts the time signature of the bar it lands in", () => {
    const s = song(); s.bars[3].ts = [3, 4];
    const three = [q(64), q(64), q(64)];
    expect(validate(cand(set("T1", 3, [three])), s, target(), refs).diagnostics).toEqual([]);
    expect(validate(cand(set("T1", 3, [[...three, q(64)]])), s, target(), refs).diagnostics.map(d => d.code)).toEqual(["overflow"]);
  });
  it("a pickup bar takes any content that fits, but not empty or longer", () => {
    const s = song(); s.bars[2].pickup = true;
    expect(validate(cand(set("T1", 2, [[q(64), q(64)]])), s, target(), refs).diagnostics).toEqual([]);
    expect(validate(cand(set("T1", 2, [[]])), s, target(), refs).diagnostics.map(d => d.code)).toEqual(["overflow"]);
    expect(validate(cand(set("T1", 2, [[q(64), q(64), q(64), q(64), q(64)]])), s, target(), refs).diagnostics.map(d => d.code)).toEqual(["overflow"]);
  });
  it("a pickup bar that already has music is not made longer by one proposal", () => {
    const s = song(); s.bars[2].pickup = true;
    s.tracks[1].bars[2] = [[{ d: 4, notes: [{ s: 0, f: 0 }] }, { d: 4, notes: [{ s: 0, f: 0 }] }]]; // due quarti sul basso
    const ok = validate(cand(set("T1", 2, [[q(64), q(64)]])), s, target(), refs);
    expect(ok.diagnostics).toEqual([]);
    expect(validate(cand(set("T1", 2, [[q(64), q(64), q(64)]])), s, target(), refs).diagnostics.map(d => d.code)).toEqual(["overflow"]);
    expect(validate(cand(set("T1", 2, [[q(64)]])), s, target(), refs).diagnostics).toEqual([]);
  });
  it("durations are measured in the editor's own units", () => {
    expect(specTicks({ d: 4 })).toBe(20160);
    expect(specTicks({ d: 4, dots: 1 })).toBe(30240);
    expect(specTicks({ d: 8, tup: [3, 2] })).toBe(20160 / 3);
  });
});

describe("validate: scope", () => {
  it("rejects op outside target range or tracks", () => {
    expect(codes(cand(set("T2", 2, [whole(40)])), target({ tracks: [0] }))).toEqual(["scope"]);
    expect(codes(cand(set("T1", 0, [whole(64), whole(64)])))).toEqual(["scope"]);
    expect(codes(cand(set("T1", 5, [whole(64), whole(64)])))).toEqual(["scope"]);
    expect(codes(cand({ op: "clearBars", track: "T1", from: 1, to: 3 }))).toEqual(["scope"]);
  });
  it("accepts an op that exactly fills the target", () => {
    expect(check(cand(set("T1", 2, [whole(64), whole(64), whole(64), whole(64)]))).diagnostics).toEqual([]);
  });
  it("a bar the song does not have is out of scope even inside a wide target", () => {
    expect(codes(cand(set("T1", 7, [whole(64), whole(64)])), target({ range: { from: 0, to: 20 } }))).toEqual(["scope"]);
  });
  it("clearBars inside the target is accepted", () => {
    expect(check(cand({ op: "clearBars", track: "T1", from: 2, to: 3 })).ok).toHaveLength(1);
  });
  it("rejects unknown ref", () => {
    expect(codes(cand(set("T9", 2, [whole(64)])))).toEqual(["unknown-ref"]);
  });
  it("a ref to a track the song no longer has is unknown", () => {
    expect(validate(cand(set("T1", 2, [whole(64)])), song(), target(), { T1: 9 }).diagnostics.map(d => d.code)).toEqual(["unknown-ref"]);
  });
  it("two ops writing the same bar of the same track are refused", () => {
    expect(codes(cand(set("T1", 2, [whole(64)]), set("T1", 2, [whole(65)])))).toEqual(["schema"]);
    expect(codes(cand(set("T1", 2, [whole(64)]), { op: "clearBars", track: "T1", from: 2, to: 2 }))).toEqual(["schema"]);
    expect(codes(cand(set("T1", 2, [whole(64)]), set("T1", 3, [whole(65)])))).toEqual([]);
    expect(codes(cand(set("T1", 2, [whole(64)]), set("T2", 2, [whole(40)])))).toEqual([]);
  });
  it("moveSection only valid in wholeSong mode", () => {
    const op: Op = { op: "moveSection", from: 0, to: 2 };
    expect(codes(cand(op))).toEqual(["scope"]);
    expect(codes(cand(op), target(), { mode: "arrange" })).toEqual(["scope"]);
  });
});

describe("validate: section moves in whole-song review", () => {
  const withSections = () => { const s = song(); s.bars[0].section = "A"; s.bars[4].section = "B"; return s; };
  const run = (op: Op, mode?: "wholeSong" | "arrange") => validate(cand(op), withSections(), target(), refs, { mode });
  it("accepts a move of an existing section to a position that changes the order", () => {
    expect(run({ op: "moveSection", from: 0, to: 2 }, "wholeSong").ok).toHaveLength(1);
    expect(run({ op: "moveSection", from: 1, to: 0 }, "wholeSong").diagnostics).toEqual([]);
  });
  it("a section or position that does not exist is an unknown reference", () => {
    expect(run({ op: "moveSection", from: 2, to: 0 }, "wholeSong").diagnostics.map(d => d.code)).toEqual(["unknown-ref"]);
    expect(run({ op: "moveSection", from: 0, to: 3 }, "wholeSong").diagnostics.map(d => d.code)).toEqual(["unknown-ref"]);
  });
  it("a move that changes nothing is refused", () => {
    expect(run({ op: "moveSection", from: 0, to: 0 }, "wholeSong").diagnostics.map(d => d.code)).toEqual(["schema"]);
    expect(run({ op: "moveSection", from: 0, to: 1 }, "wholeSong").diagnostics.map(d => d.code)).toEqual(["schema"]);
  });
  it("is refused in every other mode", () => {
    expect(run({ op: "moveSection", from: 0, to: 2 }, "arrange").diagnostics.map(d => d.code)).toEqual(["scope"]);
  });
});

describe("validate: playable", () => {
  it("unplayable pitch is diagnosed not dropped", () => {
    const r = check(cand(set("T2", 2, [[q(20), q(40), q(40), q(40)]])));
    expect(r.diagnostics.map(d => d.code)).toEqual(["unplayable"]);
    expect(r.diagnostics[0].op).toBe(0);
    expect(r.ok).toEqual([]);
  });
  it("realizes drum and keys pitches without fretting", () => {
    expect(check(cand(set("T3", 2, [whole(38)]))).diagnostics).toEqual([]);
    expect(check(cand(set("T4", 2, [[q(60, 64, 67), q(60), q(), q(72)]]))).diagnostics).toEqual([]);
  });
  it("a chord with more notes than strings is unplayable", () => {
    expect(codes(cand(set("T2", 2, [[q(43, 38, 33, 28, 40), q(), q(), q()]])))).toEqual(["unplayable"]);
  });
  it("a chord that fits the strings is playable", () => {
    expect(check(cand(set("T1", 2, [[q(64, 59, 55), q(), q(), q()]]))).diagnostics).toEqual([]);
  });
  it("the same pitch twice in a chord is refused", () => {
    expect(codes(cand(set("T4", 2, [[q(60, 60), q(), q(), q()]])))).toEqual(["unplayable"]);
  });
  it("an intentional string and fret are checked", () => {
    const good: NoteSpec = { d: 1, pitches: [64], s: 1, f: 5 }, bad: NoteSpec = { d: 1, pitches: [64], s: 1, f: 6 };
    expect(check(cand(set("T1", 2, [[good]]))).diagnostics).toEqual([]);
    expect(codes(cand(set("T1", 2, [[bad]])))).toEqual(["unplayable"]);
  });
  it("a tie needs the same pitch just before it", () => {
    const tied: NoteSpec = { d: 4, pitches: [64], tech: { tie: true } };
    expect(codes(cand(set("T1", 2, [[tied, q(), q(), q()]])))).toEqual(["unplayable"]);
    expect(codes(cand(set("T1", 2, [[q(64), tied, q(), q()]])))).toEqual([]);
    expect(codes(cand(set("T1", 2, [[q(65), tied, q(), q()]])))).toEqual(["unplayable"]);
  });
  it("a tie across bars looks at the last beat of the bar before", () => {
    const s = song();
    s.tracks[0].bars[1] = [[{ d: 1, notes: [{ s: 0, f: 0 }] }]];
    const tied: NoteSpec = { d: 1, pitches: [64], tech: { tie: true } };
    expect(validate(cand(set("T1", 2, [[tied]])), s, target(), refs).diagnostics).toEqual([]);
    expect(validate(cand(set("T1", 3, [[tied]])), s, target(), refs).diagnostics.map(d => d.code)).toEqual(["unplayable"]);
  });
});

describe("validate: new tracks and dependencies", () => {
  const range = { from: 2, to: 5 };
  const withNew = (kind: "bass" | "electric" = "bass") => target({ tracks: [0], newTrack: { kind, name: "Basso", range } });
  const add: Op = { op: "addTrack", id: "bass1", kind: "bass", name: "Basso essenziale" };
  it("setBars on a new track requires its addTrack", () => {
    expect(codes(cand(set("bass1", 2, [whole(40)])), withNew())).toEqual(["dependency"]);
    const ok = check(cand(add, set("bass1", 2, [whole(40)])), withNew());
    expect(ok.diagnostics).toEqual([]);
    expect(ok.ok).toHaveLength(2);
  });
  it("addTrack without authorized newTrack is refused, and so are the notes that depended on it", () => {
    const r = check(cand(add, set("bass1", 2, [whole(40)])), target({ tracks: [0] }));
    expect(r.diagnostics.map(d => d.code)).toEqual(["scope", "dependency"]);
    expect(r.ok).toEqual([]);
  });
  it("addTrack of a different kind than authorized is refused", () => {
    expect(codes(cand(add), withNew("electric"))).toEqual(["scope"]);
  });
  it("only one new track is authorized", () => {
    expect(codes(cand(add, { ...add, id: "bass2" }), withNew())).toEqual(["scope"]);
  });
  it("notes on a new track stay inside the range authorized for it", () => {
    expect(codes(cand(add, set("bass1", 1, [whole(40), whole(40)])), withNew())).toEqual(["scope"]);
  });
  it("notes on a new track are checked against that instrument", () => {
    expect(codes(cand(add, set("bass1", 2, [[q(20), q(40), q(40), q(40)]])), withNew())).toEqual(["unplayable"]);
  });
  it("the same id twice is refused", () => {
    expect(codes(cand(add, add), withNew())).toEqual(["schema"]);
  });
});

describe("parseResponse", () => {
  const good = { candidates: [{ name: "Basso", explanation: "semplice", ops: [{ op: "clearBars", track: "T1", from: 2, to: 3 }, { op: "setBars", track: "T1", from: 2, to: 2, bars: [[{ d: 1, pitches: [64] }]] }] }] };
  it("reads a well formed response", () => {
    const r = parseResponse(good);
    expect(r.diagnostics).toEqual([]);
    expect(r.candidates).toHaveLength(1);
    expect(r.candidates[0].ops).toHaveLength(2);
    expect(r.candidates[0].explanation).toBe("semplice");
  });
  it("rejects unknown ref and unknown fields", () => {
    const r = parseResponse({ candidates: [{ ops: [{ op: "rm -rf" }] }] });
    expect(r.candidates).toEqual([]);
    expect(r.diagnostics.map(d => d.code)).toContain("schema");
  });
  it("an unknown operation or an extra key is a schema diagnostic", () => {
    const named = (op: unknown) => parseResponse({ candidates: [{ name: "x", ops: [op] }] });
    expect(named({ op: "deleteEverything" }).diagnostics[0].code).toBe("schema");
    expect(named({ op: "clearBars", track: "T1", from: 0, to: 0, force: true }).diagnostics[0].message).toMatch(/force/);
    expect(named({ op: "addTrack", id: "T1", kind: "bass", name: "x" }).diagnostics[0].code).toBe("schema");
    expect(parseResponse({ candidates: [], extra: 1 }).diagnostics[0].code).toBe("schema");
    expect(parseResponse({ candidates: [{ name: "x", ops: [], mood: "bold" }] }).diagnostics[0].code).toBe("schema");
  });
  it("not an object, not an array, or empty are all schema diagnostics and never throw", () => {
    for (const raw of [null, undefined, 3, "x", [], {}, { candidates: "x" }, { candidates: [] }]) {
      const r = parseResponse(raw);
      expect(r.candidates).toEqual([]);
      expect(r.diagnostics[0].code).toBe("schema");
    }
  });
  it("a bad candidate is dropped with its reason and the good ones stay", () => {
    const r = parseResponse({ candidates: [{ name: "x", ops: [{ op: "nope" }] }, good.candidates[0]] });
    expect(r.candidates).toHaveLength(1);
    expect(r.diagnostics).toHaveLength(1);
    expect(r.diagnostics[0].candidate).toBe(0);
  });
  it("more than five candidates reads the first five and says so", () => {
    const many = { candidates: Array.from({ length: 7 }, () => good.candidates[0]) };
    const r = parseResponse(many);
    expect(r.candidates).toHaveLength(5);
    expect(r.diagnostics).toHaveLength(1);
  });
  it("note groups are checked field by field", () => {
    const bad = (n: unknown) => parseResponse({ candidates: [{ name: "x", ops: [{ op: "setBars", track: "T1", from: 0, to: 0, bars: [[n]] }] }] }).diagnostics.length;
    expect(bad({ d: 4, pitches: [60] })).toBe(0);
    expect(bad({ d: 5, pitches: [60] })).toBe(1);
    expect(bad({ d: 4, pitches: [128] })).toBe(1);
    expect(bad({ d: 4, pitches: [60.5] })).toBe(1);
    expect(bad({ d: 4, pitches: ["60"] })).toBe(1);
    expect(bad({ d: 4, dots: 3, pitches: [60] })).toBe(1);
    expect(bad({ d: 4, tup: [3], pitches: [60] })).toBe(1);
    expect(bad({ d: 4, pitches: [60], color: "red" })).toBe(1);
    expect(bad({ d: 4, pitches: [60, 62], s: 1, f: 3 })).toBe(1);
    expect(bad({ d: 4, pitches: [60], tech: { fly: true } })).toBe(1);
    expect(bad({ d: 4, pitches: [60], tech: { hopo: "yes" } })).toBe(1);
    expect(bad({ d: 4, pitches: [60], tech: { hopo: true, slide: "legato" } })).toBe(0);
    expect(bad({ d: 4, pitches: [60], text: "a\u0000b" })).toBe(1);
    expect(bad({ d: 4, pitches: [60], chord: "Am7" })).toBe(0);
    expect(bad({ d: 4, pitches: [60], chord: "x".repeat(25) })).toBe(1);
    expect(bad({ d: 4, pitches: Array(11).fill(60).map((p, i) => p + i) })).toBe(1);
  });
  it("bars that do not match the range, or a range that is backwards or huge, are refused", () => {
    const op = (o: Record<string, unknown>) => parseResponse({ candidates: [{ name: "x", ops: [{ op: "setBars", track: "T1", from: 0, to: 1, bars: [[], []], ...o }] }] }).diagnostics.length;
    expect(op({})).toBe(0);
    expect(op({ bars: [[]] })).toBe(1);
    expect(op({ from: 3, to: 1 })).toBe(1);
    expect(op({ from: 0, to: 500, bars: [] })).toBe(1);
    expect(op({ from: -1 })).toBe(1);
  });
  it("the largest range is accepted and one bar more is not", () => {
    const op = (n: number) => parseResponse({ candidates: [{ name: "x", ops: [{ op: "setBars", track: "T1", from: 0, to: n - 1, bars: Array.from({ length: n }, () => []) }] }] }).diagnostics.length;
    expect(op(128)).toBe(0);
    expect(op(129)).toBe(1);
  });
  it("a track reference with strange characters is refused", () => {
    expect(parseResponse({ candidates: [{ name: "x", ops: [{ op: "clearBars", track: "T1; DROP", from: 0, to: 0 }] }] }).diagnostics).toHaveLength(1);
  });
  it("round trips through JSON: a response that has been through the wire reads the same", () => {
    expect(parseResponse(JSON.parse(JSON.stringify(good)))).toEqual(parseResponse(good));
  });
  it("what it returns is a copy: changing the raw response later does not change it", () => {
    const raw = structuredClone(good), r = parseResponse(raw);
    (raw.candidates[0].ops[1] as { bars: { pitches: number[] }[][] }).bars[0][0].pitches[0] = 1;
    expect((r.candidates[0].ops[1] as Extract<Op, { op: "setBars" }>).bars[0][0].pitches[0]).toBe(64);
  });
});

describe("a tie follows what the candidate itself wrote before it", () => {
  const whole1 = (p: number): NoteSpec[] => [{ d: 1, pitches: [p] }];
  const tied: NoteSpec = { d: 1, pitches: [64], tech: { tie: true } };
  const t1 = target({ range: { from: 1, to: 5 } });
  it("a tie into a bar that an earlier operation rewrote with another pitch is refused", () => {
    const s = song(); s.tracks[0].bars[1] = [[{ d: 1, notes: [{ s: 0, f: 0 }] }]];
    const r = validate(cand(set("T1", 1, [whole1(60)]), set("T1", 2, [[tied]])), s, t1, refs);
    expect(r.diagnostics.map(d => d.code)).toEqual(["unplayable"]);
    expect(r.ok).toHaveLength(1);
  });
  it("a tie into a bar that an earlier operation wrote with the same pitch is accepted, even if the song had nothing there", () => {
    const r = validate(cand(set("T1", 1, [whole1(64)]), set("T1", 2, [[tied]])), song(), t1, refs);
    expect(r.diagnostics).toEqual([]);
  });
  it("a tie into a bar that an earlier operation emptied is refused", () => {
    const s = song(); s.tracks[0].bars[1] = [[{ d: 1, notes: [{ s: 0, f: 0 }] }]];
    const r = validate(cand({ op: "clearBars", track: "T1", from: 1, to: 1 }, set("T1", 2, [[tied]])), s, t1, refs);
    expect(r.diagnostics.map(d => d.code)).toEqual(["unplayable"]);
  });
  it("a rejected rewrite does not count", () => {
    const s = song(); s.tracks[0].bars[1] = [[{ d: 1, notes: [{ s: 0, f: 0 }] }]];
    const overflow = set("T1", 1, [[{ d: 1, pitches: [60] }, { d: 1, pitches: [60] }]]);
    const r = validate(cand(overflow, set("T1", 2, [[tied]])), s, t1, refs);
    expect(r.diagnostics.map(d => d.code)).toEqual(["overflow"]);
    expect(r.ok).toHaveLength(1);
  });
});
