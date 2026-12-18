import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song, ensureIds } from "../model";
import { RevisionLog } from "./revisions";
import { buildPackage } from "./package";
import { decide, groupsOf, isDone, previewAccepted } from "./proposals";
import { Session } from "./session";

const bar = (f: number): Beat[][] => [[bt(4, `6/${f}`), bt(4, "5/2"), bt(4), bt(4)]];
const make = (n = 12): Song => { const s = songOf([Array.from({ length: n }, (_, i) => bar(i % 10))]); ensureIds(s); s.title = "Etude"; s.artist = "Ada"; return s; };
const clone = <T,>(x: T): T => structuredClone(x);
const edit = (s: Song, bar_: number, f: number): Song => { const c = clone(s); c.tracks[0].bars[bar_][0][0].notes[0].f = f; return c; };
const ada = { name: "Ada", email: "ada@example.org" }, bea = { name: "Bea" };

describe("Session editing", () => {
  it("begin records the state the document was opened in as the first version", () => {
    const s = new Session(), a = make();
    s.begin(a, bea, 1000);
    expect(s.log.list()).toHaveLength(1);
    expect(s.log.list()[0]).toMatchObject({ kind: "auto", summary: "First version" });
  });
  it("closing a changed document cleanly makes one automatic revision with the session duration, once", () => {
    const s = new Session(), a = make(), b = edit(a, 2, 9);
    s.begin(a, bea, 1000);
    const r = s.close(b, bea, 1000 + 7 * 60_000);
    expect(r).toMatchObject({ kind: "auto", sessionMs: 7 * 60_000, author: bea });
    expect(s.log.list()).toHaveLength(2);
    // closing again, or saving the same state again, makes nothing
    expect(s.close(b, bea, 2000 + 7 * 60_000)).toBeNull();
    expect(s.log.list()).toHaveLength(2);
  });
  it("closing ends the editing session: a later close without a new begin makes nothing", () => {
    const s = new Session(), a = make();
    s.begin(a, bea, 0); s.close(edit(a, 2, 9), bea, 10);
    expect(s.close(edit(a, 3, 4), bea, 20)).toBeNull();
    expect(s.log.list()).toHaveLength(2);
  });
  it("beginning again on a log that already has versions records nothing by itself", () => {
    const s = new Session(), a = make(), b = edit(a, 2, 9);
    s.begin(a, bea, 0); s.close(b, bea, 10);
    s.begin(edit(b, 4, 1), bea, 20);
    expect(s.log.list()).toHaveLength(2);
  });
  it("a document closed unchanged makes no revision", () => {
    const s = new Session(), a = make();
    s.begin(a, bea, 1000);
    expect(s.close(clone(a), bea, 5000)).toBeNull();
    expect(s.log.list()).toHaveLength(1);
  });
  it("a state changed and put back makes no revision", () => {
    const s = new Session(), a = make();
    s.begin(a, bea, 1000);
    expect(s.close(edit(edit(a, 1, 9), 1, 1), bea, 5000)).toBeNull();
  });
  it("a second editing session after begin counts its own time", () => {
    const s = new Session(), a = make(), b = edit(a, 2, 9), c = edit(b, 3, 4);
    s.begin(a, bea, 0); s.close(b, bea, 60_000);
    s.begin(b, bea, 100_000);
    expect(s.close(c, bea, 100_000 + 120_000)).toMatchObject({ sessionMs: 120_000 });
    expect(s.log.list()).toHaveLength(3);
  });
  it("name makes a named milestone on the current state, with its description, optionally important", () => {
    const s = new Session(), a = make();
    s.begin(a, bea, 0);
    const r = s.name(a, "Demo", bea, 5, { description: "for the band", important: true });
    expect(r).toMatchObject({ kind: "named", title: "Demo", description: "for the band", important: true });
    expect(s.log.list()[0].id).toBe(r.id);
    expect(s.name(a, "Plain", bea, 6)).not.toHaveProperty("important");
  });
});

describe("Session checkpoint", () => {
  it("records the state of now as an automatic revision and the editing session goes on", () => {
    const s = new Session(), a = make(), b = edit(a, 2, 9), c = edit(b, 4, 1);
    s.begin(a, bea, 0);
    expect(s.checkpoint(b, bea, 60_000)).toMatchObject({ kind: "auto", sessionMs: 60_000 });
    // the time of the next one counts from the checkpoint, and the same state makes nothing
    expect(s.checkpoint(b, bea, 70_000)).toBeNull();
    expect(s.close(c, bea, 130_000)).toMatchObject({ sessionMs: 70_000 });
    expect(s.log.list()).toHaveLength(3);
  });
  it("works before any begin, without a duration", () => {
    const s = new Session(), a = make();
    s.log.commit(a, "auto", bea, 0);
    expect(s.checkpoint(edit(a, 1, 9), bea, 5)).toMatchObject({ kind: "auto", sessionMs: 0 });
  });
});

describe("Session sending", () => {
  it("with nothing after the first version there is nothing to send", () => {
    const s = new Session(), a = make();
    s.begin(a, bea, 0);
    expect(s.send([], bea)).toEqual({ error: "There are no changes to send yet." });
  });
  it("sends every revision after the first as one package based on the state it was opened in", () => {
    const s = new Session(), a = make(), b = edit(a, 2, 9), c = edit(b, 5, 3);
    s.begin(a, bea, 0); s.close(b, bea, 10); s.begin(b, bea, 20); s.close(c, bea, 30);
    const out = s.send([], bea);
    if (!("pkg" in out)) throw new Error(out.error);
    expect(out.pkg.revisions).toHaveLength(2);
    expect(out.pkg.author.name).toBe("Bea");
    expect(out.pkg.identity).toBe(s.identity);
    expect(out.pkg.changes.length).toBeGreaterThan(0);
  });
  it("a package keeps the identity it was received with, and sending uses it", () => {
    const s = new Session(), a = make();
    s.begin(a, bea, 0); s.receive(packageFrom(a), a); s.close(edit(a, 2, 9), bea, 10);
    const out = s.send([], bea);
    if (!("pkg" in out)) throw new Error(out.error);
    expect(out.pkg.identity).toBe("doc-1");
  });
  it("the identity is fixed at the first send and stays", () => {
    const s = new Session(), a = make();
    s.begin(a, bea, 0); s.close(edit(a, 2, 9), bea, 10);
    const one = s.send([], bea), two = s.send([], bea);
    if (!("pkg" in one) || !("pkg" in two)) throw new Error("no package");
    expect(one.pkg.identity).toBe(two.pkg.identity);
    expect(s.identity).toBe(one.pkg.identity);
  });
});

/** Un pacchetto di Ada per il brano `a`. */
function packageFrom(a: Song) {
  const b = edit(edit(a, 2, 9), 8, 7), log = new RevisionLog();
  log.commit(a, "auto", ada, 1); const r = log.commit(b, "auto", ada, 2)!;
  return buildPackage(a, [r], [], ada, "doc-1");
}

describe("Session identity from the document", () => {
  it("a package carrying the identity the file has is accepted, whatever the title says", () => {
    const s = new Session(), a = make(), pkg = packageFrom(a), other = clone(a); other.title = "Renamed";
    s.begin(other, bea, 0);
    expect("proposal" in s.receive(pkg, other, "doc-1")).toBe(true);
  });
  it("a package with another identity is refused even when title and artist are the same", () => {
    const s = new Session(), a = make(), pkg = packageFrom(a);
    s.begin(a, bea, 0);
    expect(s.receive(pkg, a, "doc-other")).toEqual({ refused: "This package belongs to another composition" });
    expect(s.proposals).toEqual([]);
  });
  it("an identity adopted before the first save still matches after the file gets its own", () => {
    const s = new Session(), a = make(), pkg = packageFrom(a);
    s.begin(a, bea, 0);
    expect("proposal" in s.receive(pkg, a)).toBe(true);
    const again = { ...clone(pkg), revisions: pkg.revisions.map(r => ({ ...r, id: `${r.id}-2` })) };
    expect("proposal" in s.receive(again, a, "doc-from-the-file")).toBe(true);
  });
  it("once the file has its own identity a package with that one is accepted, though the session had adopted another", () => {
    const s = new Session(), a = make(), pkg = packageFrom(a);
    s.begin(a, bea, 0); s.receive(pkg, a);
    expect(s.identity).toBe("doc-1");
    const mine = { ...clone(pkg), identity: "doc-from-the-file", revisions: pkg.revisions.map(r => ({ ...r, id: `${r.id}-3` })) };
    expect("proposal" in s.receive(mine, a, "doc-from-the-file")).toBe(true);
  });
  it("sending after an identity was adopted uses the identity of the file when there is one", () => {
    const s = new Session(), a = make();
    s.begin(a, bea, 0); s.close(edit(a, 2, 9), bea, 10); s.receive(packageFrom(a), a);
    expect(s.identity).toBe("doc-1");
    const out = s.send([], bea, "doc-from-the-file");
    if (!("pkg" in out)) throw new Error(out.error);
    expect(out.pkg.identity).toBe("doc-from-the-file");
  });
  it("sends with the identity of the file, and the session does not keep another one", () => {
    const s = new Session(), a = make();
    s.begin(a, bea, 0); s.close(edit(a, 2, 9), bea, 10);
    const out = s.send([], bea, "doc-from-the-file");
    if (!("pkg" in out)) throw new Error(out.error);
    expect(out.pkg.identity).toBe("doc-from-the-file");
    expect(s.identity).toBeUndefined();
  });
});

describe("Session receiving", () => {
  it("opens a package of the same piece and lists it as a proposal", () => {
    const s = new Session(), a = make(), pkg = packageFrom(a);
    s.begin(a, bea, 0);
    const o = s.receive(pkg, a);
    if (!("proposal" in o)) throw new Error(o.refused);
    expect(o.mode).toBe("direct");
    expect(s.proposals).toEqual([o.proposal]);
    expect(s.identity).toBe("doc-1");
  });
  it("a package of another piece is refused and not listed", () => {
    const s = new Session(), a = make(), other = make(); other.title = "Other";
    s.begin(a, bea, 0);
    const o = s.receive(packageFrom(other), a);
    expect(o).toEqual({ refused: "This package belongs to another composition" });
    expect(s.proposals).toEqual([]);
    expect(s.identity).toBeUndefined();
  });
  it("once the identity is known a package with another one is refused", () => {
    const s = new Session(), a = make(), pkg = packageFrom(a);
    s.begin(a, bea, 0); s.receive(pkg, a);
    const again = s.receive({ ...pkg, identity: "doc-2" }, a);
    expect(again).toEqual({ refused: "This package belongs to another composition" });
  });
  it("the same package opened twice is listed once", () => {
    const s = new Session(), a = make(), pkg = packageFrom(a);
    s.begin(a, bea, 0);
    const first = s.receive(pkg, a), second = s.receive(clone(pkg), a);
    if (!("proposal" in first)) throw new Error("refused");
    expect(second).toEqual({ refused: "This package is already in Changes received." });
    expect(s.proposals).toHaveLength(1);
  });
  it("applying the accepted changes goes through the session log, after a preview, and the revision is the head", () => {
    const s = new Session(), a = make(), pkg = packageFrom(a);
    s.begin(a, bea, 0);
    const o = s.receive(pkg, a);
    if (!("proposal" in o)) throw new Error(o.refused);
    const keys = groupsOf(o.proposal).map(g => g.key);
    decide(o.proposal, keys, "accepted");
    expect(s.apply(o.proposal, a, bea, 5)).toEqual({ error: "Preview the result before applying it" });
    const prev = previewAccepted(o.proposal, a);
    expect(prev.ok).toBe(true);
    const done = s.apply(o.proposal, a, bea, 6);
    if (!("revision" in done)) throw new Error(done.error);
    expect(s.log.list()[0].id).toBe(done.revision.id);
    expect(isDone(o.proposal)).toBe(true);
  });
});

describe("Session versioning", () => {
  it("a session starts unversioned and turning it on is explicit", () => {
    const s = new Session();
    s.begin(make(), bea, 1000);
    expect(s.versioned).toBe(false);
    s.enableVersioning();
    expect(s.versioned).toBe(true);
  });
  it("opening a file that has a history restores it, keeps it as it was and makes the session versioned", () => {
    const a = make(), b = edit(a, 2, 9), src = new RevisionLog();
    src.commit(a, "auto", ada, 1000); src.commit(b, "auto", bea, 2000);
    const stored = src.list().reverse().map(r => ({ id: r.id, author: r.author, at: r.at, kind: r.kind, song: r.song }));
    const s = new Session();
    s.begin(b, bea, 5000, stored);
    expect(s.versioned).toBe(true);
    expect(s.log.list().map(r => r.id)).toEqual(src.list().map(r => r.id));
  });
  it("a file whose history is empty is versioned and starts with its first version", () => {
    const s = new Session();
    s.begin(make(), bea, 1000, []);
    expect(s.versioned).toBe(true);
    expect(s.log.list()).toHaveLength(1);
  });
  it("closing after a restore adds the session as a new revision on top of the stored ones", () => {
    const a = make(), src = new RevisionLog();
    src.commit(a, "auto", ada, 1000);
    const s = new Session();
    s.begin(a, bea, 5000, src.list().map(r => ({ id: r.id, author: r.author, at: r.at, kind: r.kind, song: r.song })));
    const r = s.close(edit(a, 1, 4), bea, 5000 + 60_000);
    expect(r).toMatchObject({ kind: "auto", sessionMs: 60_000 });
    expect(s.log.list()).toHaveLength(2);
  });
});
