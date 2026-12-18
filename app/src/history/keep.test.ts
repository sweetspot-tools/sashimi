import { beforeEach, describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { ensureIds } from "../model";
import { SourceProfile } from "../score";
import { SaveIo, resetSession, runSave, session } from "../savefile";
import * as S from "../state";
import { prefs, st } from "../state";
import { HistoryIo, closeAndKeep, persistHistory, persistWhenIdle } from "./keep";
import { incomingOf } from "./persist";
import { docHistory, resetHistory } from "./session";

const native: SourceProfile = { path: "/m/a.score", format: "score", version: "1", fingerprint: "11".repeat(32), identity: "doc-1", readOnly: false };
const open = (source: SourceProfile | null = { ...native }) => {
  const s = songOf([[[[bt(4, "6/1"), bt(4), bt(4), bt(4)]]]]); ensureIds(s);
  st.song = s; st.undo = []; st.redo = []; st.anchor = null;
  st.file = source && { name: "a.score", format: "Sashimi (.score)", issues: [], source };
  S.resetExperiments(); S.refresh(true); S.markSaved();
};
const flush = () => new Promise(r => setTimeout(r));
const fret = (f: number) => S.edit("nota", () => { st.song.tracks[0].bars[0][0][0].notes[0].f = f; });
const fake = (over: Partial<HistoryIo> = {}): [HistoryIo, { args: Parameters<HistoryIo["save"]>[0][] }] => {
  const c = { args: [] as Parameters<HistoryIo["save"]>[0][] };
  return [{ save: async a => { c.args.push(a); return { fingerprint: "22".repeat(32), history: a.history.map((_, i) => `git${i}`) }; }, ...over }, c];
};
/** a versioned document with three revisions */
const versioned = () => {
  open(); resetHistory(); resetSession();
  const dh = docHistory();
  dh.begin(S.originalNow(), prefs.author, 1000);
  fret(3); dh.checkpoint(S.originalNow(), prefs.author, 2000);
  fret(5); dh.checkpoint(S.originalNow(), prefs.author, 3000);
  dh.enableVersioning();
  return dh;
};

beforeEach(() => { open(); resetHistory(); resetSession(); });

describe("persistHistory", () => {
  it("writes the whole history of a versioned .score to the file it was opened from, with the fingerprint last seen", async () => {
    const dh = versioned(), [io, c] = fake();
    expect(await persistHistory(io)).toBe(true);
    expect(c.args).toHaveLength(1);
    expect(c.args[0].path).toBe("/m/a.score");
    expect(c.args[0].expected).toBe("11".repeat(32));
    expect(c.args[0].history).toEqual(incomingOf(dh.log));
    expect(c.args[0].history).toHaveLength(3);
  });
  it("remembers the fingerprint of what it wrote, so the next save does not see an outside change", async () => {
    versioned();
    const [io] = fake();
    await persistHistory(io);
    expect(st.file!.source!.fingerprint).toBe("22".repeat(32));
  });
  it("drops the revisions the file did not keep, and only those that it was sent", async () => {
    const dh = versioned(), [io] = fake({
      save: async () => {
        fret(9); dh.checkpoint(S.originalNow(), prefs.author, 4000); // made while the write was going on
        return { fingerprint: "22".repeat(32), history: [null, "g1", "g2"] };
      },
    });
    const oldest = dh.log.list()[2].id;
    await persistHistory(io);
    const ids = dh.log.list().map(r => r.id);
    expect(ids).toHaveLength(3);
    expect(ids).not.toContain(oldest);
  });
  it("does nothing for a document that is not versioned", async () => {
    versioned(); docHistory().versioned = false;
    const [io, c] = fake();
    expect(await persistHistory(io)).toBe(false);
    expect(c.args).toHaveLength(0);
  });
  it("does nothing without a file, with a file that is not a .score, or a read-only one", async () => {
    for (const source of [null, { ...native, format: "gp5", path: "/m/a.gp5" }, { ...native, readOnly: true }]) {
      versioned(); open(source);
      docHistory().enableVersioning();
      const [io, c] = fake();
      expect(await persistHistory(io)).toBe(false);
      expect(c.args).toHaveLength(0);
    }
  });
  it("does nothing while the file changed outside, is locked elsewhere or was opened for recovery", async () => {
    for (const flag of ["externalChanged", "lockedReadOnly", "recoveryLevel"] as const) {
      versioned(); session[flag] = true;
      const [io, c] = fake();
      expect(await persistHistory(io)).toBe(false);
      expect(c.args).toHaveLength(0);
      resetSession();
    }
  });
  it("a write that fails leaves the log and the fingerprint as they were, and says why", async () => {
    const dh = versioned(), [io] = fake({ save: async () => { throw "disco pieno"; } });
    await expect(persistHistory(io)).rejects.toBe("disco pieno");
    expect(dh.log.list()).toHaveLength(3);
    expect(st.file!.source!.fingerprint).toBe("11".repeat(32));
  });
  it("when another document is opened during the write, the fingerprint goes to the file that was written", async () => {
    versioned();
    const written = st.file!.source!;
    const [io] = fake({ save: async () => { open({ ...native, path: "/m/b.score", fingerprint: "33".repeat(32) }); return { fingerprint: "22".repeat(32), history: [] }; } });
    await persistHistory(io);
    expect(written.fingerprint).toBe("22".repeat(32));
    expect(st.file!.source!.fingerprint).toBe("33".repeat(32));
  });
});

describe("closeAndKeep", () => {
  it("a saved document closes with its last session as a revision, and the file gets it", async () => {
    const dh = versioned(), [io, c] = fake();
    fret(7); S.markSaved(); // changed since the last revision, and saved
    await closeAndKeep(io);
    expect(c.args).toHaveLength(1);
    expect(c.args[0].history).toHaveLength(4);
    expect(c.args[0].history[3]).toMatchObject({ kind: "automatic" });
    expect(dh.log.list()).toHaveLength(4);
  });
  it("with unsaved edits nothing is written: what the user discards never reaches the file, not even through a revision made earlier", async () => {
    const dh = versioned(), [io, c] = fake();
    fret(7);
    expect(st.dirty).toBe(true);
    await closeAndKeep(io);
    expect(c.args).toHaveLength(0);
    expect(dh.log.list()).toHaveLength(4); // the session still closes, in memory
  });
  it("an unversioned document just closes", async () => {
    open(); resetHistory(); resetSession();
    docHistory().begin(S.originalNow(), prefs.author, 1000);
    fret(7); S.markSaved();
    const [io, c] = fake();
    await closeAndKeep(io);
    expect(c.args).toHaveLength(0);
    expect(docHistory().log.list()).toHaveLength(2);
  });
  it("a write that fails does not stop the close", async () => {
    versioned();
    const [io] = fake({ save: async () => { throw "disco pieno"; } });
    await expect(closeAndKeep(io)).resolves.toBeUndefined();
  });
});

describe("history writes and saves of the music", () => {
  const gatedSave = () => {
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const seen: (string | null)[] = [];
    const io: SaveIo = {
      choosePath: async () => null, report: () => {},
      save: async a => { seen.push(a.expected); await gate; return { path: a.path, fingerprint: "44".repeat(32), identity: "doc-1", history: null }; },
    };
    return { io, release, seen };
  };
  it("a history write asked while a Save is writing waits for it and uses the fingerprint it left", async () => {
    versioned(); fret(8);
    const { io, release } = gatedSave(), [hio, c] = fake();
    const saving = runSave("save", io);
    const kept = persistHistory(hio);
    await flush();
    expect(c.args).toHaveLength(0);
    release();
    await saving; await kept;
    expect(c.args).toHaveLength(1);
    expect(c.args[0].expected).toBe("44".repeat(32));
  });
  it("a Save asked while a history write is going waits for it and uses the fingerprint it returned", async () => {
    versioned(); fret(8);
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const [hio] = fake({ save: async a => { await gate; return { fingerprint: "22".repeat(32), history: a.history.map(() => null) }; } });
    const seen: (string | null)[] = [];
    const io: SaveIo = { choosePath: async () => null, report: () => {}, save: async a => { seen.push(a.expected); return { path: a.path, fingerprint: "44".repeat(32), identity: "doc-1", history: null }; } };
    const kept = persistHistory(hio);
    const saving = runSave("save", io);
    await flush();
    expect(seen).toHaveLength(0);
    release();
    await kept; await saving;
    expect(seen).toEqual(["22".repeat(32)]);
  });
  it("a write that fails does not block the Save behind it", async () => {
    versioned();
    const [bad] = fake({ save: async () => { throw "disco pieno"; } });
    const io: SaveIo = { choosePath: async () => null, report: () => {}, save: async a => ({ path: a.path, fingerprint: "44".repeat(32), identity: "doc-1", history: null }) };
    const kept = persistHistory(bad);
    const saving = runSave("save", io);
    await expect(kept).rejects.toBe("disco pieno");
    await saving;
    expect(st.file!.source!.fingerprint).toBe("44".repeat(32));
  });
  it("when the same file is open as another source object during the write, that one gets the fingerprint too", async () => {
    versioned();
    const [io] = fake({ save: async () => { st.file!.source = { ...native }; return { fingerprint: "22".repeat(32), history: [] }; } });
    await persistHistory(io);
    expect(st.file!.source!.fingerprint).toBe("22".repeat(32));
  });
});

describe("persistWhenIdle", () => {
  const gatedSave = () => {
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const io: SaveIo = {
      choosePath: async () => null, report: () => {},
      save: async a => { await gate; return { path: a.path, fingerprint: "44".repeat(32), identity: "doc-1", history: null }; },
    };
    return { io, release };
  };
  it("waits for a Save that is running and then writes with the fingerprint that Save left", async () => {
    versioned(); fret(8);
    const { io, release } = gatedSave(), [hio, c] = fake();
    const saving = runSave("save", io);
    const kept = persistWhenIdle(hio);
    await flush();
    expect(c.args).toHaveLength(0);
    release();
    await saving; await kept;
    expect(c.args).toHaveLength(1);
    expect(c.args[0].expected).toBe("44".repeat(32));
  });
  it("two writes in a row go one after the other, the second with the fingerprint the first returned", async () => {
    versioned();
    const [hio, c] = fake();
    await Promise.all([persistWhenIdle(hio), persistWhenIdle(hio)]);
    expect(c.args.map(a => a.expected)).toEqual(["11".repeat(32), "22".repeat(32)]);
  });
  it("a write that fails does not stop the ones behind it", async () => {
    versioned();
    const [bad] = fake({ save: async () => { throw "disco pieno"; } }), [good, c] = fake();
    const first = persistWhenIdle(bad);
    const second = persistWhenIdle(good);
    await expect(first).rejects.toBe("disco pieno");
    expect(await second).toBe(true);
    expect(c.args).toHaveLength(1);
  });
});
