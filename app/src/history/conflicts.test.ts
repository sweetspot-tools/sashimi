import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song, ensureIds } from "../model";
import { diffSongs } from "./diff";
import { Conflict, findConflicts, resolve, settle } from "./conflicts";

const bar = (f: number): Beat[][] => [[bt(4, `6/${f}`), bt(4, "5/2"), bt(4), bt(4)]];
const make = (n = 10, tracks = 2): Song => { const s = songOf(Array.from({ length: tracks }, () => Array.from({ length: n }, (_, i) => bar(i)))); s.bars[0].section = "A"; s.bars[5].section = "B"; ensureIds(s); return s; };
const clone = <T,>(x: T): T => structuredClone(x);
const cells = (s: Song, t = 0) => s.tracks[t].bars;
const ada = { name: "Ada" }, bea = { name: "Bea" };
/** i conflitti tra due versioni che partono dalla stessa base */
const between = (base: Song, mine: Song, theirs: Song): Conflict[] => findConflicts(diffSongs(base, mine), diffSongs(base, theirs), { local: ada, incoming: bea });
const only = (cs: Conflict[]) => { expect(cs).toHaveLength(1); return cs[0]; };

describe("findConflicts", () => {
  it("two edits to the same note field are a property conflict", () => {
    const a = make(), x = clone(a), y = clone(a);
    cells(x)[2][0][0].notes[0].f = 9; cells(y)[2][0][0].notes[0].f = 4;
    const c = only(between(a, x, y));
    expect(c).toMatchObject({ kind: "property", target: cells(a)[2][0][0].notes[0].id });
    expect(c.sides.map(s => s.author.name)).toEqual(["Ada", "Bea"]);
    expect(c.sides.map(s => s.change.after)).toEqual([9, 4]);
  });
  it("two edits that reach the same result are not a conflict", () => {
    const a = make(), x = clone(a), y = clone(a);
    cells(x)[2][0][0].notes[0].f = 9; cells(y)[2][0][0].notes[0].f = 9;
    expect(between(a, x, y)).toEqual([]);
  });
  it("edits to different notes are not conflicts", () => {
    const a = make(), x = clone(a), y = clone(a);
    cells(x)[2][0][0].notes[0].f = 9; cells(y)[2][0][1].notes[0].f = 4; cells(y, 1)[2][0][0].notes[0].f = 1;
    expect(between(a, x, y)).toEqual([]);
  });
  it("delete of a note and edit of the same note is delete-vs-edit, whoever deletes", () => {
    const a = make(), x = clone(a), y = clone(a), n = cells(a)[3][0][0].notes[0];
    cells(x)[3][0][0].notes = []; cells(y)[3][0][0].notes[0].f = 9;
    const c = only(between(a, x, y));
    expect(c).toMatchObject({ kind: "delete-vs-edit", target: n.id });
    expect(c.sides.map(s => `${s.author.name}:${s.change.kind}`)).toEqual(["Ada:remove", "Bea:replace"]);
    const back = only(between(a, y, x));
    expect(back.sides.map(s => `${s.author.name}:${s.change.kind}`)).toEqual(["Ada:replace", "Bea:remove"]);
  });
  it("both sides deleting the same note is not a conflict", () => {
    const a = make(), x = clone(a), y = clone(a);
    cells(x)[3][0][0].notes = []; cells(y)[3][0][0].notes = [];
    expect(between(a, x, y)).toEqual([]);
  });
  it("a deleted measure against an edit of any note inside it is one conflict that holds every edit", () => {
    const a = make(), x = clone(a), y = clone(a);
    x.bars.splice(4, 1); x.tracks.forEach(t => t.bars.splice(4, 1));
    cells(y)[4][0][0].notes[0].f = 9; cells(y, 1)[4][0][1].notes[0].f = 8;
    const c = only(between(a, x, y));
    expect(c).toMatchObject({ kind: "delete-vs-edit", target: a.bars[4].id });
    expect(c.sides[1].changes).toHaveLength(2);
    expect(c.sides[0].changes).toHaveLength(1);
  });
  it("something new put inside what the other side deleted is a conflict too: a beat in a measure, a note in a beat, a beat in a track", () => {
    const a = make(), v = (s: Song, t: number, b: number) => cells(s, t)[b][0];
    // a beat added to a measure that is deleted
    let x = clone(a), y = clone(a);
    x.bars.splice(4, 1); x.tracks.forEach(t => t.bars.splice(4, 1));
    // (the new beat alone does not fit the bar: the conflict is found before anyone applies anything)
    v(y, 0, 4).push({ id: "nb", d: 4, notes: [] });
    expect(between(a, x, y).map(c => c.kind)).toEqual(["delete-vs-edit"]);
    // a note added to a beat that is deleted
    x = clone(a); y = clone(a);
    v(x, 0, 3).splice(0, 1); v(x, 0, 3)[0].d = 2;
    v(y, 0, 3)[0].notes.push({ id: "extra", s: 3, f: 2 });
    const c = between(a, x, y).find(k => k.kind === "delete-vs-edit")!;
    expect(c.target).toBe(a.tracks[0].bars[3][0][0].id);
    // a beat added to a track that is deleted
    x = clone(a); y = clone(a);
    x.tracks.splice(1, 1);
    v(y, 1, 6).push({ id: "tb", d: 4, notes: [] });
    expect(between(a, x, y).map(k => k.target)).toEqual([a.tracks[1].id]);
  });
  it("a deleted track against an edit inside it", () => {
    const a = make(), x = clone(a), y = clone(a);
    x.tracks.splice(1, 1); cells(y, 1)[6][0][0].notes[0].f = 9;
    expect(only(between(a, x, y))).toMatchObject({ kind: "delete-vs-edit", target: a.tracks[1].id });
  });
  it("two moves of one section are section-move, and moves to the same place are not", () => {
    const a = make(10, 1), move = (to: number) => { const t = clone(a), b = t.bars.splice(1, 2), c = t.tracks[0].bars.splice(1, 2); t.bars.splice(to, 0, ...b); t.tracks[0].bars.splice(to, 0, ...c); return t; };
    const c = only(between(a, move(5), move(7)));
    expect(c).toMatchObject({ kind: "section-move", target: a.bars[1].id });
    expect(between(a, move(5), move(5))).toEqual([]);
  });
  it("two moves of one track to different places are a structure conflict", () => {
    const a = make(10, 4), order = (o: number[]) => ({ ...clone(a), tracks: o.map(i => clone(a.tracks[i])) });
    expect(only(between(a, order([1, 2, 0, 3]), order([1, 2, 3, 0])))).toMatchObject({ kind: "structure", target: a.tracks[0].id });
  });
  it("two different section names for one section are a structure conflict", () => {
    const a = make(), x = clone(a), y = clone(a);
    x.bars[5].section = "Ponte"; y.bars[5].section = "Strofa";
    expect(only(between(a, x, y))).toMatchObject({ kind: "structure", target: a.bars[5].id });
  });
  it("tempo change on the same bar by both sides is tempo", () => {
    const a = make(), x = clone(a), y = clone(a);
    x.bars[3].tempo = 90; y.bars[3].tempo = 140;
    expect(only(between(a, x, y))).toMatchObject({ kind: "tempo", target: a.bars[3].id });
  });
  it("a tempo set by one side and removed by the other is tempo", () => {
    const a = make(); a.bars[3].tempo = 100;
    const x = clone(a), y = clone(a); x.bars[3].tempo = 90; delete y.bars[3].tempo;
    expect(only(between(a, x, y))).toMatchObject({ kind: "tempo" });
  });
  it("meter, repeat and ending conflicts have their own kinds", () => {
    const a = make(), x = clone(a), y = clone(a);
    x.bars[2].ts = [3, 4]; y.bars[2].ts = [6, 8];
    x.bars[6].repeatEnd = 2; y.bars[6].repeatEnd = 3;
    x.bars[7].ending = [1]; y.bars[7].ending = [2];
    // the new meter would break the rhythm of the bar, which is the diff's business, not the conflict's
    expect(between(a, x, y).map(c => c.kind).sort()).toEqual(["ending", "meter", "repeat"]);
  });
  it("a bar property that is not tempo, meter, repeat or ending is a property conflict", () => {
    const a = make(), x = clone(a), y = clone(a);
    x.bars[2].key = 2; y.bars[2].key = -3;
    expect(only(between(a, x, y))).toMatchObject({ kind: "property", target: a.bars[2].id });
  });
  it("conflicts come in a stable order and have stable ids", () => {
    const a = make(), x = clone(a), y = clone(a);
    cells(x)[8][0][0].notes[0].f = 9; cells(y)[8][0][0].notes[0].f = 4; x.bars[3].tempo = 90; y.bars[3].tempo = 140;
    const one = between(a, x, y), two = between(a, x, y);
    expect(one.map(c => c.id)).toEqual(two.map(c => c.id));
    expect(new Set(one.map(c => c.id)).size).toBe(2);
    expect(one.map(c => c.id)).toEqual([...one.map(c => c.id)].sort());
  });
});

describe("resolve and settle", () => {
  const scenario = () => {
    const a = make(), x = clone(a), y = clone(a);
    cells(x)[2][0][0].notes[0].f = 9; cells(y)[2][0][0].notes[0].f = 4;
    return { a, c: only(between(a, x, y)) };
  };
  it("picking a side gives the changes of that side", () => {
    const { c } = scenario();
    expect(resolve(c, { pick: 0 }).map(x => x.after)).toEqual([9]);
    expect(resolve(c, { pick: 1 }).map(x => x.after)).toEqual([4]);
    expect(() => resolve(c, { pick: 2 })).toThrow(/side/i);
  });
  it("defer leaves the conflict open and applies nothing for it", () => {
    const { a, c } = scenario();
    expect(resolve(c, { defer: true })).toEqual([]);
    const s = settle([c], new Map([[c.id, { defer: true }]]), a);
    expect(s.changes).toEqual([]);
    expect(s.open).toEqual([c]);
    // a conflict nobody decided is open too
    expect(settle([c], new Map(), a).open).toEqual([c]);
  });
  it("a decided conflict is closed and contributes its changes", () => {
    const { a, c } = scenario();
    const s = settle([c], new Map([[c.id, { pick: 1 }]]), a);
    expect(s.open).toEqual([]);
    expect(s.changes.map(x => x.after)).toEqual([4]);
  });
  it("manual result is validated through applyChanges", () => {
    const { a, c } = scenario();
    const note = cells(a)[2][0][0].notes[0], good = { ...c.sides[0].change, after: 7 };
    expect(resolve(c, { manual: [good] }, a)).toEqual([good]);
    // a change that does not fit the base is refused with the reason, and nothing is returned
    const stale = { ...c.sides[0].change, before: 99, after: 7 };
    expect(() => resolve(c, { manual: [stale] }, a)).toThrow(/stale|not as it was/i);
    expect(() => resolve(c, { manual: [good] })).toThrow(/base/i);
    expect(note.f).not.toBe(7);
  });
  it("a manual result that breaks the rhythm is refused", () => {
    const a = make(), x = clone(a), y = clone(a);
    cells(x)[2][0][0].d = 2; cells(y)[2][0][0].d = 8;
    const c = only(between(a, x, y));
    expect(c.kind).toBe("property");
    // 4 quarters become a half and three quarters: the bar is too long
    expect(() => resolve(c, { manual: [c.sides[0].change] }, a)).toThrow(/fill|rhythm/i);
  });
  it("a resolution for a conflict that does not exist is ignored", () => {
    const { a, c } = scenario();
    expect(settle([c], new Map([["nope", { pick: 0 }]]), a).open).toEqual([c]);
  });
});
