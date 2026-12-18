import { describe, expect, it, vi } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song, ensureIds } from "../model";
import { restore, snapshot } from "../snapshot";
import { Thread, addThread, editComment, removeComment, setState, stripForExport } from "./comments";
import { buildPackage } from "./package";
import { Proposal, decide, groupsOf, openProposal, previewAccepted } from "./proposals";
import { RevisionLog } from "./revisions";
import { planRevert } from "./revert";
import { RecoveryStore, SessionRecovery, applyUnversioned, compareByFingerprint, discussionAudit, offersVersioning, purgeDiscussion } from "./unversioned";

const bar = (f: number): Beat[][] => [[bt(4, `6/${f}`), bt(4, "5/2"), bt(4), bt(4)]];
const make = (n = 6): Song => { const s = songOf([Array.from({ length: n }, (_, i) => bar(i % 10))]); ensureIds(s); return s; };
const clone = <T,>(x: T): T => structuredClone(x);
const ada = { name: "Ada", email: "ada@example.org" }, bea = { name: "Bea" };

function scenario() {
  const a = make(), b = clone(a);
  b.tracks[0].bars[2][0][0].notes[0].f = 9;
  const theirs = new RevisionLog(); theirs.commit(a, "auto", ada, 1); const r = theirs.commit(b, "auto", ada, 2)!;
  const pkg = buildPackage(a, [r], [], ada, "doc-1");
  const o = openProposal(pkg, a, "doc-1");
  if (!("proposal" in o)) throw new Error(o.refused);
  return { a, b, pkg, p: o.proposal };
}
const accepted = (p: Proposal, local: Song): void => { decide(p, groupsOf(p).map(g => g.key), "accepted"); const r = previewAccepted(p, local); if (!r.ok) throw new Error(r.detail); };

describe("compareByFingerprint", () => {
  it("the same content as the package base is the same base", () => {
    const { a, pkg } = scenario();
    expect(compareByFingerprint(clone(a), pkg)).toBe("same-base");
  });
  it("a composition that kept its identities but changed since is diverged", () => {
    const { a, pkg } = scenario(), mine = clone(a);
    mine.tracks[0].bars[4][0][0].notes[0].f = 3;
    expect(compareByFingerprint(mine, pkg)).toBe("diverged");
  });
  it("sharing only a bar, or only a track, is enough to be the same composition", () => {
    const { pkg } = scenario();
    const onlyBar = make(); onlyBar.bars[0].id = pkg.context.song.bars[0].id; // every other identity is new
    expect(compareByFingerprint(onlyBar, pkg)).toBe("diverged");
    const onlyTrack = make(); onlyTrack.tracks[0].id = pkg.context.song.tracks[0].id;
    expect(compareByFingerprint(onlyTrack, pkg)).toBe("diverged");
  });
  it("a composition that shares no identity with the package is unrelated", () => {
    const { pkg } = scenario();
    const other = make(); // new identities
    expect(compareByFingerprint(other, pkg)).toBe("unrelated");
  });
  it("comments do not change the base: a song that only gained a comment is still the same base", () => {
    const { a, pkg } = scenario(), mine = clone(a);
    mine.comments = { threads: [] };
    addThread(mine.comments, { kind: "composition", revision: "r" }, { id: "c1", author: ada, at: 1, text: "Nice" });
    expect(compareByFingerprint(mine, pkg)).toBe("same-base");
  });
});

describe("applyUnversioned", () => {
  it("writes protected recovery data before the song changes", () => {
    const { a, p } = scenario(); accepted(p, a);
    const order: string[] = [];
    const recovery: RecoveryStore = { protect: vi.fn((s: Song, why: string) => { order.push(`protect:${s.tracks[0].bars[2][0][0].notes[0].f}:${why}`); return "r1"; }) };
    const before = JSON.stringify(a);
    const r = applyUnversioned(p, a, recovery);
    expect(r.ok).toBe(true);
    // the recovery saw the song as it was, and the song given was not touched
    expect(order).toEqual([`protect:2:Applying proposed changes`]);
    expect(JSON.stringify(a)).toBe(before);
    if (r.ok) expect(r.song.tracks[0].bars[2][0][0].notes[0].f).toBe(9);
  });
  it("if the recovery cannot be written the song is not changed and nothing is applied", () => {
    const { a, p } = scenario(); accepted(p, a);
    const r = applyUnversioned(p, a, { protect: () => { throw new Error("disk full"); } });
    expect(r).toMatchObject({ ok: false, reason: "stale" });
    if (!r.ok) expect(r.detail).toContain("disk full");
    expect(p.applied.size).toBe(0);
  });
  it("nothing accepted writes no recovery data and changes nothing", () => {
    const { a, p } = scenario();
    const protect = vi.fn(() => "r1");
    const r = applyUnversioned(p, a, { protect });
    expect(r.ok).toBe(false);
    expect(protect).not.toHaveBeenCalled();
  });
  it("an application that cannot be done writes no recovery data", () => {
    const { a, p } = scenario(); accepted(p, a);
    const moved = clone(a); moved.tracks[0].bars[2][0][0].notes = []; // the note they edited is gone here
    expect(previewAccepted(p, moved).ok).toBe(false); // the preview was asked for, so only the application itself fails
    const protect = vi.fn(() => "r1");
    const r = applyUnversioned(p, moved, { protect });
    expect(r.ok).toBe(false);
    expect(protect).not.toHaveBeenCalled();
  });
});

describe("SessionRecovery", () => {
  it("keeps what it was given, in order, with the reason, and a copy that later edits do not reach", () => {
    const disk = vi.fn();
    const store = new SessionRecovery(disk, () => 50);
    const a = make(), id = store.protect(a, "why one");
    a.tracks[0].bars[0][0][0].notes[0].f = 8; // the caller changes its song afterwards
    store.protect(a, "why two");
    const kept = store.list();
    expect(kept.map(k => k.reason)).toEqual(["why one", "why two"]);
    expect(kept[0]).toMatchObject({ id, at: 50 });
    expect(kept[0].song.tracks[0].bars[0][0][0].notes[0].f).toBe(0);
    expect(disk).toHaveBeenCalledTimes(2);
  });
  it("the disk write fails quietly: the copy in memory stays and protect still answers", () => {
    const store = new SessionRecovery(() => { throw new Error("no disk"); });
    expect(() => store.protect(make(), "x")).not.toThrow();
    expect(store.list()).toHaveLength(1);
  });
  it("clear forgets the copies", () => {
    const store = new SessionRecovery(); store.protect(make(), "x"); store.clear();
    expect(store.list()).toEqual([]);
  });
});

describe("discussion audit", () => {
  const discussed = (): { song: Song; t: Thread } => {
    const song = make(); song.comments = { threads: [] };
    const t = addThread(song.comments, { kind: "composition", revision: "r" }, { id: "c1", author: ada, at: 1, text: "First" });
    t.comments.push({ id: "c2", author: bea, at: 2, text: "Reply", parent: "c1" });
    editComment(t, "c1", "First, edited", ada, 10);
    setState(t, "resolved", bea, 20);
    setState(t, "resolved", bea, 25); // asking the state it has records nothing
    setState(t, "reopened", ada, 30);
    removeComment(t, "c2", bea, 40, false);
    removeComment(t, "c1", ada, 50, true);
    return { song, t };
  };
  it("contains comment edits, resolutions, reopenings and tombstones in order", () => {
    const { song } = discussed();
    expect(discussionAudit(song).map(e => [e.at, e.op])).toEqual([[10, "edit"], [20, "resolve"], [30, "reopen"], [40, "delete"], [50, "tombstone"]]);
    expect(discussionAudit(song)[0]).toMatchObject({ before: "First", author: ada });
  });
  it("is ordered by time across threads, keeping the order inside each thread", () => {
    const { song } = discussed();
    const u = addThread(song.comments!, { kind: "composition", revision: "r" }, { id: "c9", author: bea, at: 5, text: "Other" });
    setState(u, "resolved", bea, 35);
    expect(discussionAudit(song).map(e => e.at)).toEqual([10, 20, 30, 35, 40, 50]);
  });
  it("a song without comments has an empty audit", () => {
    expect(discussionAudit(make())).toEqual([]);
  });
  it("the list is a copy: changing it or its entries does not change the song", () => {
    const { song } = discussed();
    discussionAudit(song).pop();
    discussionAudit(song)[0].author.name = "Mallory";
    discussionAudit(song)[0].before = "forged";
    expect(discussionAudit(song)).toHaveLength(5);
    expect(discussionAudit(song)[0]).toMatchObject({ author: ada, before: "First" });
  });
  it("survives a cleanup pass of the revisions, a snapshot round trip and an export strip of the music", () => {
    const { song } = discussed();
    const log = new RevisionLog(); log.commit(song, "auto", ada, 1); const moved = clone(song); moved.tracks[0].bars[0][0][0].notes[0].f = 5; log.commit(moved, "auto", ada, 2); log.commit(song, "auto", ada, 3);
    log.prune(0, () => false);
    expect(discussionAudit(song)).toHaveLength(5);
    expect(discussionAudit(restore(snapshot(song, null), make()))).toHaveLength(5);
    expect(discussionAudit(song)).toHaveLength(5);
    // the music export drops the discussion itself, never the song it was read from
    expect(stripForExport(song).comments).toBeUndefined();
    expect(song.comments?.threads[0].audit).toHaveLength(5);
  });
});

describe("purgeDiscussion", () => {
  const discussed = (): Song => {
    const song = make(); song.comments = { threads: [] };
    const t = addThread(song.comments, { kind: "composition", revision: "r" }, { id: "c1", author: ada, at: 1, text: "First" });
    editComment(t, "c1", "Edited", ada, 2);
    return song;
  };
  it("without the explicit confirmation it throws, and the song keeps everything", () => {
    const song = discussed();
    // @ts-expect-error the confirmation object is required
    expect(() => purgeDiscussion(song)).toThrow();
    // @ts-expect-error the flag must be literally true
    expect(() => purgeDiscussion(song, { understandsAuditLoss: false })).toThrow();
    // @ts-expect-error a truthy value that is not true is not the confirmation
    expect(() => purgeDiscussion(song, { understandsAuditLoss: "yes" })).toThrow();
    expect(song.comments?.threads).toHaveLength(1);
    expect(discussionAudit(song)).toHaveLength(1);
  });
  it("with it the threads and their audit are gone and the music is untouched", () => {
    const song = discussed(), music = JSON.stringify(stripForExport(song));
    const purged = purgeDiscussion(song, { understandsAuditLoss: true });
    expect(purged.comments).toBeUndefined();
    expect(discussionAudit(purged)).toEqual([]);
    expect(JSON.stringify(purged)).toBe(music);
    // the song given still has its discussion: the purge is a new song
    expect(song.comments?.threads).toHaveLength(1);
  });
  it("a song without a discussion comes back the same", () => {
    const a = make();
    expect(purgeDiscussion(a, { understandsAuditLoss: true })).toBe(a);
  });
});

describe("versioning", () => {
  it("is offered for an unversioned song, and asking never changes the song", () => {
    const a = make(), before = JSON.stringify(a);
    expect(offersVersioning(a)).toBe(true);
    expect(offersVersioning(a)).toBe(true);
    expect(JSON.stringify(a)).toBe(before);
  });
  it("is not offered again once the composition keeps its history", () => {
    expect(offersVersioning(make(), true)).toBe(false);
    expect(offersVersioning(make(), false)).toBe(true);
  });
  it("restoring a historical revision is unavailable: there is no earlier state to plan from", () => {
    const a = make();
    const plan = planRevert(a, clone(a), { kind: "composition" });
    expect(plan.ok).toBe(false);
  });
});
