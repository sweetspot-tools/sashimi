import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song, ensureIds } from "../model";
import { Policy } from "./permissions";
import { T } from "./strings";
import { confirmKeepMyVersion, divergence, keepMyVersion, rejectAvailability } from "./remote";
import { RevisionLog } from "./revisions";

const bar = (f: number): Beat[][] => [[bt(4, `6/${f}`), bt(4, "5/2"), bt(4), bt(4)]];
const make = (): Song => { const s = songOf([Array.from({ length: 6 }, (_, i) => bar(i))]); ensureIds(s); s.bars[0].section = "Verse"; s.bars[3].section = "Chorus"; return s; };
const edit = (s: Song, b: number, f: number): Song => { const c = structuredClone(s); c.tracks[0].bars[b][0][0].notes[0].f = f; return c; };
const me = { name: "Me" };
const direct: Policy = { mode: "direct", reviewers: [] }, review: Policy = { mode: "review-required", reviewers: ["Ada"] };

/** my version, the primary state that went on from the same start, and a log that holds both starts */
const setup = () => {
  const start = make(), mine = edit(edit(start, 1, 7), 4, 3), theirs = edit(start, 2, 9);
  const log = new RevisionLog();
  log.commit(start, "auto", me, 1000);
  log.commit(mine, "auto", me, 2000);
  return { start, mine, theirs, log };
};

describe("keepMyVersion", () => {
  it("returns a preview of my version laid over the primary state and creates no revision until confirmed", () => {
    const { mine, theirs, log } = setup();
    const before = log.list().map(r => r.id);
    const { preview } = keepMyVersion(mine, theirs);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.song).toEqual(mine);
    expect(preview.base).toBe(theirs);
    expect(preview.changes.length).toBeGreaterThan(0);
    expect(log.list().map(r => r.id)).toEqual(before);
  });
  it("has nothing to keep when my version is the primary state", () => {
    const { mine } = setup();
    const { preview } = keepMyVersion(mine, structuredClone(mine));
    expect(preview.ok).toBe(false);
  });
});

describe("confirmKeepMyVersion", () => {
  it("appends a new inverse revision after a record of the primary state, and removes nothing", () => {
    const { mine, theirs, log } = setup();
    const before = log.list().map(r => r.id);
    const { preview } = keepMyVersion(mine, theirs);
    if (!preview.ok) throw new Error("preview");
    const r = confirmKeepMyVersion(preview, log, me, 3000);
    const after = log.list();
    expect(after).toHaveLength(before.length + 2);
    expect(before.every(id => after.some(x => x.id === id))).toBe(true);
    expect(after[0].id).toBe(r.id);
    expect(r.song).toEqual(mine);
    // the primary state is kept as a revision of its own, as a safety record, so nothing it held is lost
    expect(after[1]).toMatchObject({ kind: "safety" });
    expect(after[1].song).toEqual(theirs);
    expect(r.parent).toBe(after[1].id);
  });
  it("the record of the primary state is not signed with my name: the remote does not say who made it", () => {
    const { mine, theirs, log } = setup();
    const { preview } = keepMyVersion(mine, theirs);
    if (!preview.ok) throw new Error("preview");
    const r = confirmKeepMyVersion(preview, log, me, 3000);
    const safety = log.list()[1];
    expect(safety.kind).toBe("safety");
    expect(safety.author.name).not.toBe(me.name);
    expect(safety.author.name).toBe(T.remoteAuthor);
    expect(safety.author.email).toBeUndefined();
    expect(r.author).toEqual(me); // the new version is mine
  });
  it("the revision says what it changes with respect to the primary state", () => {
    const { mine, theirs, log } = setup();
    const { preview } = keepMyVersion(mine, theirs);
    if (!preview.ok) throw new Error("preview");
    const r = confirmKeepMyVersion(preview, log, me, 3000);
    expect(r.summary).toMatch(/changed/);
  });
});

describe("divergence", () => {
  it("is in sync only when the last revision known on the remote is the primary one", () => {
    expect(divergence("p1", "p1")).toBe("in-sync");
    expect(divergence("p0", "p1")).toBe("divergent");
  });
  it("nothing known on the remote yet is divergent", () => {
    expect(divergence(null, "p1")).toBe("divergent");
  });
  it("leaving local unchanged marks divergent until reconciled", () => {
    expect(divergence("p0", "p1")).toBe("divergent");
    expect(divergence("p0", "p1")).toBe("divergent");
    // reconciled: the primary state is now what the local line has confirmed
    expect(divergence("p1", "p1")).toBe("in-sync");
  });
});

describe("rejectAvailability", () => {
  it("is unavailable for a change already in the primary state, and points at Keep my version", () => {
    const r = rejectAvailability("owner", "Ada", true, direct);
    expect(r).toMatchObject({ ok: false, hint: "keep-my-version" });
    expect(!r.ok && r.why).toMatch(/Keep my version/);
  });
  it("for a change that is not in yet it is the decision on a proposal, with its permission", () => {
    expect(rejectAvailability("edit", "Ada", false, review)).toEqual({ ok: true });
    expect(rejectAvailability("edit", "Bea", false, review)).toMatchObject({ ok: false });
    expect(rejectAvailability("comment", "Ada", false, direct)).toMatchObject({ ok: false });
    expect(rejectAvailability("owner", "Bea", false, review)).toEqual({ ok: true });
  });
  it("a refusal for the role is not the Keep my version hint", () => {
    const r = rejectAvailability("view", "Ada", false, direct);
    expect(r.ok).toBe(false);
    expect("hint" in r).toBe(false);
  });
});
