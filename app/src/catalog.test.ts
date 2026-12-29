import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: { cmd: string; args?: Record<string, unknown> }[] = [];
let replies: Record<string, unknown> = {};
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
    calls.push({ cmd, args });
    const r = replies[cmd];
    if (r instanceof Error) throw r;
    return r ?? null;
  }),
}));

import { confirmParent, deletionSummary, dismissParent, dismissed, duplicateChoices, formatBytes, noteOpened, occurrenceRows, projectOccurrenceLabel, resetCatalogSession, rowsFor, shouldProposeParent, staleLabel, startCatalog, type AddResult, type DeletionReview, type DuplicateGroupView, type ItemView, type OccurrenceView, type ProjectView } from "./catalog";

const added = (parent: string | null): AddResult => ({ itemId: 1, proposeParent: parent });
const ran = () => calls.map(c => c.cmd);

beforeEach(() => {
  calls.length = 0;
  replies = {};
  resetCatalogSession();
});

describe("shouldProposeParent", () => {
  it("proposes the parent folder when it is not authorized and not dismissed", () => {
    expect(shouldProposeParent(added("/music/songs"), new Set())).toBe("/music/songs");
  });
  it("proposes nothing when the core says the folder is already covered", () => {
    expect(shouldProposeParent(added(null), new Set())).toBeNull();
  });
  it("proposes nothing for a folder the user dismissed", () => {
    expect(shouldProposeParent(added("/music/songs"), new Set(["/music/songs"]))).toBeNull();
    expect(shouldProposeParent(added("/music/other"), new Set(["/music/songs"]))).toBe("/music/other");
  });
  it("proposes nothing when there is no result", () => {
    expect(shouldProposeParent(null, new Set())).toBeNull();
  });
});

describe("opening a file", () => {
  it("adds the file and returns the parent to propose, scanning nothing", async () => {
    replies.catalog_add_individual = added("/music/songs");
    const parent = await noteOpened("/music/songs/a.score");
    expect(parent).toBe("/music/songs");
    expect(ran()).toEqual(["catalog_add_individual"]);
    expect(calls[0].args).toEqual({ path: "/music/songs/a.score" });
  });
  it("proposal_never_scans: no authorization and no scan without confirmParent", async () => {
    replies.catalog_add_individual = added("/music/songs");
    await noteOpened("/music/songs/a.score");
    await noteOpened("/music/songs/b.score");
    expect(ran()).not.toContain("catalog_scan");
    expect(ran()).not.toContain("catalog_authorize_root");
    dismissParent("/music/songs");
    await noteOpened("/music/songs/c.score");
    expect(ran()).not.toContain("catalog_scan");
    expect(ran()).not.toContain("catalog_authorize_root");
  });
  it("does not propose a folder again once it was dismissed, and says it is dismissed", async () => {
    replies.catalog_add_individual = added("/music/songs");
    dismissParent("/music/songs");
    expect(dismissed().has("/music/songs")).toBe(true);
    expect(await noteOpened("/music/songs/a.score")).toBeNull();
  });
  it("a failure of the catalog never gets in the way of opening", async () => {
    replies.catalog_add_individual = new Error("catalogo non disponibile");
    expect(await noteOpened("/music/a.score")).toBeNull();
  });
  it("adds nothing for a document that has no file", async () => {
    expect(await noteOpened(null)).toBeNull();
    expect(await noteOpened("")).toBeNull();
    expect(ran()).toEqual([]);
  });
});

describe("confirmParent", () => {
  it("authorizes the folder and only then scans it, once, with the id it got", async () => {
    replies.catalog_authorize_root = 7;
    replies.catalog_scan = { added: 3 };
    const report = await confirmParent("/music/songs");
    expect(ran()).toEqual(["catalog_authorize_root", "catalog_scan"]);
    expect(calls[0].args).toEqual({ path: "/music/songs" });
    expect(calls[1].args).toEqual({ rootId: 7 });
    expect(report).toEqual({ added: 3 });
  });
  it("does not scan when the folder could not be authorized", async () => {
    replies.catalog_authorize_root = new Error("cartella non accessibile");
    await expect(confirmParent("/nope")).rejects.toThrow("cartella non accessibile");
    expect(ran()).toEqual(["catalog_authorize_root"]);
  });
});

describe("startCatalog", () => {
  it("runs the startup work once and never scans or authorizes", async () => {
    await startCatalog();
    expect(ran()).toEqual(["catalog_startup"]);
  });
  it("swallows a failure so the application still starts", async () => {
    replies.catalog_startup = new Error("catalogo illeggibile");
    await expect(startCatalog()).resolves.toBeUndefined();
  });
});

const item = (o: Partial<ItemView> = {}): ItemView => ({ id: 1, key: "native:a", native: true, title: "Song A", subtitle: "", artist: "Band", instruments: [], tracks: 2, estimatedBytes: null, availability: "local", stale: false, updateAvailable: false, paths: [{ path: "/m/a.score", role: "primary", missing: false, modified: "clean" }], ...o });

describe("rowsFor", () => {
  it("unavailable_item_row_says_unavailable_and_stays_listed", () => {
    const rows = rowsFor([item(), item({ id: 2, key: "native:b", title: "Gone", availability: "unavailable", paths: [{ path: "/m/b.score", role: "primary", missing: true, modified: "unknown" }] })], "");
    expect(rows.map(r => r.title)).toEqual(["Song A", "Gone"]);
    const gone = rows[1];
    expect(gone.stateText).toBe("Non disponibile");
    expect(gone.stateIcon).not.toBe("");
    expect(gone.context).toContain("File non trovato");
    expect(gone.label).toContain("Non disponibile");
  });
  it("every state is text and an icon, never colour alone, and the icons differ", () => {
    const states = (["local", "offline", "remoteOnly", "unavailable"] as const).map(a => rowsFor([item({ availability: a })], "")[0]);
    expect(states.map(r => r.stateText)).toEqual(["Locale", "Offline", "Solo remoto", "Non disponibile"]);
    expect(new Set(states.map(r => r.stateIcon)).size).toBe(4);
    states.forEach(r => expect(r.label).toContain(r.stateText));
  });
  it("remote_only_row_shows_estimated_size", () => {
    const row = rowsFor([item({ availability: "remoteOnly", paths: [], estimatedBytes: 1234 })], "")[0];
    expect(row.sizeText).toBe("1,2 kB");
    expect(row.label).toContain("1,2 kB");
    expect(rowsFor([item({ availability: "remoteOnly", paths: [], estimatedBytes: null })], "")[0].sizeText).toBeNull();
    expect(rowsFor([item({ estimatedBytes: 5000 })], "")[0].sizeText).toBeNull();
  });
  it("filters by the words of the query on title, artist and state, ignoring case and accents", () => {
    const items = [item({ title: "Così" }), item({ id: 2, key: "native:b", title: "Altro", artist: "Èric", availability: "offline" })];
    expect(rowsFor(items, "COSI").map(r => r.id)).toEqual([1]);
    expect(rowsFor(items, "eric").map(r => r.id)).toEqual([2]);
    expect(rowsFor(items, "offline").map(r => r.id)).toEqual([2]);
    expect(rowsFor(items, "  ").length).toBe(2);
    expect(rowsFor(items, "nessuno").length).toBe(0);
  });
  it("says when metadata is old and when a newer revision exists", () => {
    expect(staleLabel(item({ stale: true }))).toBe("Metadati non aggiornati: l'ultimo aggiornamento non è riuscito");
    expect(staleLabel(item({ updateAvailable: true }))).toBe("Disponibile una revisione più recente");
    expect(staleLabel(item({ stale: true, updateAvailable: true }))).toContain("Metadati non aggiornati");
    expect(staleLabel(item())).toBeNull();
    const row = rowsFor([item({ stale: true })], "")[0];
    expect(row.staleText).toBe(staleLabel(item({ stale: true })));
    expect(row.label).toContain("Metadati non aggiornati");
  });
});

const group = (): DuplicateGroupView => ({ group: 3, composition: "song-1", copies: [{ path: "/a/x.score", role: "unclassified", revision: "r1", modified: "clean", mtime: 1 }, { path: "/b/x.score", role: "unclassified", revision: "r2", modified: "modified", mtime: 2 }] });

describe("duplicates", () => {
  it("duplicate_choices_are_the_five_spec_outcomes_in_order", () => {
    const c = duplicateChoices(group());
    expect(c.map(x => x.id)).toEqual(["primary", "replica", "backup", "newIdentity", "compareFirst"]);
    expect(c.map(x => x.label)).toEqual(["Copia principale", "Replica di sola lettura", "Copia di riserva non indicizzata", "Nuova identità", "Confronta prima"]);
    c.forEach(x => expect(x.hint.length).toBeGreaterThan(10));
  });
  it("a new identity says which song it came from and nothing else is sent for the others", () => {
    const c = duplicateChoices(group());
    expect(c[3].argument).toEqual({ kind: "newIdentity", provenance: "song-1" });
    expect(c.filter(x => x.id !== "newIdentity").map(x => x.argument)).toEqual([{ kind: "primary" }, { kind: "replica" }, { kind: "backup" }, { kind: "compareFirst" }]);
  });
});

const review = (o: Partial<DeletionReview> = {}): DeletionReview => ({ composition: "song-1", projects: [["p1", "Concerto", 2], ["p2", "Lezioni", 1]], namedVersions: [{ project: "p1", projectName: "Concerto", version: "v1", name: "Prima del tour" }], backupOffered: true, notice: "Le copie già scaricate dai collaboratori non possono essere richiamate.", ...o });

describe("deletionSummary", () => {
  it("deletion_summary_lists_each_project_and_named_version_and_the_no_recall_warning", () => {
    const lines = deletionSummary(review());
    expect(lines).toContain("Progetto «Concerto»: 2 occorrenze");
    expect(lines).toContain("Progetto «Lezioni»: 1 occorrenza");
    expect(lines).toContain("Versione nominata «Prima del tour» del progetto «Concerto»");
    expect(lines.some(l => l.includes("non possono essere richiamate"))).toBe(true);
    expect(lines.some(l => l.includes("occorrenza mancante"))).toBe(true);
    expect(lines.some(l => l.includes("copia di sicurezza"))).toBe(true);
  });
  it("without a backup to offer it does not say one is offered, and with nothing referencing the song it says so", () => {
    const lines = deletionSummary(review({ backupOffered: false, projects: [], namedVersions: [] }));
    expect(lines.some(l => l.includes("copia di sicurezza"))).toBe(false);
    expect(lines).toContain("Nessun progetto e nessuna versione nominata usano questo brano.");
    expect(lines.some(l => l.includes("non possono essere richiamate"))).toBe(true);
  });
});

const occ = (o: Partial<OccurrenceView> = {}): OccurrenceView => ({ id: "o1", composition: "song-1", title: null, songTitle: "Song One", notes: "", pin: "revision:r1", group: null, locked: false, offline: false, ...o });
const project = (occurrences: OccurrenceView[]): ProjectView => ({ id: "p1", name: "Concerto", profile: "Scaletta", frozen: false, versioned: false, groups: [["g1", "Primo set"], ["g2", "Bis"]], occurrences, namedVersions: [] });

describe("project occurrences", () => {
  it("the label is the contextual title, else the song title, else the identifier", () => {
    expect(projectOccurrenceLabel(occ({ title: "Intro lenta" }))).toBe("Intro lenta");
    expect(projectOccurrenceLabel(occ())).toBe("Song One");
    expect(projectOccurrenceLabel(occ({ songTitle: null }))).toBe("song-1");
    expect(projectOccurrenceLabel(occ({ title: "  " }))).toBe("Song One");
    expect(projectOccurrenceLabel(occ({ pin: "missing" }))).toBe("Song One (brano mancante)");
  });
  it("same_song_twice_gets_two_rows_with_distinct_context", () => {
    const rows = occurrenceRows(project([occ({ id: "o1", group: "g1", pin: "revision:r1", notes: "lenta" }), occ({ id: "o2", group: "g2", pin: "revision:r2", notes: "veloce" })]));
    expect(rows.map(r => r.id)).toEqual(["o1", "o2"]);
    expect(rows[0].label).toBe(rows[1].label);
    expect(rows[0].context).not.toBe(rows[1].context);
    expect(rows[0].context).toContain("Primo set");
    expect(rows[1].context).toContain("Bis");
    expect(rows[0].position).toBe(1);
    expect(rows[1].position).toBe(2);
    expect(rows[0].context).toContain("1 di 2");
    expect(rows[1].context).toContain("revisione r2");
  });
  it("the pin, the lock and the offline intention are said in words", () => {
    const r = occurrenceRows(project([occ({ pin: "unversioned:abcdef123456789", locked: true, offline: true }), occ({ id: "o2", pin: "missing" })]));
    expect(r[0].context).toContain("senza versione");
    expect(r[0].context).toContain("bloccato");
    expect(r[0].context).toContain("offline");
    expect(r[1].context).toContain("revisione mancante");
  });
});

describe("formatBytes", () => {
  it("uses decimal units with a comma and no needless zeros", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(999)).toBe("999 B");
    expect(formatBytes(1000)).toBe("1 kB");
    expect(formatBytes(1234)).toBe("1,2 kB");
    expect(formatBytes(5_000_000)).toBe("5 MB");
    expect(formatBytes(2_500_000_000)).toBe("2,5 GB");
  });
});
