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

import { confirmParent, dismissParent, dismissed, noteOpened, resetCatalogSession, shouldProposeParent, startCatalog, type AddResult } from "./catalog";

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
