import { describe, expect, it } from "vitest";
import { bt, songOf } from "./fixtures";
import { Song, ensureIds } from "./model";
import { addThread, setState } from "./history/comments";
import { commentsAt, nearby } from "./nearby";

const me = { name: "Ada" };
const full = () => bt(1, "6/0"); // a whole note fills a 4/4 bar
const make = (): Song => { const s = songOf([[[[full()]], [[full()]], [[full()]]]]); s.bars[0].tempo = undefined; delete s.bars[0].tempo; ensureIds(s); return s; };
const cur = (bar: number, track = 0) => ({ track, bar });
const comment = (s: Song, kind: "bar" | "beat" | "note", target: string) => {
  s.comments ??= { threads: [] };
  return addThread(s.comments, { kind, target, revision: "r1" }, { id: "c" + Math.random(), author: me, at: 1, text: "x" });
};

describe("nearby", () => {
  it("nothing special in a plain bar", () => {
    expect(nearby(make(), cur(1))).toEqual({ hasTempo: false, hasComment: false, hasError: false });
  });
  it("a tempo mark on the bar", () => {
    const s = make(); s.bars[1].tempo = 90;
    expect(nearby(s, cur(1)).hasTempo).toBe(true);
    expect(nearby(s, cur(0)).hasTempo).toBe(false);
  });
  it("an incomplete or overfull voice on the cursor track is an error, an empty bar is not", () => {
    const s = make();
    s.tracks[0].bars[1] = [[bt(4, "6/0")]];
    s.tracks[0].bars[2] = [[full(), bt(4, "6/0")]];
    expect(nearby(s, cur(1)).hasError).toBe(true);
    expect(nearby(s, cur(2)).hasError).toBe(true);
    s.tracks[0].bars[0] = [[]];
    expect(nearby(s, cur(0)).hasError).toBe(false);
  });
  it("only the track of the cursor counts for the rhythm", () => {
    const s = songOf([[[[full()]]], [[[bt(4, "6/0")]]]]); ensureIds(s);
    expect(nearby(s, cur(0, 0)).hasError).toBe(false);
    expect(nearby(s, cur(0, 1)).hasError).toBe(true);
  });
  it("an open comment on the bar, one of its beats or one of its notes is a comment, a resolved one is not", () => {
    const s = make();
    const bar = s.bars[1].id!, beat = s.tracks[0].bars[1][0][0].id!, note = s.tracks[0].bars[2][0][0].notes[0].id!;
    const t1 = comment(s, "bar", bar), t2 = comment(s, "beat", beat), t3 = comment(s, "note", note);
    expect(nearby(s, cur(1)).hasComment).toBe(true);
    expect(nearby(s, cur(2)).hasComment).toBe(true);
    expect(nearby(s, cur(0)).hasComment).toBe(false);
    setState(t1, "resolved", me, 2); setState(t2, "resolved", me, 2);
    expect(nearby(s, cur(1)).hasComment).toBe(false);
    setState(t3, "resolved", me, 2);
    expect(nearby(s, cur(2)).hasComment).toBe(false);
    setState(t3, "reopened", me, 3);
    expect(nearby(s, cur(2)).hasComment).toBe(true);
  });
  it("a comment on a range covers the bars between its ends", () => {
    const s = make();
    s.comments = { threads: [] };
    addThread(s.comments, { kind: "range", from: s.bars[0].id!, to: s.bars[1].id!, revision: "r1" }, { id: "c1", author: me, at: 1, text: "x" });
    expect([0, 1, 2].map(i => nearby(s, cur(i)).hasComment)).toEqual([true, true, false]);
  });
  it("a comment on a section counts on the bar it starts from", () => {
    const s = make(); s.comments = { threads: [] };
    addThread(s.comments, { kind: "section", target: s.bars[2].id!, revision: "r1" }, { id: "c1", author: me, at: 1, text: "x" });
    expect([0, 1, 2].map(i => nearby(s, cur(i)).hasComment)).toEqual([false, false, true]);
  });
  it("a range written backwards covers the same bars, and one with a lost end covers none", () => {
    const s = make(); s.comments = { threads: [] };
    addThread(s.comments, { kind: "range", from: s.bars[1].id!, to: s.bars[0].id!, revision: "r1" }, { id: "c1", author: me, at: 1, text: "x" });
    expect([0, 1, 2].map(i => nearby(s, cur(i)).hasComment)).toEqual([true, true, false]);
    const lost = make(); lost.comments = { threads: [] };
    addThread(lost.comments, { kind: "range", from: "gone", to: lost.bars[2].id!, revision: "r1" }, { id: "c2", author: me, at: 1, text: "x" });
    expect([0, 1, 2].map(i => nearby(lost, cur(i)).hasComment)).toEqual([false, false, false]);
  });
  it("a comment on the track counts when the cursor is on that track", () => {
    const s = songOf([[[[full()]]], [[[full()]]]]); ensureIds(s);
    s.comments = { threads: [] };
    addThread(s.comments, { kind: "track", target: s.tracks[1].id, revision: "r1" }, { id: "c1", author: me, at: 1, text: "x" });
    expect(nearby(s, cur(0, 1)).hasComment).toBe(true);
    expect(nearby(s, cur(0, 0)).hasComment).toBe(false);
  });
  it("a problem found when the file was opened counts at the places it names", () => {
    const s = make();
    expect(nearby(s, cur(1), [{ at: [[0, 1]] }]).hasError).toBe(true);
    expect(nearby(s, cur(2), [{ at: [[0, 1]] }]).hasError).toBe(false);
    expect(nearby(s, cur(1, 0), [{ at: [[1, 1]] }]).hasError).toBe(false);
  });
  it("a cursor outside the song says nothing", () => {
    expect(nearby(make(), cur(99))).toEqual({ hasTempo: false, hasComment: false, hasError: false });
    expect(nearby(make(), cur(0, 9))).toEqual({ hasTempo: false, hasComment: false, hasError: false });
  });
});

describe("commentsAt", () => {
  it("counts the open threads that touch the bar, not the resolved ones", () => {
    const s = make();
    comment(s, "bar", s.bars[1].id!); comment(s, "bar", s.bars[1].id!);
    const done = comment(s, "bar", s.bars[1].id!); setState(done, "resolved", me, 2);
    comment(s, "bar", s.bars[0].id!);
    expect([0, 1, 2].map(i => commentsAt(s, cur(i)))).toEqual([1, 2, 0]);
  });
  it("a bar or track that is not there has none", () => {
    const s = make(); comment(s, "bar", s.bars[0].id!);
    expect(commentsAt(s, cur(9))).toBe(0);
    expect(commentsAt(s, cur(0, 9))).toBe(0);
  });
});
