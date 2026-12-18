import { beforeEach, describe, expect, it, vi } from "vitest";
import { bt, songOf } from "../fixtures";
import { ensureIds } from "../model";
import * as S from "../state";
import { prefs, st } from "../state";
import { beginHistory, closeHistory } from "./lifecycle";
import { docHistory, resetHistory } from "./session";

const messages: string[][] = [];
vi.mock("../dialogs", () => ({ message: (...a: string[]) => void messages.push(a), confirmDialog: () => {}, form: () => {}, h: (s: string) => s, dialogHost: () => ({}) }));

const open = () => {
  const s = songOf([[[[bt(4, "6/1"), bt(4), bt(4), bt(4)]], [[bt(4, "6/2"), bt(4), bt(4), bt(4)]]]]); ensureIds(s);
  st.song = s; st.undo = []; st.redo = []; st.anchor = null;
  S.resetExperiments(); S.refresh(true); S.markSaved();
};
const fret = (f: number, bar = 0) => S.edit("nota", () => { st.song.tracks[0].bars[bar][0][0].notes[0].f = f; });

beforeEach(() => { messages.length = 0; resetHistory(); open(); });

describe("document lifecycle", () => {
  it("opening a file with a stored history brings it back and the document is versioned", () => {
    beginHistory(1000);
    const first = docHistory().log.list()[0];
    resetHistory();
    beginHistory(2000, [{ id: first.id, author: first.author, at: first.at, kind: first.kind, song: first.song }]);
    expect(docHistory().versioned).toBe(true);
    expect(docHistory().log.list().map(r => r.id)).toEqual([first.id]);
  });
  it("opening a file without one leaves the document unversioned", () => {
    beginHistory(1000);
    expect(docHistory().versioned).toBe(false);
  });
  it("opening records the state as the first version, with the author of the preferences", () => {
    beginHistory(1000);
    const list = docHistory().log.list();
    expect(list).toHaveLength(1);
    expect(list[0].author).toEqual(prefs.author);
    expect(list[0].song.tracks[0].bars[0][0][0].notes[0].f).toBe(1);
  });
  it("closing cleanly after edits makes one revision of the original, with the session time, and a second close makes none", () => {
    beginHistory(1000);
    fret(7);
    const r = closeHistory(1000 + 90_000);
    expect(r).toMatchObject({ kind: "auto", sessionMs: 90_000 });
    expect(r!.song.tracks[0].bars[0][0][0].notes[0].f).toBe(7);
    expect(docHistory().log.list()).toHaveLength(2);
    expect(closeHistory(1000 + 100_000)).toBeNull();
  });
  it("closing a document that was not changed makes nothing", () => {
    beginHistory(0);
    expect(closeHistory(5000)).toBeNull();
    expect(docHistory().log.list()).toHaveLength(1);
  });
  it("closing records the Original, never the working view of an active alternative", () => {
    beginHistory(0);
    S.ex.exp = { groups: [{ id: "g", name: "g", active: "alt", alts: [] } as never] };
    try {
      st.song = { ...structuredClone(st.song), title: "Working view" };
      expect(closeHistory(5000)).toBeNull();
      expect(docHistory().log.list()).toHaveLength(1);
    } finally { S.ex.exp = { groups: [] }; }
  });
  it("beginning a new document replaces the history of the old one", () => {
    beginHistory(0); fret(3); closeHistory(10);
    open(); beginHistory(20);
    expect(docHistory().log.list()).toHaveLength(1);
    expect(docHistory().proposals).toEqual([]);
  });
});

describe("applying a state to the open document", () => {
  it("replaces the music as one change that undo takes back", async () => {
    const { adopt } = await import("./reviewPanel");
    beginHistory(0);
    const target = structuredClone(S.originalNow()); target.tracks[0].bars[1][0][0].notes[0].f = 9;
    expect(adopt(target, "Applica")).toBe(true);
    expect(st.song.tracks[0].bars[1][0][0].notes[0].f).toBe(9);
    expect(st.undo.at(-1)!.label).toBe("Applica");
    S.undo();
    expect(st.song.tracks[0].bars[1][0][0].notes[0].f).toBe(2);
  });
  it("the document does not share its objects with the state it received, so editing never changes a revision", async () => {
    const { adopt } = await import("./reviewPanel");
    const target = structuredClone(S.originalNow()); target.tracks[0].bars[1][0][0].notes[0].f = 9;
    const frozen = JSON.stringify(target);
    adopt(target, "Applica");
    fret(5, 1);
    expect(JSON.stringify(target)).toBe(frozen);
  });
  it("says it did not happen when the editor refused the change, here a frozen section", async () => {
    const { adopt } = await import("./reviewPanel");
    S.edit("sezione", () => { Object.assign(st.song.bars[0], { section: "A", frozen: true }); });
    const target = structuredClone(S.originalNow()); target.tracks[0].bars[0][0][0].notes[0].f = 9;
    const before = JSON.stringify(S.originalNow());
    expect(adopt(target, "Applica")).toBe(false);
    expect(JSON.stringify(S.originalNow())).toBe(before);
  });
  it("keeps the identities of what it received, so comments and later changes still find their targets", async () => {
    const { adopt } = await import("./reviewPanel");
    const target = structuredClone(S.originalNow()); target.tracks[0].bars[1][0][0].notes[0].f = 9;
    const ids = JSON.stringify([target.bars.map(b => b.id), target.tracks.map(t => t.id), target.tracks[0].bars.flat(2).map(b => [b.id, b.notes.map(n => n.id)])]);
    adopt(target, "Applica");
    const got = S.originalNow();
    expect(JSON.stringify([got.bars.map(b => b.id), got.tracks.map(t => t.id), got.tracks[0].bars.flat(2).map(b => [b.id, b.notes.map(n => n.id)])])).toBe(ids);
  });
  it("is refused while an alternative is active, with a word to the user, and changes nothing", async () => {
    const { adopt } = await import("./reviewPanel");
    S.ex.exp = { groups: [{ id: "g", name: "g", active: "alt", alts: [] } as never] };
    try {
      const before = JSON.stringify(st.song);
      expect(adopt(structuredClone(st.song), "Applica")).toBe(false);
      expect(JSON.stringify(st.song)).toBe(before);
      expect(messages).toHaveLength(1);
    } finally { S.ex.exp = { groups: [] }; }
  });
});

describe("adopt when the editor changes more than it was given", () => {
  it("takes its own entry back, and says it did not happen, when a linked section was kept in step", async () => {
    const { adopt } = await import("./reviewPanel");
    // two bars with the same music, bars 0 and 2 named alike and linked: a change to one is made to the other too
    const s = songOf([[[[bt(4, "6/1"), bt(4), bt(4), bt(4)]], [[bt(4, "6/2"), bt(4), bt(4), bt(4)]], [[bt(4, "6/1"), bt(4), bt(4), bt(4)]], [[bt(4, "6/2"), bt(4), bt(4), bt(4)]]]]);
    ensureIds(s); s.bars[0].section = "A"; s.bars[1].section = "A2"; s.bars[2].section = "A"; s.bars[3].section = "A2";
    st.song = s; st.undo = []; st.redo = []; S.resetExperiments(); S.refresh(true); S.markSaved();
    S.linkSections();
    S.edit("prima", () => { st.song.tracks[0].bars[1][0][0].notes[0].f = 5; });
    const before = st.undo.length, then = JSON.stringify(S.originalNow());
    const target = structuredClone(S.originalNow()); target.tracks[0].bars[0][0][0].notes[0].f = 9;
    const linked = S.originalNow().bars[0].link !== undefined && S.originalNow().bars[0].link === S.originalNow().bars[2].link;
    expect(linked).toBe(true);
    expect(adopt(target, "Applica")).toBe(false);
    expect(st.undo).toHaveLength(before);
    expect(JSON.stringify(S.originalNow())).toBe(then);
  });
});

describe("applying and returning keep the log and the document together", () => {
  const scenario = async () => {
    const { buildPackage } = await import("./package"), { RevisionLog } = await import("./revisions"), { decide, groupsOf, previewAccepted } = await import("./proposals");
    beginHistory(0);
    const base = structuredClone(S.originalNow()), next = structuredClone(base); next.tracks[0].bars[1][0][0].notes[0].f = 9;
    const log = new RevisionLog(); log.commit(base, "auto", { name: "Ada" }, 1); const r = log.commit(next, "auto", { name: "Ada" }, 2)!;
    const o = docHistory().receive(buildPackage(base, [r], [], { name: "Ada" }, "doc-1"), S.originalNow());
    if (!("proposal" in o)) throw new Error(o.refused);
    decide(o.proposal, groupsOf(o.proposal).map(g => g.key), "accepted");
    previewAccepted(o.proposal, S.originalNow());
    return { p: o.proposal, next };
  };
  it("applyProposal changes the document and the log together, once", async () => {
    const { applyProposal } = await import("./reviewPanel");
    const { p, next } = await scenario(), n = docHistory().log.list().length;
    expect(applyProposal(p)).toBe(true);
    expect(st.song.tracks[0].bars[1][0][0].notes[0].f).toBe(9);
    expect(docHistory().log.list()).toHaveLength(n + 1);
    expect(JSON.stringify(docHistory().log.list()[0].song)).toBe(JSON.stringify(S.originalNow()));
    expect(p.applied.size).toBe(1);
    expect(next).toBeTruthy();
  });
  it("applyProposal leaves no revision behind when the document cannot take the change", async () => {
    const { applyProposal } = await import("./reviewPanel");
    const { p } = await scenario(), n = docHistory().log.list().length, before = JSON.stringify(st.song);
    S.ex.exp = { groups: [{ id: "g", name: "g", active: "alt", alts: [] } as never] };
    try {
      expect(applyProposal(p)).toBe(false);
      expect(docHistory().log.list()).toHaveLength(n);
      expect(JSON.stringify(st.song)).toBe(before);
      expect(p.applied.size).toBe(0);
      expect(messages.length).toBeGreaterThan(0);
    } finally { S.ex.exp = { groups: [] }; }
  });
  it("applyProposal says why when it cannot start, and writes nothing", async () => {
    const { applyProposal } = await import("./reviewPanel");
    const { p } = await scenario(), n = docHistory().log.list().length;
    p.previewed = undefined;
    expect(applyProposal(p)).toBe(false);
    expect(messages[0][1]).toBe("Preview the result before applying it");
    expect(docHistory().log.list()).toHaveLength(n);
  });
  it("applyProposal writes protected recovery data of the song as it was, before the change", async () => {
    const { applyProposal } = await import("./reviewPanel"), { appRecovery } = await import("./appRecovery");
    const { p } = await scenario();
    expect(appRecovery.list()).toHaveLength(0);
    expect(applyProposal(p)).toBe(true);
    const kept = appRecovery.list();
    expect(kept).toHaveLength(1);
    expect(kept[0].song.tracks[0].bars[1][0][0].notes[0].f).toBe(2);
    expect(st.song.tracks[0].bars[1][0][0].notes[0].f).toBe(9);
  });
  it("applyProposal does not write recovery data when it cannot start", async () => {
    const { applyProposal } = await import("./reviewPanel"), { appRecovery } = await import("./appRecovery");
    const { p } = await scenario();
    p.previewed = undefined;
    expect(applyProposal(p)).toBe(false);
    expect(appRecovery.list()).toHaveLength(0);
  });
  it("applyProposal changes nothing when the recovery data cannot be written", async () => {
    const { applyProposal } = await import("./reviewPanel"), { appRecovery } = await import("./appRecovery");
    const { p } = await scenario(), n = docHistory().log.list().length, before = JSON.stringify(st.song), undo = st.undo.length;
    const spy = vi.spyOn(appRecovery, "protect").mockImplementation(() => { throw new Error("disk full"); });
    try {
      expect(applyProposal(p)).toBe(false);
      expect(JSON.stringify(st.song)).toBe(before);
      expect(st.undo).toHaveLength(undo);
      expect(docHistory().log.list()).toHaveLength(n);
      expect(p.applied.size).toBe(0);
      expect(messages[0][1]).toContain("disk full");
    } finally { spy.mockRestore(); }
  });
  it("the application stays undoable in the session", async () => {
    const { applyProposal } = await import("./reviewPanel");
    const { p } = await scenario(), undo = st.undo.length;
    expect(applyProposal(p)).toBe(true);
    expect(st.undo).toHaveLength(undo + 1);
    S.undo();
    expect(st.song.tracks[0].bars[1][0][0].notes[0].f).toBe(2);
  });
  it("opening or closing a document forgets the recovery data of the one before", async () => {
    const { applyProposal } = await import("./reviewPanel"), { appRecovery } = await import("./appRecovery");
    const { p } = await scenario();
    applyProposal(p);
    expect(appRecovery.list()).toHaveLength(1);
    closeHistory(1);
    expect(appRecovery.list()).toHaveLength(0);
    appRecovery.protect(S.originalNow(), "x");
    beginHistory(2);
    expect(appRecovery.list()).toHaveLength(0);
  });
  it("performReturn that fails after adopting takes back only its own change, never an earlier one", async () => {
    const { performReturn } = await import("./reviewPanel");
    const { planRevert } = await import("./revert");
    beginHistory(0); fret(7); fret(6, 1);
    docHistory().checkpoint(S.originalNow(), prefs.author, 5);
    // a plan whose result is the document as it is: adopting changes nothing, and the log refuses a revision that changes nothing
    const other = structuredClone(S.originalNow()); other.tracks[0].bars[0][0][0].notes[0].f = 3;
    const plan = planRevert(S.originalNow(), other, { kind: "composition" });
    if (!plan.ok) throw new Error(plan.reason);
    const same = { ...plan, song: S.originalNow() }, before = st.undo.length, n = docHistory().log.list().length;
    expect(performReturn(same)).toBe(false);
    expect(st.undo).toHaveLength(before);
    expect(docHistory().log.list().length).toBeGreaterThanOrEqual(n);
    expect(messages.length).toBeGreaterThan(0);
  });
  it("performReturn changes the document and the log together, and leaves no revision when the document refuses", async () => {
    const { performReturn } = await import("./reviewPanel");
    const { planRevert } = await import("./revert");
    beginHistory(0); fret(7); docHistory().checkpoint(S.originalNow(), prefs.author, 5);
    const first = docHistory().log.list().at(-1)!, plan = planRevert(S.originalNow(), first.song, { kind: "composition" });
    if (!plan.ok) throw new Error(plan.reason);
    const n = docHistory().log.list().length;
    S.ex.exp = { groups: [{ id: "g", name: "g", active: "alt", alts: [] } as never] };
    try { expect(performReturn(plan)).toBe(false); expect(docHistory().log.list()).toHaveLength(n); } finally { S.ex.exp = { groups: [] }; }
    expect(performReturn(plan)).toBe(true);
    expect(st.song.tracks[0].bars[0][0][0].notes[0].f).toBe(1);
    expect(docHistory().log.list().length).toBeGreaterThan(n);
    expect(JSON.stringify(docHistory().log.list()[0].song)).toBe(JSON.stringify(S.originalNow()));
  });
});

describe("the identity of the open file reaches the history", () => {
  const withIdentity = (identity: string | null) => { st.file = { name: "a.score", format: "x", issues: [], source: { path: "/m/a.score", format: "score", version: "1", fingerprint: "00".repeat(32), identity, readOnly: false } as never }; };
  it("a package sent from a saved file carries the identity the file has", async () => {
    const { sendPackage } = await import("./reviewPanel");
    withIdentity("doc-from-the-file");
    beginHistory(0); fret(7);
    const out = sendPackage();
    if (!("pkg" in out)) throw new Error(out.error);
    expect(out.pkg.identity).toBe("doc-from-the-file");
  });
  it("what changed on disk is listed with the identity of the file", async () => {
    const { receiveFromDisk } = await import("./reviewPanel");
    vi.stubGlobal("localStorage", { setItem: () => {}, getItem: () => null });
    withIdentity("doc-from-the-file");
    beginHistory(0);
    const disk = structuredClone(S.originalNow()); disk.tracks[0].bars[1][0][0].notes[0].f = 9;
    receiveFromDisk(disk);
    expect(docHistory().proposals).toHaveLength(1);
    expect(docHistory().proposals[0].pkg.identity).toBe("doc-from-the-file");
    vi.unstubAllGlobals();
  });
  it("a package of another identity is refused, and said in words", async () => {
    const { receivePackage, sendPackage } = await import("./reviewPanel");
    withIdentity("doc-from-the-file");
    beginHistory(0); fret(7);
    const out = sendPackage();
    if (!("pkg" in out)) throw new Error(out.error);
    withIdentity("another-file");
    messages.length = 0;
    const o = receivePackage({ ...out.pkg, revisions: out.pkg.revisions.map(r => ({ ...r, id: "x1" })) });
    expect("refused" in o).toBe(true);
    expect(messages[0][1]).toMatch(/another composition/);
  });
});
