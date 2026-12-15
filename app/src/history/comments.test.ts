import { beforeEach, describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song, ensureIds } from "../model";
import { parseScore, serializeScore } from "../score";
import { copy, ex, markSaved, paste, redo, refresh, resetExperiments, runExperiment, setFret, st, undo } from "../state";
import { createAlternative, createGroup } from "../experiments/lifecycle";
import { Anchor, Comment, Thread, ThreadStore, addThread, anchorStatus, editComment, reply, removeComment, setState, stripForExport } from "./comments";
import { diffSongs } from "./diff";
import { findNote } from "./ids";
import { Author, RevisionLog } from "./revisions";

const bar = (f: number): Beat[][] => [[bt(4, `6/${f}`), bt(4, "5/2"), bt(4), bt(4)]];
const make = (n = 6, tracks = 2): Song => { const s = songOf(Array.from({ length: tracks }, () => Array.from({ length: n }, (_, i) => bar(i)))); s.bars[0].section = "Verse"; s.bars[3].section = "Chorus"; ensureIds(s); return s; };
const clone = <T>(x: T): T => structuredClone(x);
const ann: Author = { name: "Ann" }, bob: Author = { name: "Bob" }, owner: Author = { name: "Olga" };
let n = 0;
const said = (author: Author, text: string, extra: Partial<Comment> = {}): Comment => ({ id: `c${++n}`, author, at: 1000 + n, text, ...extra });
const store = (): ThreadStore => ({ threads: [] });
const noteAnchor = (s: Song, bar = 2): Anchor => ({ kind: "note", target: s.tracks[0].bars[bar][0][0].notes[0].id!, revision: "r1" });

describe("threads and replies", () => {
  it("a new thread is open, holds its first comment and lives in the store", () => {
    const s = make(), st0 = store(), t = addThread(st0, noteAnchor(s), said(ann, "Too busy?"));
    expect(t.state).toBe("open"); expect(t.comments).toHaveLength(1); expect(t.audit).toEqual([]);
    expect(st0.threads).toEqual([t]); expect(t.anchor).toEqual(noteAnchor(s));
  });
  it("a reply is appended to the thread, a reply to a comment that is not there is refused", () => {
    const s = make(), t = addThread(store(), noteAnchor(s), said(ann, "?")), first = t.comments[0];
    reply(t, said(bob, "Fine to me", { parent: first.id }));
    expect(t.comments.map(c => c.text)).toEqual(["?", "Fine to me"]);
    expect(() => reply(t, said(bob, "x", { parent: "nope" }))).toThrow();
    expect(() => reply(t, { ...first })).toThrow(); expect(t.comments).toHaveLength(2);
  });
  it("two threads on one note stay two threads", () => {
    const s = make(), st0 = store(); addThread(st0, noteAnchor(s), said(ann, "a")); addThread(st0, noteAnchor(s), said(bob, "b"));
    expect(st0.threads).toHaveLength(2); expect(st0.threads[0].id).not.toBe(st0.threads[1].id);
  });
});

describe("resolving and reopening", () => {
  it("resolve then reopen alternates the state and appends audit entries in order", () => {
    const t = addThread(store(), { kind: "composition", revision: "r1" }, said(ann, "Ok?"));
    setState(t, "resolved", bob, 2000); expect(t.state).toBe("resolved");
    setState(t, "reopened", ann, 3000); expect(t.state).toBe("reopened");
    setState(t, "resolved", ann, 4000);
    expect(t.audit.map(a => `${a.op}:${a.author.name}:${a.at}`)).toEqual(["resolve:Bob:2000", "reopen:Ann:3000", "resolve:Ann:4000"]);
  });
  it("asking for the state a thread already has changes and records nothing", () => {
    const t = addThread(store(), { kind: "composition", revision: "r1" }, said(ann, "Ok?"));
    setState(t, "reopened", bob, 2000); expect(t.state).toBe("open"); expect(t.audit).toEqual([]);
    setState(t, "resolved", bob, 3000); setState(t, "resolved", bob, 4000); expect(t.audit).toHaveLength(1);
  });
});

describe("editing and removing comments", () => {
  const thread = () => { const t = addThread(store(), { kind: "composition", revision: "r1" }, said(ann, "first")); reply(t, said(bob, "second", { parent: t.comments[0].id })); reply(t, said(ann, "third", { parent: t.comments[1].id })); return t; };
  it("an author edit keeps the new text and the old one in the audit", () => {
    const t = thread(); editComment(t, t.comments[0].id, "first, better", ann, 5000);
    expect(t.comments[0].text).toBe("first, better");
    expect(t.audit).toEqual([{ at: 5000, author: ann, op: "edit", comment: t.comments[0].id, before: "first" }]);
  });
  it("saying the same text again records nothing", () => { const t = thread(); editComment(t, t.comments[0].id, "first", ann, 5); expect(t.audit).toEqual([]); });
  it("only the author edits a comment", () => { const t = thread(); expect(() => editComment(t, t.comments[0].id, "x", bob, 1)).toThrow(); expect(t.comments[0].text).toBe("first"); });
  it("removing a parent comment keeps its replies", () => {
    const t = thread(), parent = t.comments[1];
    removeComment(t, parent.id, bob, 6000, false);
    expect(t.comments).toHaveLength(3);
    expect(t.comments[1]).toMatchObject({ id: parent.id, text: "", removed: "author" });
    expect(t.comments[2]).toMatchObject({ text: "third", parent: parent.id });
  });
  it("an author removal leaves a delete entry, an owner removal a tombstone", () => {
    const t = thread();
    removeComment(t, t.comments[1].id, bob, 6000, false);
    removeComment(t, t.comments[2].id, owner, 7000, true);
    expect(t.audit.map(a => `${a.op}:${a.author.name}:${a.comment}`)).toEqual([`delete:Bob:${t.comments[1].id}`, `tombstone:Olga:${t.comments[2].id}`]);
    expect(t.comments[2].removed).toBe("owner");
  });
  it("someone who is neither the author nor the owner cannot remove, and a removed comment cannot be removed again", () => {
    const t = thread();
    expect(() => removeComment(t, t.comments[0].id, bob, 1, false)).toThrow();
    removeComment(t, t.comments[0].id, ann, 2, false);
    expect(() => removeComment(t, t.comments[0].id, ann, 3, false)).toThrow();
    expect(t.audit).toHaveLength(1);
  });
  it("a removed comment cannot be edited, and the removal keeps no text", () => {
    const t = thread(); removeComment(t, t.comments[0].id, ann, 2, false);
    expect(() => editComment(t, t.comments[0].id, "back", ann, 3)).toThrow();
    expect(JSON.stringify(t)).not.toContain("first");
  });
});

describe("anchorStatus", () => {
  const at = (s: Song, rev = "r1") => (r: string) => (r === rev ? s : undefined);
  const edited = (s: Song, bar = 2, f = 9) => { const t = clone(s); t.tracks[0].bars[bar][0][0].notes[0].f = f; return t; };
  it("a note that is still there is found, with nothing changed at the same revision", () => {
    const s = make(), t = addThread(store(), noteAnchor(s), said(ann, "x"));
    expect(anchorStatus(t, s, "r1", at(s))).toEqual({ found: true, removed: false, changedSince: [] });
  });
  it("deleting the anchored note keeps the thread and reports removed", () => {
    const s = make(), t = addThread(store(), noteAnchor(s), said(ann, "x")), now = clone(s);
    now.tracks[0].bars[2][0][0].notes = [];
    const r = anchorStatus(t, now, "r2", at(s));
    expect(r).toMatchObject({ found: false, removed: true });
    expect(t.anchor).toEqual(noteAnchor(s)); expect(t.comments).toHaveLength(1);
  });
  it("changed context is reported, not relocated: the replace change is listed and the anchor stays", () => {
    const s = make(), t = addThread(store(), noteAnchor(s), said(ann, "x")), now = edited(s), was = JSON.stringify(t.anchor);
    const r = anchorStatus(t, now, "r2", at(s));
    expect(r).toMatchObject({ found: true, removed: false });
    expect(r.changedSince.map(c => `${c.kind}:${c.scope}:${c.field}`)).toEqual(["replace:note:f"]);
    expect(JSON.stringify(t.anchor)).toBe(was);
  });
  it("a change elsewhere does not count, a change in the same bar counts for a bar anchor", () => {
    const s = make(), now = edited(s, 4), a: Anchor = { kind: "bar", target: s.bars[2].id!, revision: "r1" };
    const t = addThread(store(), a, said(ann, "x"));
    expect(anchorStatus(t, now, "r2", at(s)).changedSince).toEqual([]);
    expect(anchorStatus(t, edited(s, 2), "r2", at(s)).changedSince).toHaveLength(1);
  });
  it("beat, track, section and range anchors collect the changes inside them", () => {
    const s = make(), now = edited(edited(s, 2), 4, 7);
    const beat = addThread(store(), { kind: "beat", target: s.tracks[0].bars[2][0][0].id!, revision: "r1" }, said(ann, "x"));
    const track0 = addThread(store(), { kind: "track", target: s.tracks[0].id, revision: "r1" }, said(ann, "x"));
    const track1 = addThread(store(), { kind: "track", target: s.tracks[1].id, revision: "r1" }, said(ann, "x"));
    const chorus = addThread(store(), { kind: "section", target: s.bars[3].id!, revision: "r1" }, said(ann, "x"));
    const range = addThread(store(), { kind: "range", from: s.bars[1].id!, to: s.bars[2].id!, revision: "r1" }, said(ann, "x"));
    const whole = addThread(store(), { kind: "composition", revision: "r1" }, said(ann, "x"));
    const count = (t: Thread) => anchorStatus(t, now, "r2", at(s)).changedSince.length;
    expect([count(beat), count(track0), count(track1), count(chorus), count(range), count(whole)]).toEqual([1, 2, 0, 1, 1, 2]);
  });
  it("a range, a bar or a section whose anchor is gone is removed", () => {
    const s = make(), now = clone(s); now.bars.splice(2, 1); now.tracks.forEach(t => t.bars.splice(2, 1));
    const bar2 = addThread(store(), { kind: "bar", target: s.bars[2].id!, revision: "r1" }, said(ann, "x"));
    const range = addThread(store(), { kind: "range", from: s.bars[1].id!, to: s.bars[2].id!, revision: "r1" }, said(ann, "x"));
    expect(anchorStatus(bar2, now, "r2", at(s)).removed).toBe(true);
    expect(anchorStatus(range, now, "r2", at(s)).removed).toBe(true);
  });
  it("without the old revision the changes cannot be listed, and a vanished target is still removed", () => {
    const s = make(), t = addThread(store(), noteAnchor(s), said(ann, "x"));
    expect(anchorStatus(t, edited(s), "r2")).toEqual({ found: true, removed: false, changedSince: [] });
    const now = clone(s); now.tracks[0].bars[2][0][0].notes = [];
    expect(anchorStatus(t, now, "r2")).toMatchObject({ found: false, removed: true });
  });
  it("a target that did not exist at the anchor revision is not found and not removed", () => {
    const s = make(), now = clone(s), id = "later-note"; now.tracks[0].bars[2][0][0].notes.push({ id, s: 3, f: 1 });
    const t = addThread(store(), { kind: "note", target: id, revision: "r1" }, said(ann, "x"));
    expect(anchorStatus(t, s, "r2", at(s))).toMatchObject({ found: false, removed: false });
  });
  it("change and revision anchors are found without a lookup", () => {
    const s = make();
    for (const kind of ["change", "revision"] as const) expect(anchorStatus(addThread(store(), { kind, target: "x", revision: "r1" }, said(ann, "x")), s, "r2")).toMatchObject({ found: true, removed: false });
  });
});

describe("comments are not music", () => {
  it("stripForExport removes every thread and leaves the song alone", () => {
    const s = make(); s.comments = store(); addThread(s.comments, noteAnchor(s), said(ann, "secret remark"));
    const out = stripForExport(s);
    expect(out.comments).toBeUndefined(); expect(JSON.stringify(out)).not.toContain("secret remark");
    expect(s.comments!.threads).toHaveLength(1);
    expect(out.tracks).toBe(s.tracks);
  });
  it("stripForExport returns the same song when there is nothing to remove", () => { const s = make(); expect(stripForExport(s)).toBe(s); });
  it("a comment makes no musical difference and no revision", () => {
    const s = make(), b = clone(s); b.comments = store(); addThread(b.comments, noteAnchor(b), said(ann, "x"));
    expect(diffSongs(s, b)).toEqual([]);
    const log = new RevisionLog(); log.commit(s, "auto", ann, 1);
    expect(log.commit(b, "auto", ann, 2)).toBeNull();
  });
});

describe("comments in the .score file", () => {
  it("are written and read back", () => {
    const s = make(); s.comments = store(); const t = addThread(s.comments, noteAnchor(s), said(ann, "Why?")); reply(t, said(bob, "Because", { parent: t.comments[0].id })); setState(t, "resolved", bob, 9);
    const back = parseScore(serializeScore(s));
    expect(back.comments).toEqual(s.comments);
  });
  it("a file with a malformed comment store is refused", () => {
    const s = make(); const text = (c: unknown) => JSON.stringify({ ...s, comments: c });
    expect(() => parseScore(text("x"))).toThrow(/commenti/i);
    expect(() => parseScore(text({ threads: "x" }))).toThrow(/commenti/i);
    expect(() => parseScore(text({ threads: [{ id: "t", comments: [] }] }))).toThrow(/commenti/i);
    expect(() => parseScore(text({ threads: [{ id: "t", anchor: { kind: "wat", revision: "r" }, state: "open", audit: [], comments: [] }] }))).toThrow(/commenti/i);
    expect(() => parseScore(text({ threads: [{ id: "t", anchor: { kind: "composition", revision: "r" }, state: "open", audit: [], comments: [{ id: "c" }] }] }))).toThrow(/commenti/i);
  });
});

describe("in the editor", () => {
  const four = () => { const s = songOf([[...[0, 1, 2, 3].map(i => bar(i))]]); ensureIds(s); return s; };
  const reset = (song: Song) => {
    st.song = song; st.undo = []; st.redo = []; st.anchor = null; st.structural = null; st.clipboard = null; st.hint = "";
    st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 };
    refresh(true); markSaved();
  };
  const talk = (anchor: Anchor, text = "x") => { st.song.comments ??= store(); const t = addThread(st.song.comments, anchor, said(ann, text)); refresh(true); return t; };
  let id: string;
  beforeEach(() => { reset(four()); id = st.song.tracks[0].bars[1][0][0].notes[0].id!; });

  it("a thread anchored to a note survives undo, redo and a paste of the same note, and the copy carries no thread", () => {
    const t = talk({ kind: "note", target: id, revision: "r1" });
    st.cur.bar = 1; st.cur.beat = 0; setFret(7);
    undo(); redo(); undo();
    expect(st.song.comments!.threads).toEqual([t]);
    expect(findNote(st.song, id)).toBeDefined();
    copy(); st.cur.bar = 2; st.cur.beat = 0; paste();
    const pasted = st.song.tracks[0].bars[2][0][0].notes[0];
    expect(pasted.id).not.toBe(id);
    expect(st.song.comments!.threads.filter(x => x.anchor.kind === "note" && x.anchor.target === pasted.id)).toEqual([]);
    expect(st.song.comments!.threads).toHaveLength(1);
  });
  it("a comment written after an edit is still there after the edit is undone and redone", () => {
    st.cur.bar = 1; st.cur.beat = 0; setFret(7);
    const t = talk({ kind: "note", target: id, revision: "r1" });
    undo(); expect(st.song.comments!.threads).toEqual([t]);
    redo(); expect(st.song.comments!.threads).toEqual([t]);
    expect(st.undo.every(u => u.label !== "Commento")).toBe(true);
  });
  it("a comment marks the document as changed, also after undoing back to the saved music", () => {
    expect(st.dirty).toBe(false);
    st.cur.bar = 1; st.cur.beat = 0; setFret(7);
    talk({ kind: "composition", revision: "r1" });
    undo();
    expect(st.dirty).toBe(true);
  });
});

describe("comments with an active alternative", () => {
  const start = () => {
    const s = make(10, 2); st.song = s; st.undo = []; st.redo = []; st.anchor = null; st.structural = null; st.hint = ""; st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 };
    resetExperiments(); refresh(true); markSaved();
    runExperiment("Crea", (o, e) => { const g = createGroup(e, o, { kind: "measures", fromBar: o.bars[2].id!, toBar: o.bars[4].id!, tracks: "all" }); return { original: o, exp: createAlternative(g, o, g.groups[0].id).exp }; });
    st.undo = []; st.redo = [];
  };
  const talk = () => { st.song.comments ??= store(); const t = addThread(st.song.comments, { kind: "composition", revision: "r1" }, said(ann, "kept?")); refresh(true); return t; };
  it("a comment written while an alternative is active belongs to the Original and survives edits inside and outside the scope", () => {
    start();
    expect(ex.exp.groups[0].active).not.toBe("original");
    const t = talk();
    expect(ex.original.comments!.threads).toEqual([t]);
    Object.assign(st.cur, { bar: 3, beat: 0 }); setFret(7);
    expect(st.song.comments!.threads).toEqual([t]); expect(ex.original.comments!.threads).toEqual([t]);
    Object.assign(st.cur, { bar: 8, beat: 0 }); setFret(5);
    expect(st.song.comments!.threads).toEqual([t]); expect(ex.original.comments!.threads).toEqual([t]);
    undo(); undo();
    expect(st.song.comments!.threads).toEqual([t]); expect(ex.original.comments!.threads).toEqual([t]);
  });
});
