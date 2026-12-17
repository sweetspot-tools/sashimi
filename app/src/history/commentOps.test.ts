import { beforeEach, describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { ensureIds } from "../model";
import * as S from "../state";
import { st } from "../state";
import { addComment, anchorHere, editOwn, purgeAll, removeOwn, replyIn, setThreadState } from "./commentOps";
import { discussionAudit } from "./unversioned";
import { docHistory, resetHistory } from "./session";

const ada = { name: "Ada", email: "ada@example.org" }, bea = { name: "Bea" };
const open = () => {
  const s = songOf([[[[bt(4, "6/1"), bt(4), bt(4), bt(4)]], [[bt(4, "6/2"), bt(4), bt(4), bt(4)]]]]); ensureIds(s);
  st.song = s; st.undo = []; st.redo = []; st.anchor = null; st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 };
  S.resetExperiments(); S.refresh(true); S.markSaved();
};
beforeEach(() => { resetHistory(); open(); });

describe("anchorHere", () => {
  it("anchors to the note under the cursor, with the id it has now", () => {
    const n = S.note()!;
    expect(anchorHere()).toMatchObject({ kind: "note", target: n.id });
  });
  it("without a note it anchors to the beat, and without a beat to the bar", () => {
    st.cur = { ...st.cur, s: 0 }; // no note on this string
    expect(anchorHere()).toMatchObject({ kind: "beat", target: S.beat()!.id });
    st.cur = { ...st.cur, beat: 9 };
    expect(anchorHere()).toMatchObject({ kind: "bar", target: st.song.bars[0].id });
  });
  it("names the revision the song is at: the newest version, or none yet", () => {
    expect((anchorHere() as { revision: string }).revision).toBe("none");
    docHistory().begin(S.originalNow(), ada, 1);
    expect((anchorHere() as { revision: string }).revision).toBe(docHistory().log.list()[0].id);
  });
});

describe("comment operations on the open document", () => {
  it("a new comment makes a thread on the document, marks it to save, and is not an undoable music edit", () => {
    expect(st.dirty).toBe(false);
    const t = addComment("Check this fret", ada, 100);
    expect(st.song.comments?.threads).toHaveLength(1);
    expect(st.song.comments!.threads[0].id).toBe(t.id);
    expect(t.comments[0]).toMatchObject({ text: "Check this fret", author: ada, at: 100 });
    expect(st.dirty).toBe(true);
    expect(st.undo).toHaveLength(0);
  });
  it("undoing a music edit afterwards keeps the comment", () => {
    addComment("Stay", ada, 1);
    S.edit("nota", () => { st.song.tracks[0].bars[0][0][0].notes[0].f = 7; });
    S.undo();
    expect(st.song.comments?.threads).toHaveLength(1);
  });
  it("a reply goes in the thread; an unknown thread or empty text is refused and changes nothing", () => {
    const t = addComment("First", ada, 1);
    replyIn(t.id, "Second", bea, 2);
    expect(st.song.comments!.threads[0].comments.map(c => c.text)).toEqual(["First", "Second"]);
    expect(st.song.comments!.threads[0].comments[1].parent).toBe(t.comments[0].id);
    const before = JSON.stringify(st.song.comments);
    expect(() => replyIn("nope", "x", bea, 3)).toThrow();
    expect(() => replyIn(t.id, "   ", bea, 3)).toThrow();
    expect(JSON.stringify(st.song.comments)).toBe(before);
  });
  it("resolve and reopen change the state and write the audit; asking the same state writes nothing", () => {
    const t = addComment("Q", ada, 1);
    setThreadState(t.id, "resolved", bea, 5);
    setThreadState(t.id, "resolved", bea, 6);
    expect(st.song.comments!.threads[0].state).toBe("resolved");
    setThreadState(t.id, "reopened", ada, 7);
    expect(st.song.comments!.threads[0].state).toBe("reopened");
    expect(discussionAudit(st.song).map(e => e.op)).toEqual(["resolve", "reopen"]);
  });
  it("only the author edits a comment, and the old text stays in the audit", () => {
    const t = addComment("Old", ada, 1), id = t.comments[0].id;
    expect(() => editOwn(t.id, id, "Hijack", bea, 2)).toThrow();
    expect(st.song.comments!.threads[0].comments[0].text).toBe("Old");
    editOwn(t.id, id, "New", ada, 3);
    expect(st.song.comments!.threads[0].comments[0].text).toBe("New");
    expect(discussionAudit(st.song)).toMatchObject([{ op: "edit", before: "Old", at: 3 }]);
  });
  it("removing keeps the comment's place and its replies, and the author leaves a delete entry", () => {
    const t = addComment("Parent", ada, 1);
    replyIn(t.id, "Child", bea, 2);
    removeOwn(t.id, t.comments[0].id, ada, 3);
    const th = st.song.comments!.threads[0];
    expect(th.comments).toHaveLength(2);
    expect(th.comments[0]).toMatchObject({ text: "", removed: "author" });
    expect(th.comments[1].text).toBe("Child");
    expect(discussionAudit(st.song).map(e => e.op)).toEqual(["delete"]);
    expect(() => removeOwn(t.id, t.comments[0].id, ada, 4)).toThrow();
  });
  it("purgeAll removes the discussion and its audit and leaves the music; it marks the document to save", () => {
    const t = addComment("x", ada, 1); editOwn(t.id, t.comments[0].id, "y", ada, 2);
    S.markSaved();
    const music = JSON.stringify(st.song.tracks);
    purgeAll();
    expect(st.song.comments).toBeUndefined();
    expect(discussionAudit(st.song)).toEqual([]);
    expect(JSON.stringify(st.song.tracks)).toBe(music);
    expect(st.dirty).toBe(true);
  });
  it("with an alternative active the comment still goes to the Original", () => {
    S.ex.exp = { groups: [{ id: "g", name: "g", active: "alt", alts: [] } as never] };
    try {
      addComment("On the Original", ada, 1);
      expect(S.ex.original.comments?.threads).toHaveLength(1);
    } finally { S.ex.exp = { groups: [] }; }
  });
});
