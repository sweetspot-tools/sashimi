import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song, ensureIds } from "../model";
import { fingerprint, buildPackage, ScorecPackage } from "./package";
import { Thread } from "./comments";
import { diffSongs, groupChanges } from "./diff";
import { RevisionLog } from "./revisions";
import { Proposal, applyAccepted, blockedReason, buildReply, closeProposal, decide, groupsOf, isDone, isPreviewed, openProposal, pending, previewAccepted, resultOf } from "./proposals";

const bar = (f: number): Beat[][] => [[bt(4, `6/${f}`), bt(4, "5/2"), bt(4), bt(4)]];
const make = (n = 12, tracks = 2): Song => { const s = songOf(Array.from({ length: tracks }, () => Array.from({ length: n }, (_, i) => bar(i % 10)))); ensureIds(s); return s; };
const clone = <T,>(x: T): T => structuredClone(x);
const cells = (s: Song, t = 0) => s.tracks[t].bars;
const ada = { name: "Ada", email: "ada@example.org" }, bea = { name: "Bea" };
const text = (s: Song) => JSON.stringify(s);

/** Una proposta di Ada con tre gruppi: due battute lontane della traccia 1 e una della traccia 2. */
function scenario() {
  const a = make(), b = clone(a);
  cells(b)[2][0][0].notes[0].f = 9; cells(b)[8][0][0].notes[0].f = 7; cells(b, 1)[5][0][1].notes[0].f = 4;
  const theirs = new RevisionLog(); theirs.commit(a, "auto", ada, 1); const r = theirs.commit(b, "auto", ada, 2)!;
  const pkg = buildPackage(a, [r], [], ada, "doc-1");
  const mine = new RevisionLog(); mine.commit(a, "auto", bea, 3);
  return { a, b, pkg, mine, r };
}
const open = (pkg: ScorecPackage, local: Song, identity = "doc-1"): { proposal: Proposal; mode: "direct" | "diverged"; unmappable: string[] } => {
  const o = openProposal(pkg, local, identity);
  if (!("proposal" in o)) throw new Error(o.refused);
  return o;
};
const keys = (p: Proposal) => groupsOf(p).map(g => g.key);
const accept = (p: Proposal, local: Song, ids: string[]) => { decide(p, ids, "accepted"); const r = previewAccepted(p, local); if (!r.ok) throw new Error(r.detail); return r; };

describe("a package with very many groups", () => {
  const pkgOf = (n: number) => {
    const a = make(n, 1), b = clone(a), local = clone(a);
    for (let i = 0; i < n; i += 2) { cells(b)[i][0][0].notes[0].f = 9; cells(local)[i][0][0].notes[0].f = 5; }
    const theirs = new RevisionLog(); theirs.commit(a, "auto", ada, 1); const r = theirs.commit(b, "auto", ada, 2)!;
    return { pkg: buildPackage(a, [r], [], ada, "doc-1"), local };
  };
  /** How long opening takes, measured on this machine: the test compares two sizes, so a slow runner does not matter. */
  const took = (n: number) => Math.min(...[0, 1, 2].map(() => { const { pkg, local } = pkgOf(n), t0 = performance.now(); open(pkg, local); return performance.now() - t0; }));
  it("opens in a time that does not grow with the square of what it carries", () => {
    took(100); // warm up
    const small = took(300), big = took(1200);
    // four times the bars: four times the time when it is linear, sixteen when it is quadratic (the best of three runs of each, against noise)
    expect(big / small).toBeLessThan(8);
  }, 60000);
  it("every group that does not fit is stale, and the search stops after a bounded number of them", () => {
    const n = 1600, { pkg, local } = pkgOf(n);
    const o = open(pkg, local);
    expect(keys(o.proposal)).toHaveLength(n / 2);
    expect(o.unmappable).toHaveLength(n / 2);
    expect([...o.proposal.stale.values()].some(v => /Too many/.test(v))).toBe(true);
    expect(() => decide(o.proposal, [o.unmappable[0]], "accepted")).toThrow(/stale/);
    decide(o.proposal, o.unmappable, "rejected");
  });
  it("groups the changes of a long package quickly, each with a key of its own", () => {
    const cs = Array.from({ length: 20000 }, (_, i) => ({ id: `c${i}`, kind: "change", scope: "note", target: `n${i}`, bar: i * 2, track: 0 })) as unknown as Parameters<typeof groupChanges>[0];
    const t0 = performance.now();
    const groups = groupChanges(cs);
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(groups).toHaveLength(20000);
    expect(new Set(groups.map(g => g.key)).size).toBe(20000);
  });
});

describe("openProposal", () => {
  it("a package of the same composition and the same base opens directly, with every change still to decide", () => {
    const { a, pkg } = scenario(), o = open(pkg, a);
    expect(o.mode).toBe("direct");
    expect(o.unmappable).toEqual([]);
    expect(keys(o.proposal)).toHaveLength(3);
    for (const k of keys(o.proposal)) expect(o.proposal.decisions.get(k)).toBe("undecided");
    expect(o.proposal.closed).toBe(false);
    expect(o.proposal.replies).toEqual([]);
  });
  it("openProposal on a different composition identity is refused", () => {
    const { a, pkg } = scenario();
    expect(openProposal(pkg, a, "doc-2")).toEqual({ refused: expect.stringMatching(/another composition/) });
  });
  it("on a diverged base opens semantic comparison, and unmappable changes are refused as stale", () => {
    const { a, pkg } = scenario(), local = clone(a);
    // the local song removed the bar the first group edits, and edited another bar of the first track
    const gone = local.bars.splice(2, 1)[0]; local.tracks.forEach(t => t.bars.splice(2, 1));
    cells(local, 1)[9][0][0].notes[0].f = 1;
    const o = open(pkg, local);
    expect(o.mode).toBe("diverged");
    const stale = groupsOf(o.proposal).filter(g => g.changes.some(c => c.barId === gone.id)).map(g => g.key);
    expect(stale).toHaveLength(1);
    expect(o.unmappable).toEqual(stale);
    // the others still map and apply
    const rest = keys(o.proposal).filter(k => !stale.includes(k));
    expect(() => decide(o.proposal, stale, "accepted")).toThrow(/stale/);
    expect(accept(o.proposal, local, rest).ok).toBe(true);
    // a stale group can still be rejected, and a changed note is stale too
    decide(o.proposal, stale, "rejected");
    const local2 = clone(a); cells(local2)[8][0][0].notes[0].f = 3;
    const o2 = open(pkg, local2);
    expect(o2.unmappable).toHaveLength(1);
  });
  it("changes to a frozen section are stale until the section is unfrozen, like any edit made by hand", () => {
    const { a, pkg } = scenario(), local = clone(a);
    local.bars[6].section = "B"; local.bars[6].frozen = true;
    const o = open(pkg, local);
    const frozen = groupsOf(o.proposal).find(g => g.changes.some(c => c.barId === a.bars[8].id))!;
    expect(o.unmappable).toEqual([frozen.key]);
    expect(o.proposal.stale.get(frozen.key)).toMatch(/frozen/i);
    expect(() => decide(o.proposal, [frozen.key], "accepted")).toThrow(/frozen/i);
    // the others are not held back
    expect(accept(o.proposal, local, keys(o.proposal).filter(k => k !== frozen.key)).ok).toBe(true);
    // unfrozen, nothing is stale
    delete local.bars[6].frozen;
    expect(open(pkg, local).unmappable).toEqual([]);
  });
  it("a package whose comments are malformed is refused", () => {
    const { a, pkg } = scenario();
    const bad = { ...pkg, comments: [{ id: "t", nonsense: true } as unknown as Thread] };
    expect(openProposal(bad, a, "doc-1")).toEqual({ refused: expect.stringMatching(/comment/i) });
  });
  it("a package with comments and no changes is not a proposal to decide", () => {
    const { a, r } = scenario();
    const only = buildPackage(a, [{ ...r, song: a }], [], ada, "doc-1");
    expect(only.changes).toEqual([]);
    expect(open(only, a).proposal.closed).toBe(true);
  });
});

describe("decide, preview and apply", () => {
  it("accept all applies every change in exactly one revision", () => {
    const { a, b, pkg, mine } = scenario(), local = clone(a), { proposal } = open(pkg, local);
    // the local song has an unsaved edit elsewhere, so applying first records it as a safety revision
    cells(local)[11][0][0].notes[0].f = 5;
    const before = mine.list().length;
    accept(proposal, local, keys(proposal));
    const done = applyAccepted(proposal, local, mine, bea, 10);
    if (!("revision" in done)) throw new Error(done.error);
    const now = mine.list();
    expect(now.length).toBe(before + 2);
    expect(now.map(r => r.kind)).toEqual(["auto", "safety", "auto"]);
    expect(now[0].id).toBe(done.revision.id);
    expect(now[1].song).toEqual(local);
    const want = clone(b); cells(want)[11][0][0].notes[0].f = 5;
    expect(done.revision.song).toEqual(want);
    expect(isDone(done.proposal)).toBe(true);
    expect(done.proposal.closed).toBe(false);
  });
  it("applying when the local song is already the head adds one revision and no safety revision", () => {
    const { a, pkg, mine } = scenario(), { proposal } = open(pkg, a);
    accept(proposal, a, keys(proposal));
    expect(applyAccepted(proposal, a, mine, bea, 10)).toHaveProperty("revision");
    expect(mine.list().map(r => r.kind)).toEqual(["auto", "auto"]);
  });
  it("partial accept applies only accepted groups; rejected and undecided stay with the proposal and the proposal stays open", () => {
    const { a, pkg, mine } = scenario(), { proposal } = open(pkg, a), [g0, g1, g2] = keys(proposal);
    decide(proposal, [g1], "rejected", "Too busy");
    const r = accept(proposal, a, [g0]);
    const done = applyAccepted(proposal, a, mine, bea, 10);
    if (!("revision" in done)) throw new Error(done.error);
    const want = diffSongs(a, done.revision.song);
    expect(want.map(c => c.id).sort()).toEqual(groupsOf(proposal).find(g => g.key === g0)!.changes.map(c => c.id).sort());
    expect(r.ok && done.revision.song).toEqual(r.ok && r.song);
    expect(proposal.closed).toBe(false);
    expect(proposal.decisions.get(g0)).toBe("accepted");
    expect(proposal.decisions.get(g1)).toBe("rejected");
    expect(proposal.decisions.get(g2)).toBe("undecided");
    expect(proposal.notes.get(g1)).toBe("Too busy");
    expect(() => decide(proposal, [g0], "rejected")).toThrow(/already/);
    // what was applied is not applied twice: the remaining accepted group alone is the next revision
    const second = accept(proposal, done.revision.song, [g2]);
    expect(diffSongs(done.revision.song, second.song)).toHaveLength(groupsOf(proposal).find(g => g.key === g2)!.changes.length);
    const next = applyAccepted(proposal, done.revision.song, mine, bea, 11);
    expect(next).toHaveProperty("revision");
    expect(isDone(proposal)).toBe(true);
    expect(proposal.closed).toBe(false);
  });
  it("deciding every change does not close the proposal: any decision can be changed until it is applied, and only closeProposal closes it", () => {
    const { a, pkg } = scenario(), { proposal } = open(pkg, a), [g0, g1, g2] = keys(proposal);
    decide(proposal, [g0], "accepted"); decide(proposal, [g1], "rejected"); decide(proposal, [g2], "accepted");
    expect(proposal.closed).toBe(false);
    // the last decision was a slip: it can be taken back, and so can any other
    decide(proposal, [g2], "rejected"); decide(proposal, [g0], "rejected"); decide(proposal, [g1], "accepted");
    expect([g0, g1, g2].map(k => proposal.decisions.get(k))).toEqual(["rejected", "accepted", "rejected"]);
    decide(proposal, [g1], "undecided");
    expect(proposal.decisions.get(g1)).toBe("undecided");
  });
  it("isDone: nothing left to decide and nothing accepted still waiting to be applied, or closed by hand", () => {
    const { a, pkg, mine } = scenario(), { proposal } = open(pkg, a), [g0, g1, g2] = keys(proposal);
    expect(isDone(proposal)).toBe(false);
    decide(proposal, [g0, g1], "rejected"); expect(isDone(proposal)).toBe(false);
    decide(proposal, [g2], "rejected"); expect(isDone(proposal)).toBe(true);
    // changing one's mind makes it wait again
    decide(proposal, [g2], "accepted"); expect(isDone(proposal)).toBe(false);
    accept(proposal, a, [g2]);
    expect(applyAccepted(proposal, a, mine, bea, 10)).toHaveProperty("revision");
    expect(isDone(proposal)).toBe(true);
    // what is in the song stays: it can no longer be rejected, but what was not applied can still be decided differently
    expect(() => decide(proposal, [g2], "rejected")).toThrow(/already/);
    decide(proposal, [g0], "accepted");
    expect(isDone(proposal)).toBe(false);
    const h = open(pkg, a).proposal;
    closeProposal(h, bea);
    expect(isDone(h)).toBe(true);
    expect(() => decide(h, keys(h).slice(0, 1), "accepted")).toThrow(/closed/);
  });
  it("closeProposal closes with undecided left", () => {
    const { a, pkg } = scenario(), { proposal } = open(pkg, a), [g0] = keys(proposal);
    decide(proposal, [g0], "accepted");
    const o = open(pkg, a).proposal;
    closeProposal(o, bea);
    expect(o.closed).toBe(true);
    expect(o.closedBy).toEqual(bea);
    expect([...o.decisions.values()]).toEqual(["undecided", "undecided", "undecided"]);
  });
  it("deciding an unknown group is refused and changes nothing", () => {
    const { a, pkg } = scenario(), { proposal } = open(pkg, a), [g0] = keys(proposal);
    expect(() => decide(proposal, [g0, "nope"], "accepted")).toThrow(/unknown/i);
    expect(proposal.decisions.get(g0)).toBe("undecided");
  });
  it("preview precedes application", () => {
    const { a, pkg, mine } = scenario(), { proposal } = open(pkg, a), [g0, g1] = keys(proposal);
    decide(proposal, [g0], "accepted");
    expect(applyAccepted(proposal, a, mine, bea, 10)).toEqual({ error: expect.stringMatching(/preview/i) });
    previewAccepted(proposal, a);
    // a decision made after the preview makes it stale
    decide(proposal, [g1], "accepted");
    expect(applyAccepted(proposal, a, mine, bea, 10)).toEqual({ error: expect.stringMatching(/preview/i) });
    // so does a local song that changed since
    previewAccepted(proposal, a);
    const moved = clone(a); cells(moved)[11][0][0].notes[0].f = 5;
    expect(applyAccepted(proposal, moved, mine, bea, 10)).toEqual({ error: expect.stringMatching(/preview/i) });
    expect(mine.list()).toHaveLength(1);
  });
  it("a proposal closed by hand does not apply what was accepted before", () => {
    const { a, pkg, mine } = scenario(), { proposal } = open(pkg, a), [g0] = keys(proposal);
    accept(proposal, a, [g0]);
    closeProposal(proposal, bea);
    expect(applyAccepted(proposal, a, mine, bea, 10)).toEqual({ error: expect.stringMatching(/closed/) });
    expect(mine.list()).toHaveLength(1);
  });
  it("nothing accepted is nothing to apply", () => {
    const { a, pkg, mine } = scenario(), { proposal } = open(pkg, a);
    previewAccepted(proposal, a);
    expect(applyAccepted(proposal, a, mine, bea, 10)).toEqual({ error: expect.stringMatching(/nothing/i) });
  });
  it("an accepted subset that breaks rhythm is refused whole and the local song is unchanged", () => {
    const a = make(), b = clone(a), v = cells(b)[2][0];
    v[1].d = 8; v.splice(2, 0, { id: "nb", d: 8, notes: [{ id: "nn", s: 2, f: 1 }] });
    const theirs = new RevisionLog(); theirs.commit(a, "auto", ada, 1); const r = theirs.commit(b, "auto", ada, 2)!;
    const pkg = buildPackage(a, [r], [], ada, "doc-1");
    // as sent, the beat that gets shorter and the beat that fills the rest are one group
    expect(keys(open(pkg, a).proposal)).toHaveLength(1);
    // regrouped by hand, as a hostile package could: accepting only the shorter beat leaves the bar short
    const forged = clone(pkg), add = forged.changes.find(c => c.kind === "add" && c.scope === "beat")!;
    add.bar = 11;
    const { proposal } = open(forged, a), mine = new RevisionLog(); mine.commit(a, "auto", bea, 3);
    const shorter = groupsOf(proposal).find(g => g.changes.some(c => c.kind === "replace"))!;
    decide(proposal, [shorter.key], "accepted");
    const pre = previewAccepted(proposal, a);
    expect(pre).toMatchObject({ ok: false, reason: "incoherent" });
    const was = text(a);
    expect(applyAccepted(proposal, a, mine, bea, 10)).toEqual({ error: expect.stringMatching(/rhythm|fill/i) });
    expect(text(a)).toBe(was);
    expect(mine.list()).toHaveLength(1);
    expect(proposal.closed).toBe(false);
  });
});

describe("buildReply", () => {
  it("buildReply carries decisions, notes and the resulting revision and no full score", () => {
    const { a, pkg, mine } = scenario(), { proposal } = open(pkg, a), [g0, g1, g2] = keys(proposal);
    decide(proposal, [g1], "rejected", "Too busy");
    accept(proposal, a, [g0]);
    const done = applyAccepted(proposal, a, mine, bea, 10);
    if (!("revision" in done)) throw new Error(done.error);
    const reply = buildReply(proposal, bea);
    expect(reply.reply).toEqual({
      to: proposal.id,
      decisions: { [g0]: "accepted", [g1]: "rejected", [g2]: "undecided" },
      notes: { [g1]: "Too busy" },
      applied: [g0],
      revision: { id: done.revision.id, parent: done.revision.parent, at: 10, author: bea, summary: done.revision.summary },
    });
    expect(reply.author).toEqual(bea);
    expect(reply.identity).toBe("doc-1");
    expect(reply.changes).toEqual([]);
    expect(reply.context.song.bars).toEqual([]);
    expect(reply.context.song.tracks).toEqual([]);
    expect(JSON.stringify(reply)).not.toContain('"notes":[{');
    expect(JSON.parse(JSON.stringify(reply))).toEqual(reply);
    // the same proposal is not changed by building a reply
    expect(proposal.replies).toEqual([]);
  });
  it("a reply before any application has no revision", () => {
    const { a, pkg } = scenario(), { proposal } = open(pkg, a);
    expect(buildReply(proposal, bea).reply!.revision).toBeUndefined();
  });
});

describe("pending", () => {
  it("pending counts open proposals for the discreet indicator", () => {
    const { a, pkg } = scenario(), p1 = open(pkg, a).proposal, p2 = open(pkg, a).proposal, p3 = open(pkg, a).proposal;
    expect(pending([p1, p2, p3])).toBe(3);
    closeProposal(p2, bea);
    decide(p3, keys(p3), "rejected");
    expect(pending([p1, p2, p3])).toBe(1);
    expect(pending([])).toBe(0);
  });
});

describe("the fingerprint a package carries", () => {
  it("is the base the proposal was built from", () => {
    const { a, pkg } = scenario();
    expect(pkg.context.fingerprint).toBe(fingerprint(a));
  });
});

describe("isPreviewed", () => {
  it("is true only while the result that would be applied is the one that was shown", () => {
    const { a, pkg } = scenario(), o = open(pkg, a), ks = keys(o.proposal);
    expect(isPreviewed(o.proposal, a)).toBe(false);
    decide(o.proposal, ks.slice(0, 1), "accepted");
    expect(isPreviewed(o.proposal, a)).toBe(false);
    previewAccepted(o.proposal, a);
    expect(isPreviewed(o.proposal, a)).toBe(true);
    // another group accepted, or the song changed, and what was shown is no longer what applies
    decide(o.proposal, ks.slice(1, 2), "accepted");
    expect(isPreviewed(o.proposal, a)).toBe(false);
    previewAccepted(o.proposal, a);
    const moved = clone(a); cells(moved)[0][0][0].notes[0].f = 2;
    expect(isPreviewed(o.proposal, moved)).toBe(false);
  });
  it("is false when nothing is accepted, even after a preview", () => {
    const { a, pkg } = scenario(), o = open(pkg, a);
    previewAccepted(o.proposal, a);
    expect(isPreviewed(o.proposal, a)).toBe(false);
  });
  it("is false after the changes were applied", () => {
    const { a, pkg, mine } = scenario(), o = open(pkg, a);
    accept(o.proposal, a, keys(o.proposal));
    expect(isPreviewed(o.proposal, a)).toBe(true);
    applyAccepted(o.proposal, a, mine, bea, 9);
    expect(isPreviewed(o.proposal, a)).toBe(false);
  });
});

describe("blockedReason and resultOf", () => {
  it("blockedReason says why an application cannot start, in the order the application checks, and changes nothing", () => {
    const { a, pkg } = scenario(), o = open(pkg, a), ks = keys(o.proposal);
    expect(blockedReason(o.proposal, a)).toBe("Nothing accepted to apply");
    decide(o.proposal, ks.slice(0, 1), "accepted");
    expect(blockedReason(o.proposal, a)).toBe("Preview the result before applying it");
    previewAccepted(o.proposal, a);
    expect(blockedReason(o.proposal, a)).toBeNull();
    closeProposal(o.proposal, bea);
    expect(blockedReason(o.proposal, a)).toBe("The proposal was closed");
    expect(o.proposal.applied.size).toBe(0);
  });
  it("resultOf is the song the accepted groups give, and it does not count as having looked at it", () => {
    const { a, pkg } = scenario(), o = open(pkg, a), ks = keys(o.proposal);
    decide(o.proposal, ks.slice(0, 1), "accepted");
    const r = resultOf(o.proposal, a);
    if (!r.ok) throw new Error(r.detail);
    expect(JSON.stringify(r.song)).not.toBe(JSON.stringify(a));
    expect(isPreviewed(o.proposal, a)).toBe(false);
    const shown = previewAccepted(o.proposal, a);
    expect(shown.ok && JSON.stringify(shown.song)).toBe(JSON.stringify(r.song));
  });
});
