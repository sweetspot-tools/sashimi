import { afterEach, describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { setLocale } from "../i18n";
import { Beat, Song, ensureIds } from "../model";
import { buildPackage } from "./package";
import { Thread } from "./comments";
import { RevisionLog } from "./revisions";
import { decide, groupsOf, openProposal, Proposal } from "./proposals";
import { auditView, commentsView, historyView, indicator, receivedView } from "./panels";
import { T, TermKey, fmt } from "./strings";
import { playComparison } from "./playback";
import { playbackPlan } from "./compare";

const bar = (f: number): Beat[][] => [[bt(4, `6/${f}`), bt(4, "5/2"), bt(4), bt(4)]];
const make = (n = 12, tracks = 2): Song => { const s = songOf(Array.from({ length: tracks }, () => Array.from({ length: n }, (_, i) => bar(i % 10)))); ensureIds(s); s.tracks[0].name = "Guitar 1"; return s; };
const clone = <T,>(x: T): T => structuredClone(x);
const cells = (s: Song, t = 0) => s.tracks[t].bars;
const ada = { name: "Ada", email: "ada@example.org" }, bea = { name: "Bea" };
const DAY = 86_400_000;

/** Una cronologia con una versione di sistema nascosta, una con nome importante, due automatiche di autori diversi. */
function history() {
  const a = make(), log = new RevisionLog();
  log.commit(a, "auto", ada, 1_000_000_000_000);
  const b = clone(a); cells(b)[2][0][0].notes[0].f = 9; cells(b)[3][0][0].notes[0].f = 9;
  const second = log.commit(b, "auto", bea, 1_000_000_000_000 + DAY, 5 * 60_000)!;
  const c = clone(b); cells(c, 1)[5][0][1].notes[0].f = 4;
  const hidden = log.commit(c, "technical", ada, 1_000_000_000_000 + 2 * DAY)!;
  const d = clone(c); cells(d)[8][0][0].notes[0].f = 7;
  const named = log.commit(d, "named", ada, 1_000_000_000_000 + 3 * DAY)!;
  log.rename(named.id, "First draft", "for the band"); log.markImportant(named.id, true);
  const e = clone(d); cells(e)[9][0][0].notes[0].f = 5;
  const last = log.commit(e, "auto", bea, 1_000_000_000_000 + 4 * DAY)!;
  return { log, a, second, hidden, named, last };
}

describe("historyView", () => {
  it('historyView hides kinds "technical" and shows named revisions first with title and star when important', () => {
    const { log, hidden, named, last, second } = history();
    const rows = historyView(log, {});
    expect(rows.map(r => r.id)).not.toContain(hidden.id);
    expect(rows[0]).toMatchObject({ id: named.id, title: "First draft", star: true, named: true });
    // after the named ones, the others from the newest
    expect(rows.slice(1).map(r => r.id)).toEqual([last.id, second.id, log.list().at(-1)!.id]);
    expect(rows.slice(1).every(r => !r.named && !r.star)).toBe(true);
    expect(rows.slice(1).every(r => r.title === "")).toBe(true);
  });
  it("a named revision that is not important has a title and no star", () => {
    const { log, named } = history();
    log.markImportant(named.id, false);
    expect(historyView(log, {})[0]).toMatchObject({ id: named.id, title: "First draft", star: false });
  });
  it("an important revision shows its star whether or not it has a name", () => {
    const { log, last } = history();
    log.markImportant(last.id, true);
    expect(historyView(log, {}).find(r => r.id === last.id)).toMatchObject({ star: true, named: false });
  });
  it("a row shows author, date, duration when known, sections, tracks, ranges and the summary", () => {
    const { log, second, last } = history();
    const row = historyView(log, {}).find(r => r.id === second.id)!;
    expect(row.author).toBe("Bea");
    expect(row.date).toBe("2001-09-10 01:46");
    expect(row.duration).toBe("5 min");
    expect(row.tracks).toEqual(["Guitar 1"]);
    expect(row.ranges).toEqual(["bars 3-4"]);
    expect(row.summary).toBe(second.summary);
    expect(row.sections).toEqual([]);
    // no duration when it was not recorded
    expect(historyView(log, {}).find(r => r.id === last.id)!.duration).toBeUndefined();
    // a single bar reads as a bar
    expect(historyView(log, {}).find(r => r.id === last.id)!.ranges).toEqual(["bar 10"]);
  });
  it("a row names the sections of the revision", () => {
    const a = make(), log = new RevisionLog();
    a.bars[0].section = "Intro";
    log.commit(a, "auto", ada, 1);
    const b = clone(a); cells(b)[0][0][0].notes[0].f = 3; log.commit(b, "auto", ada, 2);
    expect(historyView(log, {})[0].sections).toEqual(["Intro"]);
  });
  it("the filters of the log apply: author, track, section and period", () => {
    const { log } = history();
    expect(historyView(log, { author: "Bea" }).every(r => r.author === "Bea")).toBe(true);
    expect(historyView(log, { author: "Bea" })).toHaveLength(2);
    expect(historyView(log, { track: 1 })).toHaveLength(1); // the technical one is hidden
    expect(historyView(log, { from: 1_000_000_000_000 + 4 * DAY })).toHaveLength(1);
  });
  it("an empty log is an empty list", () => {
    expect(historyView(new RevisionLog(), {})).toEqual([]);
  });
});

/** Una proposta di Ada con tre gruppi e un commento aperto, aperta sul brano di Bea. */
function received(local?: (s: Song) => void) {
  const a = make(), b = clone(a);
  cells(b)[2][0][0].notes[0].f = 9; cells(b)[8][0][0].notes[0].f = 7; cells(b, 1)[5][0][1].notes[0].f = 4;
  const theirs = new RevisionLog(); theirs.commit(a, "auto", ada, 1); const r = theirs.commit(b, "auto", ada, 2)!;
  const thread: Thread = { id: "t1", anchor: { kind: "bar", target: b.bars[2].id!, revision: r.id }, state: "open", audit: [], comments: [{ id: "c1", author: ada, at: 3, text: "Is this too high?" }] };
  const pkg = buildPackage(a, [r], [thread], ada, "doc-1");
  const mine = clone(a); local?.(mine);
  const o = openProposal(pkg, mine, "doc-1");
  if (!("proposal" in o)) throw new Error(o.refused);
  return { a, b, pkg, mine, p: o.proposal };
}

describe("receivedView", () => {
  it("receivedView lists proposals, packages, review discussions and unresolved conflicts separately from history", () => {
    const gone = (s: Song) => { s.bars.splice(2, 1); s.tracks.forEach(t => t.bars.splice(2, 1)); };
    const { p } = received(gone);
    // a package of comments only: its one revision is a milestone on the same state, so it has nothing to decide
    const base = make(), tl = new RevisionLog(); tl.commit(base, "auto", bea, 1); const mark = tl.commit(base, "named", bea, 2)!;
    const only = openProposal(buildPackage(base, [mark], [], bea, "doc-1"), make(), "doc-1");
    if (!("proposal" in only)) throw new Error(only.refused);
    const rows = receivedView([p, only.proposal]);
    const kinds = rows.map(r => r.kind);
    expect(kinds.filter(k => k === "proposal")).toHaveLength(1);
    expect(kinds.filter(k => k === "package")).toHaveLength(1);
    expect(kinds.filter(k => k === "discussion")).toHaveLength(1);
    // one group edits the removed bar: it cannot be applied and is listed as a conflict
    expect(kinds.filter(k => k === "conflict")).toHaveLength(1);
    const proposal = rows.find(r => r.kind === "proposal")!;
    expect(proposal).toMatchObject({ proposal: p.id, decided: 0, total: 3, closed: false });
    expect(proposal.title).toContain("Ada");
    expect(rows.find(r => r.kind === "discussion")).toMatchObject({ proposal: p.id, detail: expect.stringContaining("Is this too high?") });
    expect(rows.find(r => r.kind === "conflict")).toMatchObject({ proposal: p.id });
    expect(rows.find(r => r.kind === "package")).toMatchObject({ proposal: only.proposal.id, closed: true });
  });
  it("a conflict row disappears once the group is rejected", () => {
    const gone = (s: Song) => { s.bars.splice(2, 1); s.tracks.forEach(t => t.bars.splice(2, 1)); };
    const { p } = received(gone);
    const stale = [...p.stale.keys()];
    expect(stale).toHaveLength(1);
    decide(p, stale, "rejected");
    expect(receivedView([p]).some(r => r.kind === "conflict")).toBe(false);
    expect(receivedView([p]).find(r => r.kind === "proposal")).toMatchObject({ decided: 1, total: 3 });
  });
  it("a resolved discussion is not listed", () => {
    const { p } = received();
    p.pkg.comments[0].state = "resolved";
    expect(receivedView([p]).some(r => r.kind === "discussion")).toBe(false);
  });
  it("a discussion whose first comment was removed shows no text", () => {
    const { p } = received();
    p.pkg.comments[0].comments[0].removed = "owner";
    expect(receivedView([p]).find(r => r.kind === "discussion")!.detail).toBe("");
  });
  it("shows the trust level before anything is applied", () => {
    const { p } = received();
    expect(receivedView([p])[0].trust).toBe("Author Ada is declared by the package, not verified");
    expect(receivedView([p], { remote: "ada@example.org" })[0].trust).toBe("Author Ada confirmed by the server");
  });
  it("says who signed it: a person the reader knows by name, or someone unknown", () => {
    const { p } = received(), key = "ab".repeat(32);
    p.pkg.signature = { key, sig: "00".repeat(64) };
    expect(receivedView([p], { known: [{ name: "Ada Lovelace", keys: [key] }] })[0].trust).toBe("Signed by Ada Lovelace, a person you know");
    expect(receivedView([p])[0].trust).toBe("Signed by someone you do not know. Author Ada is declared, not verified");
  });
  it("the trust line follows the language of the interface", () => {
    const { p } = received();
    setLocale("it", false);
    try { expect(receivedView([p])[0].trust).toBe("L'autore Ada è dichiarato dal pacchetto, non verificato"); } finally { setLocale("en", false); }
  });
  it("a proposal with nothing left to do says so, and says otherwise once accepted changes wait to be applied", () => {
    const { p } = received(), keys = groupsOf(p).map(g => g.key);
    decide(p, keys, "rejected");
    expect(receivedView([p]).find(r => r.kind === "proposal")).toMatchObject({ closed: true, decided: 3, total: 3 });
    decide(p, keys.slice(0, 1), "accepted");
    expect(receivedView([p]).find(r => r.kind === "proposal")).toMatchObject({ closed: false, decided: 3, total: 3 });
  });
  it("no proposals, no rows", () => {
    expect(receivedView([])).toEqual([]);
  });
});

describe("indicator", () => {
  const pending = (n: number): Proposal[] => Array.from({ length: n }, () => received().p);
  it('indicator returns count 0 and empty text when nothing pending, otherwise "2 proposals waiting" with no modal', () => {
    expect(indicator([])).toEqual({ count: 0, text: "" });
    const closed = received().p; closed.closed = true;
    expect(indicator([closed])).toEqual({ count: 0, text: "" });
    // everything rejected: nothing waits; one accepted and not yet applied: it waits
    const decided = received().p, ks = groupsOf(decided).map(g => g.key);
    decide(decided, ks, "rejected");
    expect(indicator([decided]).count).toBe(0);
    decide(decided, ks.slice(0, 1), "accepted");
    expect(indicator([decided]).count).toBe(1);
    expect(indicator(pending(2))).toEqual({ count: 2, text: "2 proposals waiting" });
    expect(indicator(pending(1))).toEqual({ count: 1, text: "1 proposal waiting" });
    // the answer is data only: nothing in it opens a window
    expect(Object.keys(indicator(pending(2))).sort()).toEqual(["count", "text"]);
  });
  it("follows the language of the interface", () => {
    setLocale("it", false);
    try { expect(indicator(pending(2)).text).toBe("2 proposte in attesa"); } finally { setLocale("en", false); }
  });
});

describe("commentsView", () => {
  const thread = (id: string, state: Thread["state"], texts: string[]): Thread => ({
    id, anchor: { kind: "bar", target: "b", revision: "r" }, state, audit: [],
    comments: texts.map((text, i) => ({ id: `${id}.${i}`, author: i ? bea : ada, at: i, text, ...(i ? { parent: `${id}.0` } : {}) })),
  });
  it("lists threads with the author and text of the first comment, its replies, and the state in words", () => {
    const rows = commentsView([thread("t1", "open", ["Too high?", "I think so"]), thread("t2", "resolved", ["Fixed"])]);
    expect(rows[0]).toMatchObject({ id: "t1", author: "Ada", text: "Too high?", replies: 1, state: "Open", resolved: false });
    expect(rows[1]).toMatchObject({ id: "t2", state: "Resolved", resolved: true });
  });
  it("a removed comment shows no text", () => {
    const t = thread("t1", "open", ["secret"]);
    t.comments[0].removed = "owner";
    expect(commentsView([t])[0].text).toBe("");
  });
  it("an empty store is an empty list", () => {
    expect(commentsView([])).toEqual([]);
  });
  it("gives every comment of a thread, in order, with whether it is the reader's own and whether it was removed", () => {
    const t = thread("t1", "open", ["Too high?", "I think so", "Gone"]);
    t.comments[2].removed = "author"; t.comments[2].text = "";
    const row = commentsView([t], ada)[0];
    expect(row.items.map(i => [i.id, i.author, i.text, i.own, i.removed])).toEqual([
      ["t1.0", "Ada", "Too high?", true, false], ["t1.1", "Bea", "I think so", false, false], ["t1.2", "Bea", "", false, true],
    ]);
  });
  it("a removed comment shows no text in the items either, whatever the file says it held", () => {
    const t = thread("t1", "open", ["secret"]);
    t.comments[0].removed = "owner";
    expect(commentsView([t])[0].items[0]).toMatchObject({ text: "", removed: true });
  });
  it("a comment is the reader's own when name and email both match, and nobody's without a reader", () => {
    const t = thread("t1", "open", ["x"]);
    expect(commentsView([t], { name: "Ada" })[0].items[0].own).toBe(false);
    expect(commentsView([t])[0].items[0].own).toBe(false);
  });
});

describe("auditView", () => {
  it("says in words who did what and when, and shows what an edited comment said before", () => {
    const rows = auditView([
      { at: 1_000_000_000_000, author: ada, op: "edit", comment: "c1", before: "Old text" },
      { at: 1_000_000_000_000 + DAY, author: bea, op: "resolve" },
      { at: 1_000_000_000_000 + 2 * DAY, author: ada, op: "reopen" },
      { at: 1_000_000_000_000 + 3 * DAY, author: bea, op: "delete", comment: "c2" },
      { at: 1_000_000_000_000 + 4 * DAY, author: ada, op: "tombstone", comment: "c3" },
    ]);
    expect(rows.map(r => [r.date, r.author])).toEqual([["2001-09-09", "Ada"], ["2001-09-10", "Bea"], ["2001-09-11", "Ada"], ["2001-09-12", "Bea"], ["2001-09-13", "Ada"]]);
    expect(rows[0].what).toContain("Old text");
    expect(new Set(rows.map(r => r.what)).size).toBe(5);
    expect(rows.map(r => r.what).join(" ")).not.toMatch(/\b(tombstone|audit)\b/i);
  });
  it("an empty audit is an empty list", () => {
    expect(auditView([])).toEqual([]);
  });
});

describe("terms", () => {
  afterEach(() => setLocale("en", false));
  it("no user-visible string in strings.ts contains commit, hash, branch, rebase, merge, ours, theirs, head", () => {
    const bad = /\b(commit|hash|branch|rebase|merge|ours|theirs|heads?)\b/i;
    for (const lang of ["en", "it"] as const) {
      setLocale(lang, false);
      for (const [k, v] of Object.entries(T)) expect(v, `${lang}.${k}`).not.toMatch(bad);
    }
  });
  it("the terms of the Spec are there", () => {
    const need: TermKey[] = ["sendChanges", "changesReceived", "compare", "accept", "reject", "reply", "returnToVersion"];
    expect(need.map(k => T[k])).toEqual(["Send changes", "Changes received", "Compare", "Accept", "Reject", "Reply", "Return to this version"]);
  });
  it("every term exists in both languages and follows the locale", () => {
    setLocale("it", false);
    expect(T.accept).toBe("Accetta");
    setLocale("en", false);
    expect(T.accept).toBe("Accept");
    expect(Object.values(T).every(v => v.length > 0 && !v.startsWith("history."))).toBe(true);
  });
  it("fmt fills the named places and leaves unknown ones alone", () => {
    expect(fmt("{n} proposals, {who}", { n: 2 })).toBe("2 proposals, {who}");
  });
});

describe("comparison playback", () => {
  it("the comparison buttons Before, After and Alternating play the result of playbackPlan through the Player", () => {
    const a = make(6, 1), b = clone(a);
    cells(b)[1][0][0].notes[0].f = 9; cells(b)[4][0][0].notes[0].f = 8;
    for (const mode of ["before", "after", "alternate"] as const) {
      const plan = playbackPlan(a, b, mode), calls: { bars: number; first: number | undefined }[] = [];
      let current: { onStop: () => void } | null = null, done = 0;
      const make_ = (song: () => Song) => {
        const p = {
          onStop: () => {}, onError: () => {},
          play: (bar: number, tick: number) => { expect([bar, tick]).toEqual([0, 0]); calls.push({ bars: song().bars.length, first: song().tracks[0].bars[0][0][0].notes[0]?.f }); },
          stop: () => p.onStop(),
        };
        current = p; return p;
      };
      playComparison(plan, make_, () => { done++; });
      // each span plays alone, in the order of the plan, and the next one starts when the player stops
      for (let i = 0; i < plan.length; i++) { expect(calls).toHaveLength(i + 1); (current as unknown as { onStop: () => void }).onStop(); }
      expect(calls).toHaveLength(plan.length);
      expect(calls.map(c => c.bars)).toEqual(plan.map(s => s.bars[1] - s.bars[0] + 1));
      expect(done).toBe(1);
    }
  });
});
