import { describe, expect, it } from "vitest";
import * as S from "./state";
import { HistoryIo } from "./history/keep";
import { Exported } from "./history/persist";
import { serializeScore } from "./score";
import { docHistory } from "./history/session";
import { ensureIds } from "./model";
import { songOf, bt } from "./fixtures";
import { load, loadRecovered } from "./open";
import { resetTabs, tabs } from "./docs";
import { runSave, session } from "./savefile";
import { st } from "./state";
import { SourceProfile } from "./score";

const source: SourceProfile = { path: "/tmp/a.gp5", format: "gp5", version: "5.10", fingerprint: "ab".repeat(32), identity: null, readOnly: true };

describe("load", () => {
  it("opening a file that is already open in a tab brings that tab in front instead of a second copy", () => {
    resetTabs();
    const first = songOf([[[[bt(4, "6/0")]]]]);
    expect(load({ name: "a.gp5", song: first, format: "Guitar Pro 5", issues: [], source, opaque: [] }, undefined, { tab: true })).toBe(true);
    S.edit("nota", () => { st.song.title = "mio"; });
    const other = { ...source, path: "/tmp/other.gp5" };
    expect(load({ name: "o.gp5", song: songOf([[[[bt(4, "6/0")]]]]), format: "Guitar Pro 5", issues: [], source: other, opaque: [] }, undefined, { tab: true })).toBe(true);
    expect(tabs().tabs).toHaveLength(2);
    const again = songOf([[[[bt(4, "6/1")]]]]);
    expect(load({ name: "a.gp5", song: again, format: "Guitar Pro 5", issues: [], source, opaque: [] }, undefined, { tab: true })).toBe(false);
    expect(tabs().tabs).toHaveLength(2);
    expect(st.song).toBe(first);
    expect(st.song.title).toBe("mio");
    expect(st.hint).toMatch(/già aperto/);
  });
  it("reloading from disk replaces the document in its tab even though the file is open", () => {
    resetTabs();
    load({ name: "a.gp5", song: songOf([[[[bt(4, "6/0")]]]]), format: "Guitar Pro 5", issues: [], source, opaque: [] }, undefined, { tab: true });
    const fresh = songOf([[[[bt(4, "6/2")]]]]);
    expect(load({ name: "a.gp5", song: fresh, format: "Guitar Pro 5", issues: [], source, opaque: [] }, undefined, { tab: false })).toBe(true);
    expect(tabs().tabs).toHaveLength(1);
    expect(st.song).toBe(fresh);
  });
  it("leaves the last repaint with a clean document, so the tab does not keep a dot from the document before", () => {
    st.file = null;
    resetTabs();
    S.edit("nota", () => { st.song.title = "sporco"; });
    expect(st.dirty).toBe(true);
    const seen: boolean[] = [];
    S.onChange(() => void seen.push(st.dirty));
    load({ name: "a.gp5", song: songOf([[[[bt(4, "6/0")]]]]), format: "Guitar Pro 5", issues: [], source, opaque: [] }, undefined, { tab: true });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen[seen.length - 1]).toBe(false);
    S.onChange(() => {});
  });
  it("keeps the opaque blocks of a native file on the song", () => {
    const block = { source: "gp5@5.10", track: 0, bar: 0, barHash: "ab", payload: "AQ==", valid: true };
    load({ name: "b.score", song: songOf([[[[bt(4, "6/0")]]]]), format: "x", issues: [], source, opaque: [block] });
    expect(st.song.opaque).toEqual([block]);
  });
  it("keeps the source profile of the opened file", () => {
    load({ name: "a.gp5", song: songOf([[[[bt(4, "6/0")]]]]), format: "Guitar Pro 5", issues: [], source, opaque: [] });
    expect(st.file?.source).toEqual(source);
    expect(st.file?.name).toBe("a.gp5");
  });
  it("opens a native score with its identity", () => {
    const native = { ...source, path: "/tmp/b.score", format: "score", version: "1", identity: "doc-9", readOnly: false };
    load({ name: "b.score", song: songOf([[[[bt(4, "6/0")]]]]), format: "Sashimi (.score)", issues: [], source: native, opaque: [] });
    expect(st.file?.source?.identity).toBe("doc-9");
    expect(st.file?.source?.readOnly).toBe(false);
  });
});

describe("loadRecovered", () => {
  it("opens a recovered state as an untitled document that still has to be saved", () => {
    load({ name: "a.gp5", song: songOf([[[[bt(4, "6/0")]]]]), format: "x", issues: [], source, opaque: [] });
    const song = songOf([[[[bt(4, "6/0"), bt(4, "5/2")]]]]);
    song.title = "Lavoro perso";
    loadRecovered(song, []);
    expect(st.song.title).toBe("Lavoro perso");
    expect(st.file?.source).toBeNull();
    expect(st.file?.format).toBe("Recupero automatico");
    expect(st.dirty).toBe(true);
    expect(st.undo).toEqual([]);
    expect(st.song.tracks[0].id).toBeTruthy();
  });
});

describe("recovery level", () => {
  const hurt = () => load({ name: "a.gp", song: songOf([[[[bt(4, "6/0")]]]]), format: "Guitar Pro 7/8 (.gp)", issues: [], source, opaque: [], level: "recovery", damaged: [[0, 1]] });
  const io = () => {
    const saved: string[] = [], said: string[] = [];
    return { saved, said, io: {
      choosePath: async () => "/m/riparato.score",
      save: async (a: { path: string; identity: string | null }) => { saved.push(a.path); return { path: a.path, fingerprint: "33".repeat(32), identity: "nuovo" }; },
      report: (t: string) => { said.push(t); },
    } };
  };
  it("recovery_document_plans_save_as_only", async () => {
    hurt();
    expect(session.recoveryLevel).toBe(true);
    const a = io();
    await runSave("save", a.io);
    expect(a.saved).toEqual([]);
    expect(a.said).toEqual(["Salvataggio sospeso"]);
    await runSave("saveAs", a.io);
    expect(a.saved).toEqual(["/m/riparato.score"]);
  });
  it("a new file made from a recovered one is an ordinary document", async () => {
    hurt();
    await runSave("saveAs", io().io);
    expect(session.recoveryLevel).toBe(false);
  });
  it("a normal file clears the recovery level of the one before", () => {
    hurt();
    load({ name: "b.gp5", song: songOf([[[[bt(4, "6/0")]]]]), format: "x", issues: [], source, opaque: [] });
    expect(session.recoveryLevel).toBe(false);
  });
});

describe("a malformed song", () => {
  it("is refused before anything of the document in front of the user is touched", () => {
    load({ name: "a.gp5", song: songOf([[[[bt(4, "6/0")]]]]), format: "x", issues: [], source, opaque: [] });
    session.lockedReadOnly = true;
    const before = st.song;
    for (const bad of [{ title: "x" }, { title: "x", artist: "", bars: [], tracks: [{ bars: 5 }] }, { title: "x", artist: "", bars: [{}], tracks: [{ bars: [] }] }]) {
      expect(() => load({ name: "b.score", song: bad as never, format: "x", issues: [], source, opaque: [] })).toThrow();
      expect(st.song).toBe(before);
      expect(session.lockedReadOnly).toBe(true);
    }
  });
});


describe("load and the history in the file", () => {
  const native = { ...source, path: "/tmp/h.score", format: "score", version: "1", identity: "doc-h", readOnly: false };
  const music = () => { const m = songOf([[[[bt(4, "6/0")]]]]); ensureIds(m); return m; };
  const entry = (n: number, state: string | null, over: Partial<Exported> = {}): Exported => ({
    id: `git${n}`, kind: "automatic", stateHash: "", synced: false, offlinePinned: false, local: true, name: null, category: "musical", author: "Ada", at: n * 1000,
    technical: null, description: null, important: false, sessionMs: null, email: null, appId: `app-${n}`, state, ...over,
  });
  const fake = (): [HistoryIo, Parameters<HistoryIo["save"]>[0][]] => {
    const got: Parameters<HistoryIo["save"]>[0][] = [];
    return [{ save: async a => { got.push(a); return { fingerprint: "ee".repeat(32), history: a.history.map((_, i) => `g${i}`) }; } }, got];
  };

  it("a file with a history brings it back and the document is versioned", () => {
    const m = music();
    load({ name: "h.score", song: m, format: "x", issues: [], source: native, opaque: [], history: [entry(1, serializeScore(m)), entry(2, serializeScore(m), { kind: "named", name: "Gig", appId: "app-2" })] });
    const dh = docHistory();
    expect(dh.versioned).toBe(true);
    expect(dh.log.list().map(r => r.id)).toEqual(["app-2", "app-1"]);
    expect(dh.log.list()[0].title).toBe("Gig");
  });
  it("a file with no history leaves the document unversioned", () => {
    load({ name: "h.score", song: music(), format: "x", issues: [], source: native, opaque: [] });
    expect(docHistory().versioned).toBe(false);
  });
  it("a history that cannot be read stops the opening before the open document is touched", () => {
    load({ name: "a.gp5", song: music(), format: "x", issues: [], source, opaque: [] });
    const before = st.song;
    expect(() => load({ name: "h.score", song: music(), format: "x", issues: [], source: native, opaque: [], history: [entry(1, "{")] })).toThrow(/cronologia/);
    expect(st.song).toBe(before);
  });
  it("opening another document first writes the history of the one that was open, into its own file", async () => {
    const m = music(), [io, got] = fake();
    load({ name: "h.score", song: m, format: "x", issues: [], source: native, opaque: [], history: [entry(1, serializeScore(m))] });
    S.edit("x", () => { st.song.tracks[0].bars[0][0][0].notes[0].f = 4; }); S.markSaved();
    load({ name: "a.gp5", song: music(), format: "x", issues: [], source, opaque: [] }, io);
    await new Promise(r => setTimeout(r));
    expect(got).toHaveLength(1);
    expect(got[0].path).toBe("/tmp/h.score");
    expect(got[0].history).toHaveLength(2);
    expect(st.file?.source?.path).toBe("/tmp/a.gp5");
  });
  it("a document that was not versioned writes nothing when replaced", async () => {
    const [io, got] = fake();
    load({ name: "h.score", song: music(), format: "x", issues: [], source: native, opaque: [] });
    load({ name: "a.gp5", song: music(), format: "x", issues: [], source, opaque: [] }, io);
    await new Promise(r => setTimeout(r));
    expect(got).toHaveLength(0);
  });
});
