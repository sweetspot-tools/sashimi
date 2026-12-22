import { beforeEach, describe, expect, it, vi } from "vitest";
import { bt, plain, songOf } from "./fixtures";
import type { Song } from "./model";
import { compareSongs } from "./lossdiff";
import type { LossReport } from "./loss";
import { DirectIo, saveDocument } from "./savedirect";
import { resetSession, session } from "./savefile";
import type { SourceProfile } from "./score";
import * as S from "./state";
import { prefs, st } from "./state";
import { resetHistory } from "./history/session";
import { docKey, recovery } from "./recoverysession";

const written: SourceProfile = { path: "/m/a.gp5", format: "gp5", version: "5.10", fingerprint: "11".repeat(32), identity: null, readOnly: false };
const opened: SourceProfile = { ...written, readOnly: true };
const native: SourceProfile = { path: "/m/b.score", format: "score", version: "1", fingerprint: "22".repeat(32), identity: "doc-1", readOnly: false };
const gp5 = { family: "gp5", version: "5.10", experimental: true };

function open(source: SourceProfile | null) {
  st.song = songOf([[[[bt(4, "6/0", {}), bt(4, "5/2")]]]]);
  st.song.tracks[0].bars[0][0][0].notes[0].accent = "heavy";
  st.song.title = "Il mio brano";
  st.undo = []; st.redo = []; st.anchor = null;
  st.file = source && { name: source.path.split("/").pop()!, format: source.format, issues: [], source: { ...source } };
  S.refresh(true); S.markSaved(); st.hint = "";
}
const edit = () => S.edit("x", () => { st.song.tracks[0].bars[0][0][1].notes[0].f++; });
const lossless = (s: Song): Song => plain(s);
const dropsAccent = (s: Song): Song => { const c = plain(s); delete c.tracks[0].bars[0][0][0].notes[0].accent; return c; };

interface Calls { candidates: [string, string][]; commits: { token: string; dest: string; expected: string | null }[]; reviews: LossReport[]; paths: [string, string][]; rows: string[][]; reports: string[]; copyReviews: number; locks: [string | null, string | null][] }
function fakeIo(over: Partial<DirectIo> = {}, reread: (s: Song) => Song = lossless): [DirectIo, Calls] {
  const calls: Calls = { candidates: [], commits: [], reviews: [], paths: [], rows: [], reports: [], copyReviews: 0, locks: [] };
  let n = 0;
  const io: DirectIo = {
    targets: async () => [gp5],
    writeCandidate: async (song, family, version) => { calls.candidates.push([family, version]); return { token: `t${++n}`, reread: reread(song), fingerprint: "aa".repeat(32), bytes: 10 }; },
    commitCandidate: async a => { calls.commits.push(a); return { path: a.dest, fingerprint: "bb".repeat(32) }; },
    choosePath: async (suggested, ext) => { calls.paths.push([suggested, ext]); return { path: `/m/new.${ext}`, added: false }; },
    review: async (r, copy) => { calls.reviews.push(r); if (copy) calls.copyReviews++; return "accept"; },
    lock: async (path, release) => { calls.locks.push([path, release ?? null]); return false; },
    choose: async rows => { calls.rows.push(rows.map(r => `${r.family} ${r.version}${r.recommended ? " *" : ""}`)); return rows.find(r => r.family === "gp5") ?? null; },
    report: (t, x) => { calls.reports.push(`${t}: ${x}`); },
    ...over,
  };
  return [io, calls];
}
const legacy = () => vi.fn(async (_op: string) => {});

beforeEach(() => { resetSession(); resetHistory(); prefs.experimentalWriters = true; });

/** A document already written once to its external target by Sashimi: Save writes straight to it. */
function activeTarget() {
  open(written);
  session.direct = { target: gp5, sourceReadOnly: false, accepted: false, verified: lossless(st.song) };
}

describe("Save to the external target of the session", () => {
  it("save_on_lossless_candidate_commits_once", async () => {
    activeTarget(); edit();
    const [io, c] = fakeIo(), old = legacy();
    await saveDocument("save", io, old);
    expect(c.candidates).toEqual([["gp5", "5.10"]]);
    expect(c.commits).toEqual([{ token: "t1", dest: "/m/a.gp5", expected: written.fingerprint }]);
    expect(c.reviews).toHaveLength(0);
    expect(c.rows).toHaveLength(0);
    expect(old).not.toHaveBeenCalled();
    expect(st.file?.source?.fingerprint).toBe("bb".repeat(32));
    expect(st.file?.source?.path).toBe("/m/a.gp5");
    expect(st.dirty).toBe(false);
  });
  it("save_on_material_loss_shows_decision_then_commits_on_accept", async () => {
    activeTarget(); edit();
    const [io, c] = fakeIo({}, dropsAccent);
    await saveDocument("save", io, legacy());
    expect(c.reviews).toHaveLength(1);
    expect(c.reviews[0].material).toBe(true);
    expect(c.reviews[0].entries.some(e => e.feature === "accent")).toBe(true);
    expect(c.commits).toHaveLength(1);
    expect(session.direct?.accepted).toBe(true);
    expect(st.dirty).toBe(false);
  });
  it("cancel_leaves_destination_untouched", async () => {
    activeTarget(); edit();
    const [io, c] = fakeIo({ review: async () => "cancel" }, dropsAccent);
    await saveDocument("save", io, legacy());
    expect(c.commits).toHaveLength(0);
    expect(st.file?.source?.fingerprint).toBe(written.fingerprint);
    expect(session.direct?.accepted).toBe(false);
    expect(st.dirty).toBe(true);
  });
  it("second_save_in_session_does_not_prompt", async () => {
    activeTarget(); edit();
    const [io, c] = fakeIo({}, dropsAccent);
    await saveDocument("save", io, legacy());
    edit();
    await saveDocument("save", io, legacy());
    expect(c.reviews).toHaveLength(1);
    expect(c.commits).toHaveLength(2);
    expect(c.commits[1].expected).toBe("bb".repeat(32));
  });
  it("dirty_flag_clears_only_after_commit", async () => {
    activeTarget(); edit();
    const [io, c] = fakeIo({ commitCandidate: async () => { throw new Error("disco pieno"); } });
    await saveDocument("save", io, legacy());
    expect(st.dirty).toBe(true);
    expect(st.file?.source?.fingerprint).toBe(written.fingerprint);
    expect(c.reports[0]).toMatch(/Il salvataggio non è riuscito: .*disco pieno/);
    expect(session.direct?.verified).not.toBeNull();
    expect(st.hint).not.toMatch(/Salvato/);
  });
  it("an edit made while the file is written stays unsaved", async () => {
    activeTarget(); edit();
    const [io] = fakeIo({ commitCandidate: async a => { edit(); return { path: a.dest, fingerprint: "bb".repeat(32) }; } });
    await saveDocument("save", io, legacy());
    expect(st.dirty).toBe(true);
    expect(st.file?.source?.fingerprint).toBe("bb".repeat(32));
  });
  it("a candidate that fails to build commits nothing and says why", async () => {
    activeTarget(); edit();
    const [io, c] = fakeIo({ writeCandidate: async () => { throw "Questo brano ha una traccia di batteria: il formato non la tiene."; } });
    await saveDocument("save", io, legacy());
    expect(c.commits).toHaveLength(0);
    expect(c.reports[0]).toMatch(/batteria/);
    expect(st.dirty).toBe(true);
  });
  it("the loss report names what the candidate dropped, and what is invalidated", async () => {
    activeTarget(); edit();
    st.song.opaque = [{ source: "gp5@5.10", track: 0, bar: 0, barHash: "x", payload: "AQ==", valid: false }];
    const [io, c] = fakeIo();
    await saveDocument("save", io, legacy());
    expect(c.reviews).toHaveLength(1);
    expect(c.reviews[0].entries.some(e => e.category === "invalidated")).toBe(true);
  });
});

describe("Save As and Save a Copy", () => {
  it("a source that is read-only goes through the chooser, writes a new file and makes it the active target", async () => {
    open(opened); edit();
    const [io, c] = fakeIo(), old = legacy();
    await saveDocument("save", io, old);
    expect(c.rows).toEqual([["score 1", "gp5 5.10"]].map(([a, b]) => [a + " *", b]));
    expect(c.paths).toEqual([["Il mio brano.gp5", "gp5"]]);
    expect(c.commits).toEqual([{ token: "t1", dest: "/m/new.gp5", expected: null }]);
    expect(old).not.toHaveBeenCalled();
    expect(st.file?.source).toMatchObject({ path: "/m/new.gp5", format: "gp5", version: "5.10", readOnly: false, fingerprint: "bb".repeat(32) });
    expect(session.direct).toMatchObject({ target: gp5, sourceReadOnly: false, accepted: false });
    expect(st.dirty).toBe(false);
    // from now on Save writes straight to it
    edit();
    await saveDocument("save", io, old);
    expect(c.rows).toHaveLength(1);
    expect(c.commits[1]).toEqual({ token: "t2", dest: "/m/new.gp5", expected: "bb".repeat(32) });
  });
  it("what was accepted in the Save As that chose the target is not asked again", async () => {
    open(opened); edit();
    const [io, c] = fakeIo({}, dropsAccent);
    await saveDocument("saveAs", io, legacy());
    expect(c.reviews).toHaveLength(1);
    expect(session.direct?.accepted).toBe(true);
    edit();
    await saveDocument("save", io, legacy());
    expect(c.reviews).toHaveLength(1);
  });
  it("declining the comparison in Save As leaves the document and the session as they were", async () => {
    open(opened); edit();
    const before = JSON.stringify(st.file);
    const [io, c] = fakeIo({ review: async () => "cancel" }, dropsAccent);
    await saveDocument("saveAs", io, legacy());
    expect(c.commits).toHaveLength(0);
    expect(JSON.stringify(st.file)).toBe(before);
    expect(session.direct?.target ?? null).toBeNull();
    expect(st.dirty).toBe(true);
  });
  it("save_copy_never_inherits_acceptance, and does not change the target, the file or the dirty state", async () => {
    activeTarget();
    const [io, c] = fakeIo({}, dropsAccent);
    await saveDocument("save", io, legacy());
    expect(session.direct?.accepted).toBe(true);
    edit();
    const fileBefore = JSON.stringify(st.file), sessionBefore = JSON.stringify(session.direct);
    await saveDocument("saveCopy", io, legacy());
    expect(c.reviews).toHaveLength(2);
    expect(c.commits.at(-1)).toEqual({ token: c.commits.at(-1)!.token, dest: "/m/new.gp5", expected: null });
    expect(JSON.stringify(st.file)).toBe(fileBefore);
    expect(JSON.stringify(session.direct)).toBe(sessionBefore);
    expect(st.dirty).toBe(true);
    expect(st.hint).toMatch(/Copia salvata in «new.gp5»/);
  });
  it("a copy with nothing material to lose is written without a question", async () => {
    activeTarget(); edit();
    const [io, c] = fakeIo();
    await saveDocument("saveCopy", io, legacy());
    expect(c.reviews).toHaveLength(0);
    expect(c.commits).toHaveLength(1);
  });
  it("choosing the native row hands over to the native flow", async () => {
    open(opened); edit();
    const [io, c] = fakeIo({ choose: async rows => rows.find(r => r.family === "score")! }), old = legacy();
    await saveDocument("saveAs", io, old);
    expect(old).toHaveBeenCalledWith("saveAs");
    expect(c.commits).toHaveLength(0);
    const copy = legacy();
    await saveDocument("saveCopy", io, copy);
    expect(copy).toHaveBeenCalledWith("saveCopy");
  });
  it("closing the chooser changes nothing", async () => {
    open(opened); edit();
    const [io, c] = fakeIo({ choose: async () => null }), old = legacy();
    await saveDocument("saveAs", io, old);
    expect(old).not.toHaveBeenCalled();
    expect(c.commits).toHaveLength(0); // the candidates built for the summaries touch no file
    expect(c.paths).toHaveLength(0);
    expect(st.dirty).toBe(true);
  });
  it("a name that gained its extension after the chooser never replaces an existing file", async () => {
    open(opened); edit();
    const [io, c] = fakeIo({ choosePath: async () => ({ path: "/m/canzone.gp5", added: true }) });
    await saveDocument("saveAs", io, legacy());
    expect(c.commits).toEqual([{ token: "t1", dest: "/m/canzone.gp5", expected: "absent" }]);
    const [io2, c2] = fakeIo({ choosePath: async () => ({ path: "/m/canzone.gp5", added: false }) });
    open(opened); edit();
    await saveDocument("saveCopy", io2, legacy());
    expect(c2.commits[0].expected).toBeNull();
  });
  it("closing the path chooser writes nothing", async () => {
    open(opened); edit();
    const [io, c] = fakeIo({ choosePath: async () => null });
    await saveDocument("saveAs", io, legacy());
    expect(c.commits).toHaveLength(0);
    expect(c.reviews).toHaveLength(0);
    expect(st.dirty).toBe(true);
  });
  it("the review's own 'save in native format' hands over to the native Save As", async () => {
    open(opened); edit();
    const [io, c] = fakeIo({ review: async () => "saveNative" }, dropsAccent), old = legacy();
    await saveDocument("saveAs", io, old);
    expect(old).toHaveBeenCalledWith("saveAs");
    expect(c.commits).toHaveLength(0);
  });
});

describe("what stays as before", () => {
  it("experimental writers are not offered without the advanced preference, and Save then takes the native flow", async () => {
    prefs.experimentalWriters = false;
    open(opened); edit();
    const [io, c] = fakeIo(), old = legacy();
    await saveDocument("save", io, old);
    expect(old).toHaveBeenCalledWith("save");
    expect(c.rows).toHaveLength(0);
    expect(c.candidates).toHaveLength(0);
    for (const op of ["saveAs", "saveCopy"] as const) { const o = legacy(); await saveDocument(op, io, o); expect(o).toHaveBeenCalledWith(op); }
  });
  it("a native document saves the native way", async () => {
    open(native); edit();
    const [io, c] = fakeIo(), old = legacy();
    await saveDocument("save", io, old);
    expect(old).toHaveBeenCalledWith("save");
    expect(c.candidates).toHaveLength(0);
  });
  it("a native document's Save As offers the external target and a pick of the native row goes the native way", async () => {
    open(native);
    const [io, c] = fakeIo({ choose: async rows => rows[0] }), old = legacy();
    await saveDocument("saveAs", io, old);
    expect(c.candidates).toHaveLength(1);
    expect(old).toHaveBeenCalledWith("saveAs");
  });
  it("a document with no file saves the native way", async () => {
    open(null);
    const old = legacy();
    await saveDocument("save", fakeIo()[0], old);
    expect(old).toHaveBeenCalledWith("save");
  });
  it("a recovery document can only be saved as a new file", async () => {
    activeTarget(); edit(); session.recoveryLevel = true;
    const [io, c] = fakeIo();
    await saveDocument("save", io, legacy());
    expect(c.candidates).toHaveLength(0);
    expect(c.reports[0]).toMatch(/Salvataggio sospeso: .*recupero/);
  });
  it("a file changed by another program suspends Save", async () => {
    activeTarget(); edit(); session.externalChanged = true;
    const [io, c] = fakeIo();
    await saveDocument("save", io, legacy());
    expect(c.candidates).toHaveLength(0);
    expect(c.reports[0]).toMatch(/Salvataggio sospeso: .*cambiato/);
  });
  it("two saves started together write once", async () => {
    activeTarget(); edit();
    const [io, c] = fakeIo();
    await Promise.all([saveDocument("save", io, legacy()), saveDocument("save", io, legacy())]);
    expect(c.commits).toHaveLength(1);
  });
  it("the loss comparison it shows is the one compareSongs gives", () => {
    open(written);
    const r = compareSongs(st.song, dropsAccent(st.song));
    expect(r.material).toBe(true);
  });

  it("a format the song cannot be written in is not offered, and with nothing else to offer the native flow takes over", async () => {
    open(opened); edit();
    const [io, c] = fakeIo({ writeCandidate: async () => { throw "Questo brano ha una traccia di batteria."; } }), old = legacy();
    await saveDocument("saveAs", io, old);
    expect(old).toHaveBeenCalledWith("saveAs");
    expect(c.rows).toHaveLength(0);
    expect(c.reports).toHaveLength(0);
  });
  it("one format that fails does not hide the one that works", async () => {
    open(opened); edit();
    const [io, c] = fakeIo({ targets: async () => [{ family: "gpx", version: "6", experimental: false }, gp5], writeCandidate: async (s, f) => { if (f === "gpx") throw "no"; return { token: "t1", reread: lossless(s), fingerprint: "aa".repeat(32), bytes: 1 }; } });
    await saveDocument("saveAs", io, legacy());
    expect(c.rows).toEqual([["score 1 *", "gp5 5.10"]]);
  });
});

describe("a document that is not the one that was saved", () => {
  const other = () => { open(null); resetHistory(); st.hint = "aperto"; };
  it("Save: the file is written and the document now showing is left alone", async () => {
    activeTarget(); edit();
    const [io] = fakeIo({ commitCandidate: async a => { other(); return { path: a.dest, fingerprint: "bb".repeat(32) }; } });
    await saveDocument("save", io, legacy());
    expect(st.hint).toBe("aperto");
    expect(st.file).toBeNull();
  });
  it("Save As: the new file does not become the active file of the other document", async () => {
    open(opened); edit();
    const [io] = fakeIo({ commitCandidate: async a => { other(); return { path: a.dest, fingerprint: "bb".repeat(32) }; } });
    await saveDocument("saveAs", io, legacy());
    expect(st.hint).toBe("aperto");
    expect(st.file).toBeNull();
  });
  it("Save a Copy says nothing about the other document", async () => {
    activeTarget();
    const [io] = fakeIo({ commitCandidate: async a => { other(); return { path: a.dest, fingerprint: "bb".repeat(32) }; } });
    await saveDocument("saveCopy", io, legacy());
    expect(st.hint).toBe("aperto");
  });
});

describe("what a verified write clears", () => {
  it("a Save As to a new file ends a recovery session and a change made outside, which were about the old file", async () => {
    open(opened); edit();
    session.recoveryLevel = true; session.externalChanged = true;
    await saveDocument("saveAs", fakeIo()[0], legacy());
    expect(session.recoveryLevel).toBe(false);
    expect(session.externalChanged).toBe(false);
  });
  it("the document's session flags are kept apart from the next document's", async () => {
    activeTarget();
    const { takeFlags, putFlags } = await import("./savefile");
    const parked = takeFlags();
    resetSession();
    expect(session.direct).toBeNull();
    putFlags(parked);
    expect(session.direct?.target).toEqual(gp5);
    putFlags({ lossAccepted: false, externalChanged: false, lockedReadOnly: false, recoveryLevel: false });
    expect(session.direct).toBeNull();
  });
  it("the recovery states follow the document: Save frees them, Save As to a new file closes the old document's", async () => {
    const saved = vi.spyOn(recovery, "saved").mockResolvedValue(undefined as never), closed = vi.spyOn(recovery, "closed").mockResolvedValue(undefined as never);
    try {
      activeTarget(); edit();
      const before = docKey();
      await saveDocument("save", fakeIo()[0], legacy());
      expect(saved).toHaveBeenCalledWith(before);
      expect(closed).not.toHaveBeenCalled();
      open(opened); edit();
      const old = docKey();
      await saveDocument("saveAs", fakeIo()[0], legacy());
      expect(docKey()).not.toBe(old);
      expect(closed).toHaveBeenCalledWith(old);
    } finally { saved.mockRestore(); closed.mockRestore(); }
  });
});

describe("the minors of the final review", () => {
  it("M1: the native button of a copy's review stays a copy, and says so", async () => {
    activeTarget();
    const [io, c] = fakeIo({ review: async (_r, copy) => { if (copy) c0.copy++; return "saveNative"; } }, dropsAccent), old = legacy(), c0 = { copy: 0 };
    await saveDocument("saveCopy", io, old);
    expect(old).toHaveBeenCalledWith("saveCopy");
    expect(old).not.toHaveBeenCalledWith("saveAs");
    expect(c0.copy).toBe(1);
    expect(c.commits).toHaveLength(0);
  });
  it("M1: the review of a Save As is not worded as a copy", async () => {
    open(opened); edit();
    const [io, c] = fakeIo({}, dropsAccent);
    await saveDocument("saveAs", io, legacy());
    expect(c.copyReviews).toBe(0);
  });
  it("M2: Save As from a native file to the external one lets the native file's lock go", async () => {
    open(native); edit();
    const [io, c] = fakeIo();
    await saveDocument("saveAs", io, legacy());
    expect(c.commits).toHaveLength(1);
    expect(c.locks).toEqual([[null, "/m/b.score"]]);
    expect(session.lockedReadOnly).toBe(false);
  });
  it("M2: a copy and a Save keep the locks as they are", async () => {
    open(native); edit();
    const [io, c] = fakeIo();
    await saveDocument("saveCopy", io, legacy());
    expect(c.locks).toEqual([]);
    activeTarget(); edit();
    await saveDocument("save", io, legacy());
    expect(c.locks).toEqual([]);
  });
  it("M3: with experimental writers off, a target chosen earlier is not written to again: Save asks for a destination", async () => {
    activeTarget(); edit();
    prefs.experimentalWriters = false;
    const [io, c] = fakeIo(), old = legacy();
    await saveDocument("save", io, old);
    expect(old).toHaveBeenCalledWith("saveAs");
    expect(c.commits).toHaveLength(0);
    expect(c.candidates).toHaveLength(0);
  });
  it("M4: a destination changed while the candidate was reviewed suspends Save until a choice is made", async () => {
    activeTarget(); edit();
    const [io, c] = fakeIo({ commitCandidate: async () => { throw "Il file è cambiato dopo l'ultima lettura: non è stato sovrascritto."; } });
    await saveDocument("save", io, legacy());
    expect(session.externalChanged).toBe(true);
    expect(c.reports[0]).toMatch(/cambiato dopo l'ultima lettura/);
    expect(st.dirty).toBe(true);
    // the next Save asks what to do instead of building another candidate
    let asked = 0;
    const [io2, c2] = fakeIo({ chooseExternal: async () => { asked++; return "reject"; }, reload: path => { c2.reports.push(`reload ${path}`); } });
    await saveDocument("save", io2, legacy());
    expect(asked).toBe(1);
    expect(c2.reports).toEqual(["reload /m/a.gp5"]);
    expect(c2.commits).toHaveLength(0);
  });
  it("M4: a failed write of anything else does not suspend Save", async () => {
    activeTarget(); edit();
    const [io] = fakeIo({ commitCandidate: async () => { throw "disco pieno"; } });
    await saveDocument("save", io, legacy());
    expect(session.externalChanged).toBe(false);
  });
  it("M4: a file found changed on disk before the candidate is built offers the choices, and a copy goes through the chooser", async () => {
    activeTarget(); edit();
    const [io, c] = fakeIo({ changed: async () => true, chooseExternal: async () => "copy" });
    await saveDocument("save", io, legacy());
    expect(c.candidates.length).toBeGreaterThan(0);
    expect(c.commits).toHaveLength(1);
    expect(c.commits[0].expected).toBeNull(); // a copy is a new file
    expect(c.commits[0].dest).toBe("/m/new.gp5");
    expect(st.file?.source?.path).toBe("/m/a.gp5"); // the active file did not change
    expect(st.dirty).toBe(true);
  });
  it("M4: without a way to choose, the suspension says why", async () => {
    activeTarget(); edit();
    const [io, c] = fakeIo({ changed: async () => true });
    await saveDocument("save", io, legacy());
    expect(c.reports[0]).toMatch(/Salvataggio sospeso: .*cambiato/);
    expect(c.commits).toHaveLength(0);
  });
});
