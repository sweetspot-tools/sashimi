import { beforeEach, describe, expect, it } from "vitest";
import { bt, songOf } from "./fixtures";
import { attachOpaque } from "./opaque";
import { SaveIo, holdLock, saving, resetSession, runSave, session } from "./savefile";
import { SourceProfile } from "./score";
import * as S from "./state";
import { st } from "./state";
import { incomingOf } from "./history/persist";
import { docHistory, resetHistory } from "./history/session";
import { prefs } from "./state";

const external: SourceProfile = { path: "/m/a.gp5", format: "gp5", version: "5.10", fingerprint: "11".repeat(32), identity: null, readOnly: true };
const native: SourceProfile = { path: "/m/b.score", format: "score", version: "1", fingerprint: "22".repeat(32), identity: "doc-1", readOnly: false };

interface Calls { chose: string[]; saved: Parameters<SaveIo["save"]>[0][]; reports: string[] }
function fakeIo(over: Partial<SaveIo> = {}, answer: string | null = "/m/new.score"): [SaveIo, Calls] {
  const calls: Calls = { chose: [], saved: [], reports: [] };
  const io: SaveIo = {
    choosePath: async s => { calls.chose.push(s); return answer; },
    save: async a => { calls.saved.push(a); return { path: a.path, fingerprint: "33".repeat(32), identity: a.identity ?? "fresh-id" }; },
    report: (t, x) => { calls.reports.push(`${t}: ${x}`); },
    ...over,
  };
  return [io, calls];
}

function open(source: SourceProfile | null) {
  st.song = songOf([[[[bt(4, "6/0")]]]]); st.song.title = "Il mio brano";
  st.undo = []; st.redo = []; st.anchor = null;
  st.file = source && { name: source.path.split("/").pop()!, format: source.format, issues: [], source: { ...source } };
  S.refresh(true); S.markSaved(); st.hint = "";
}
const edit = () => S.edit("x", () => { st.song.tracks[0].bars[0][0][0].notes[0].f++; });

beforeEach(() => { resetSession(); resetHistory(); });

describe("runSave", () => {
  it("a read-only source never gets overwritten: the first Save asks for a target", async () => {
    open(external);
    const [io, c] = fakeIo();
    await runSave("save", io);
    expect(c.chose).toEqual(["Il mio brano.score"]);
    expect(c.saved).toHaveLength(1);
    expect(c.saved[0].path).toBe("/m/new.score");
    expect(c.saved[0].path).not.toBe(external.path);
    expect(c.saved[0].expected).toBeNull();
    expect(c.saved[0].identity).toBeNull();
  });
  it("a native Save As ends the session on an external format, a native Save a Copy does not", async () => {
    open(external); edit();
    session.direct = { target: { family: "gp5", version: "5.10", experimental: true }, sourceReadOnly: false, accepted: true, verified: st.song };
    const [io] = fakeIo();
    await runSave("saveCopy", io);
    expect(session.direct).not.toBeNull();
    await runSave("saveAs", io);
    expect(session.direct).toBeNull();
  });
  it("an external file that Sashimi may write is never overwritten with native bytes by the native Save", async () => {
    open({ ...external, readOnly: false });
    const [io, c] = fakeIo();
    await runSave("save", io);
    expect(c.chose).toEqual(["Il mio brano.score"]);
    expect(c.saved.every(x => x.path !== external.path)).toBe(true);
  });
  it("Save As becomes the active file after the write", async () => {
    open(external); edit();
    expect(st.dirty).toBe(true);
    const [io] = fakeIo();
    await runSave("saveAs", io);
    expect(st.file?.source?.path).toBe("/m/new.score");
    expect(st.file?.source?.format).toBe("score");
    expect(st.file?.source?.identity).toBe("fresh-id");
    expect(st.file?.issues).toEqual([]);
    expect(st.dirty).toBe(false);
  });
  it("Save As from a native file gives the new file its own identity", async () => {
    open(native);
    const [io, c] = fakeIo();
    await runSave("saveAs", io);
    expect(c.saved[0].identity).toBeNull();
    expect(st.file?.source?.identity).toBe("fresh-id");
  });
  it("Save a Copy leaves the active document and the dirty state alone", async () => {
    open(native); edit();
    const [io, c] = fakeIo();
    await runSave("saveCopy", io);
    expect(c.saved).toHaveLength(1);
    expect(st.file?.source).toEqual(native);
    expect(st.dirty).toBe(true);
    expect(st.hint).toContain("Copia salvata");
  });
  it("Save on a native file writes to its own path, with its identity and the fingerprint last seen", async () => {
    open(native); edit();
    const [io, c] = fakeIo();
    await runSave("save", io);
    expect(c.chose).toEqual([]);
    expect(c.saved[0]).toMatchObject({ path: "/m/b.score", identity: "doc-1", expected: native.fingerprint });
    expect(st.file?.source?.fingerprint).toBe("33".repeat(32));
    expect(st.dirty).toBe(false);
  });
  it("a failed write keeps the previous profile and the dirty state, and says so", async () => {
    open(native); edit();
    const [io, c] = fakeIo({ save: async () => { throw "disco pieno"; } });
    await runSave("save", io);
    expect(st.file?.source).toEqual(native);
    expect(st.dirty).toBe(true);
    expect(c.reports.join()).toContain("disco pieno");
  });
  it("edits made while the write was running stay unsaved", async () => {
    open(native); edit();
    const [io] = fakeIo({ save: async a => { edit(); return { path: a.path, fingerprint: "44".repeat(32), identity: "doc-1" }; } });
    await runSave("save", io);
    expect(st.dirty).toBe(true);
  });
  it("a Save that ends after another document was opened does not touch that document", async () => {
    open(native); edit();
    const mine = st.file!.source!;
    const other: SourceProfile = { path: "/m/other.score", format: "score", version: "1", fingerprint: "55".repeat(32), identity: "doc-2", readOnly: false };
    const [io] = fakeIo({ save: async a => { open(other); resetHistory(); st.hint = "aperto"; return { path: a.path, fingerprint: "44".repeat(32), identity: "doc-1" }; } });
    await runSave("save", io);
    expect(st.file?.source).toEqual(other);
    expect(mine.fingerprint).toBe("44".repeat(32)); // a history write still queued for the first file starts from what was just written
    expect(st.hint).toBe("aperto");
    expect(st.dirty).toBe(false);
  });
  it("a copy that ends after another document was opened shows nothing about it", async () => {
    open(native); edit();
    const other: SourceProfile = { path: "/m/other.score", format: "score", version: "1", fingerprint: "55".repeat(32), identity: "doc-2", readOnly: false };
    const [io] = fakeIo({ save: async a => { open(other); resetHistory(); st.hint = "aperto"; return { path: a.path, fingerprint: "44".repeat(32), identity: "copy" }; } });
    await runSave("saveCopy", io);
    expect(st.hint).toBe("aperto");
  });
  it("sends the opaque blocks next to the song text, not inside it", async () => {
    open(native);
    attachOpaque(st.song, [{ source: "gp5@5.10", track: 0, bar: 0, payload: "AQ==" }]);
    S.refresh(true);
    const [io, c] = fakeIo();
    await runSave("save", io);
    expect(c.saved[0].opaque).toEqual(st.song.opaque);
    expect(c.saved[0].current).not.toContain("opaque");
  });
  it("cancelling the chooser writes nothing", async () => {
    open(null);
    const [io, c] = fakeIo({}, null);
    await runSave("save", io);
    expect(c.saved).toEqual([]);
    expect(st.file).toBeNull();
  });
  it("a name typed without the extension gets it, and a new name must not replace an existing file", async () => {
    open(null);
    const [io, c] = fakeIo({}, "/m/Senza estensione");
    await runSave("save", io);
    expect(c.saved[0].path).toBe("/m/Senza estensione.score");
    expect(c.saved[0].expected).toBe("absent");
  });
  it("a suspended save writes nothing and explains why", async () => {
    open(native);
    session.externalChanged = true;
    const [io, c] = fakeIo();
    await runSave("save", io);
    expect(c.saved).toEqual([]);
    expect(c.reports[0]).toMatch(/cambiato/);
  });
  it("a file changed on disk suspends Save and offers the four ways out", async () => {
    open(native);
    const offered: string[] = [];
    const [io, c] = fakeIo({ changed: async () => true, chooseExternal: async () => { offered.push("asked"); return "copy"; } });
    await runSave("save", io);
    expect(offered).toEqual(["asked"]);
    expect(session.externalChanged).toBe(true);
    // "copy" saves the user's version beside the file, the file itself is not touched
    expect(c.chose).toHaveLength(1);
    expect(c.saved.map(a => a.expected)).toEqual([null]);
    expect(st.file?.source?.path).toBe(native.path);
  });
  it("rejecting reloads the file from disk and leaves the session free again", async () => {
    open(native);
    const reloaded: string[] = [];
    const [io, c] = fakeIo({ changed: async () => true, chooseExternal: async () => "reject", reload: p => { reloaded.push(p); } });
    await runSave("save", io);
    expect(reloaded).toEqual([native.path]);
    expect(c.saved).toEqual([]);
  });
  it("compare opens the comparison with the file on disk, writes nothing and keeps Save suspended", async () => {
    open(native);
    const seen: string[] = [];
    const [io, c] = fakeIo({ changed: async () => true, chooseExternal: async () => "compare", compareDisk: async p => { seen.push(p); } });
    await runSave("save", io);
    expect(seen).toEqual([native.path]);
    expect(c.saved).toEqual([]);
    expect(c.reports).toEqual([]);
    expect(session.externalChanged).toBe(true);
  });
  it("merge hands the file on disk to review, writes nothing and keeps Save suspended", async () => {
    open(native);
    const seen: string[] = [];
    const [io, c] = fakeIo({ changed: async () => true, chooseExternal: async () => "merge", mergeDisk: async p => { seen.push(p); } });
    await runSave("save", io);
    expect(seen).toEqual([native.path]);
    expect(c.saved).toEqual([]);
    expect(session.externalChanged).toBe(true);
  });
  it("a failing comparison is reported and Save stays suspended", async () => {
    open(native);
    const [io, c] = fakeIo({ changed: async () => true, chooseExternal: async () => "compare", compareDisk: async () => { throw new Error("unreadable"); } });
    await runSave("save", io);
    expect(c.saved).toEqual([]);
    expect(c.reports[0]).toMatch(/unreadable/);
    expect(session.externalChanged).toBe(true);
  });
  it("compare and merge without the revision actions say so and write nothing", async () => {
    open(native);
    const [io, c] = fakeIo({ changed: async () => true, chooseExternal: async () => "compare" });
    await runSave("save", io);
    expect(c.saved).toEqual([]);
    expect(c.reports[0]).toMatch(/Non ancora disponibile/);
  });
  it("an unchanged file does not suspend Save", async () => {
    open(native); edit();
    const [io, c] = fakeIo({ changed: async () => false });
    await runSave("save", io);
    expect(session.externalChanged).toBe(false);
    expect(c.saved).toHaveLength(1);
  });
  it("saving under a new name takes the lock of the new file", async () => {
    open(external);
    const locked: string[] = [];
    const [io] = fakeIo({ lock: async p => { locked.push(p!); return false; } });
    await runSave("save", io);
    expect(locked).toEqual(["/m/new.score"]);
    expect(session.lockedReadOnly).toBe(false);
  });
  it("saving under a new name lets go of the file of before", async () => {
    open(native); edit();
    const calls: [string | null, string | null | undefined][] = [];
    const [io] = fakeIo({ lock: async (p, r) => { calls.push([p, r]); return false; } });
    await runSave("saveAs", io);
    expect(calls).toEqual([["/m/new.score", "/m/b.score"]]);
  });
  it("Save As after an outside change frees the session: the new file saves normally", async () => {
    open(native); edit();
    session.externalChanged = true;
    const [io, c] = fakeIo();
    await runSave("saveAs", io);
    expect(session.externalChanged).toBe(false);
    edit();
    await runSave("save", io);
    expect(c.saved.map(a => a.path)).toEqual(["/m/new.score", "/m/new.score"]);
  });
  it("Save As onto the file already open is a Save: identity and fingerprint are kept", async () => {
    open(native); edit();
    const [io, c] = fakeIo({}, native.path);
    await runSave("saveAs", io);
    expect(c.saved[0].identity).toBe("doc-1");
    expect(c.saved[0].expected).toBe(native.fingerprint);
  });
  it("a second Save while one is running is ignored, so auto-repeat cannot start two writes", async () => {
    open(native); edit();
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const [io, c] = fakeIo({ save: async a => { await gate; c.saved.push(a); return { path: a.path, fingerprint: "33".repeat(32), identity: "doc-1" }; } });
    const first = runSave("save", io);
    await runSave("save", io);
    release();
    await first;
    expect(c.saved).toHaveLength(1);
    // and the next Save, once the first is done, works
    edit();
    await runSave("save", fakeIo({}, null)[0]);
  });
});


describe("runSave and the history of the file", () => {
  /** a versioned document with two revisions: the first version, and a checkpoint after one edit */
  const versioned = (source: SourceProfile | null) => {
    open(source);
    const dh = docHistory();
    dh.begin(S.originalNow(), prefs.author, 1000);
    edit(); dh.checkpoint(S.originalNow(), prefs.author, 2000);
    dh.enableVersioning();
    return dh;
  };
  it("a document that does not keep its history sends none", async () => {
    open(native); edit();
    const [io, c] = fakeIo();
    await runSave("save", io);
    expect(c.saved[0].history).toBeNull();
  });
  it("a versioned document sends its revisions, oldest first, with the music", async () => {
    const dh = versioned(native); edit();
    const [io, c] = fakeIo();
    await runSave("save", io);
    expect(c.saved[0].history).toEqual(incomingOf(dh.log));
    expect(c.saved[0].history).toHaveLength(2);
  });
  it("the revisions the file dropped are dropped here too, and a revision made during the write stays", async () => {
    const dh = versioned(native); edit();
    const first = dh.log.list()[1].id;
    const [io] = fakeIo({
      save: async a => {
        S.edit("x", () => { st.song.tracks[0].bars[0][0][0].notes[0].f += 5; });
        dh.checkpoint(S.originalNow(), prefs.author, 3000);
        return { path: a.path, fingerprint: "33".repeat(32), identity: "doc-1", history: [null, "g2"] };
      },
    });
    await runSave("save", io);
    const ids = dh.log.list().map(r => r.id);
    expect(ids).not.toContain(first);
    expect(ids).toHaveLength(2);
  });
  it("Save As sends the whole history to a file of its own, with a new identity", async () => {
    const dh = versioned(native);
    const [io, c] = fakeIo();
    await runSave("saveAs", io);
    expect(c.saved[0].identity).toBeNull();
    expect(c.saved[0].history).toEqual(incomingOf(dh.log));
  });
  it("a copy carries the history but keeps this document's own log as it was", async () => {
    const dh = versioned(native);
    const [io, c] = fakeIo({ save: async a => ({ path: a.path, fingerprint: "33".repeat(32), identity: "copy-id", history: [null, null] }) });
    await runSave("saveCopy", io);
    expect(c.chose).toHaveLength(1);
    expect(dh.log.list()).toHaveLength(2);
  });
  it("a failed write leaves the log alone", async () => {
    const dh = versioned(native); edit();
    const [io] = fakeIo({ save: async () => { throw "disco pieno"; } });
    await runSave("save", io);
    expect(dh.log.list()).toHaveLength(2);
  });
});

describe("holdLock", () => {
  it("does not call the lock for a file that is not native: the locks of the other documents stay", async () => {
    const calls: unknown[][] = [];
    await holdLock(external, { lock: async (...a) => { calls.push(a); return false; } });
    expect(calls).toEqual([]);
    expect(session.lockedReadOnly).toBe(false);
  });
  it("lets go of the file of before and takes the new one", async () => {
    const calls: unknown[][] = [];
    await holdLock(native, { lock: async (...a) => { calls.push(a); return true; } }, "/m/old.score");
    expect(calls).toEqual([["/m/b.score", "/m/old.score"]]);
    expect(session.lockedReadOnly).toBe(true);
  });
  it("lets go of the file of before when the new one is not native", async () => {
    const calls: unknown[][] = [];
    await holdLock(external, { lock: async (...a) => { calls.push(a); return false; } }, "/m/old.score");
    expect(calls).toEqual([[null, "/m/old.score"]]);
  });
});

describe("while a lock is being taken", () => {
  it("counts as busy, so the document cannot be swapped under the answer", async () => {
    let release!: (v: boolean) => void;
    const pending = new Promise<boolean>(r => { release = r; });
    const held = holdLock(native, { lock: () => pending });
    expect(saving()).toBe(true);
    release(true);
    await held;
    expect(saving()).toBe(false);
    expect(session.lockedReadOnly).toBe(true);
  });
  it("is not busy any more after a lock that fails", async () => {
    await holdLock(native, { lock: async () => { throw new Error("no"); } });
    expect(saving()).toBe(false);
  });
});
