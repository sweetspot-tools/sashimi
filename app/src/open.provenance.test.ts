import { describe, expect, it } from "vitest";
import * as S from "./state";
import { songOf, bt } from "./fixtures";
import { load } from "./open";
import { resetTabs } from "./docs";
import { st } from "./state";
import { session } from "./savefile";
import { SourceProfile } from "./score";

const source: SourceProfile = { path: "/tmp/a.gp5", format: "gp5", version: "5.10", fingerprint: "ab".repeat(32), identity: null, readOnly: true };

// own file: loading a document leaves the front document non-pristine, which the tab tests in open.test.ts must not inherit
describe("load keeps where a document came from", () => {
  it("keeps the provenance of an external file with the document, and the certainty of each issue", () => {
    resetTabs();
    const provenance = { adapterId: "sashimi.gp5", adapterVersion: "0.1.0", family: "gp5", version: "5.10", fingerprint: "ab".repeat(32), evidence: ["signature"], schema: 1 };
    const issues: S.Issue[] = [{ level: "missing", what: "Testo cantato", count: 1, at: [], certainty: "unknown" }];
    load({ name: "a.gp5", song: songOf([[[[bt(4, "6/0")]]]]), format: "Guitar Pro 5", issues, source: { ...source, path: "/tmp/a.gp5" }, opaque: [], provenance });
    expect(st.file?.provenance).toEqual(provenance);
    expect(st.file?.issues[0].certainty).toBe("unknown");
  });
  it("a native document has no provenance", () => {
    resetTabs();
    load({ name: "a.score", song: songOf([[[[bt(4, "6/0")]]]]), format: "Sashimi", issues: [], source: { ...source, path: "/tmp/a.score", format: "score", readOnly: false }, opaque: [] });
    expect(st.file?.provenance).toBeUndefined();
  });
  it("a recognized future version opens at the recovery level and says why", () => {
    resetTabs();
    const reason = "La versione 5.99 non è riconosciuta: il file è stato letto con cautela e si può salvare solo in un file nuovo.";
    load({ name: "f.gp5", song: songOf([[[[bt(4, "6/0")]]]]), format: "Guitar Pro 5", issues: [], source: { ...source, path: "/tmp/f.gp5" }, opaque: [], level: "recovery", recoveryReason: reason });
    expect(session.recoveryLevel).toBe(true);
    expect(st.hint).toBe(reason);
  });
  it("a damaged file still reports the damaged bars, not a reason", () => {
    resetTabs();
    load({ name: "d.gp", song: songOf([[[[bt(4, "6/0")]]]]), format: "Guitar Pro 7", issues: [], source: { ...source, path: "/tmp/d.gp" }, opaque: [], level: "recovery", damaged: [[0, 1], [0, 2]] });
    expect(st.hint).toMatch(/2 battute lasciate vuote/);
  });
  it("opaque blocks of an external file are bound to the bars as they were opened, and an edit there invalidates them", () => {
    resetTabs();
    const song = songOf([[[[bt(4, "6/0")]], [[bt(4, "6/2")]]]]);
    const blocks = [{ source: "gp5@5.10", track: 0, bar: 0, barHash: "", payload: "AQ==", valid: true }, { source: "gp5@5.10", track: 0, bar: 1, barHash: "", payload: "Ag==", valid: true }];
    load({ name: "a.gp5", song, format: "Guitar Pro 5", issues: [], source: { ...source, path: "/tmp/b.gp5" }, opaque: blocks });
    expect(st.song.opaque).toHaveLength(2);
    expect(st.song.opaque!.every(b => b.barHash !== "" && b.valid)).toBe(true);
    S.edit("nota", () => { st.song.tracks[0].bars[1][0][0].notes[0].f = 7; });
    expect(st.song.opaque!.map(b => b.valid)).toEqual([true, false]);
  });
  it("blocks already bound, as a native file brings them, keep their hash", () => {
    resetTabs();
    const song = songOf([[[[bt(4, "6/0")]]]]);
    load({ name: "a.score", song, format: "Sashimi", issues: [], source: { ...source, path: "/tmp/c.score", format: "score", readOnly: false }, opaque: [{ source: "gp5@5.10", track: 0, bar: 0, barHash: "deadbeefdeadbeef", payload: "AQ==", valid: true }] });
    expect(st.song.opaque).toEqual([{ source: "gp5@5.10", track: 0, bar: 0, barHash: "deadbeefdeadbeef", payload: "AQ==", valid: true }]);
  });
  it("a file without blocks has no opaque list", () => {
    resetTabs();
    load({ name: "a.gp5", song: songOf([[[[bt(4, "6/0")]]]]), format: "Guitar Pro 5", issues: [], source: { ...source, path: "/tmp/d.gp5" }, opaque: [] });
    expect(st.song.opaque).toBeUndefined();
  });
});
