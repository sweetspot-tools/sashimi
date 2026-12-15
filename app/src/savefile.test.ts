import { beforeEach, describe, expect, it } from "vitest";
import { bt, songOf } from "./fixtures";
import { attachOpaque } from "./opaque";
import { SaveIo, resetSession, runSave, session } from "./savefile";
import { SourceProfile } from "./score";
import * as S from "./state";
import { st } from "./state";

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
  st.file = source && { name: source.path.split("/").pop()!, format: source.format, issues: [], source };
  S.refresh(true); S.markSaved(); st.hint = "";
}
const edit = () => S.edit("x", () => { st.song.tracks[0].bars[0][0][0].notes[0].f++; });

beforeEach(() => resetSession());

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
});
