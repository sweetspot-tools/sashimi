import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song, ensureIds } from "../model";
import { diskProposal, receiveDisk } from "./disk";
import { decide, groupsOf, previewAccepted } from "./proposals";
import { Session } from "./session";

const bar = (f: number): Beat[][] => [[bt(4, `6/${f}`), bt(4, "5/2"), bt(4), bt(4)]];
const make = (): Song => { const s = songOf([Array.from({ length: 10 }, (_, i) => bar(i))]); ensureIds(s); s.title = "Etude"; s.artist = "Ada"; return s; };
const edit = (s: Song, b: number, f: number): Song => { const c = structuredClone(s); c.tracks[0].bars[b][0][0].notes[0].f = f; return c; };

describe("diskProposal", () => {
  it("turns the file found on disk into one package of changes over what was opened, with an author that says where it comes from", () => {
    const base = make(), disk = edit(base, 6, 9);
    const pkg = diskProposal(base, disk, 5);
    expect(pkg.revisions).toHaveLength(1);
    expect(pkg.author.name).toBe("Version found on disk");
    expect(pkg.changes).toHaveLength(1);
    expect(pkg.changes[0]).toMatchObject({ scope: "note" });
    expect(pkg.context.fingerprint).toBeTruthy();
  });
  it("opens beside work done meanwhile: the disk change and the local one both end up in the song", () => {
    const base = make(), disk = edit(base, 6, 9), mine = edit(base, 2, 7);
    const s = new Session();
    s.begin(base, { name: "Me" }, 0);
    const pkg = diskProposal(base, disk, 5), o = s.receive(pkg, mine);
    if (!("proposal" in o)) throw new Error(o.refused);
    expect(o.mode).toBe("diverged");
    expect(o.unmappable).toEqual([]);
    decide(o.proposal, groupsOf(o.proposal).map(g => g.key), "accepted");
    const r = previewAccepted(o.proposal, mine);
    if (!r.ok) throw new Error(r.detail);
    expect(r.song.tracks[0].bars[2][0][0].notes[0].f).toBe(7);
    expect(r.song.tracks[0].bars[6][0][0].notes[0].f).toBe(9);
  });
  it("a disk change to the same note as the local one is stale, so it can only be rejected", () => {
    const base = make(), disk = edit(base, 6, 9), mine = edit(base, 6, 7);
    const s = new Session();
    s.begin(base, { name: "Me" }, 0);
    const o = s.receive(diskProposal(base, disk, 5), mine);
    if (!("proposal" in o)) throw new Error(o.refused);
    expect(o.mode).toBe("diverged");
    // the same value changed on both sides is never written over the local one: it is listed as a conflict and can only be rejected
    expect(groupsOf(o.proposal)).toHaveLength(1);
    expect(o.unmappable).toEqual([groupsOf(o.proposal)[0].key]);
    expect(o.proposal.stale.get(o.unmappable[0])).toMatch(/not as it was/);
    expect(() => decide(o.proposal, o.unmappable, "accepted")).toThrow(/stale/);
  });
  it("a disk file equal to what was opened has nothing to propose", () => {
    const base = make();
    expect(() => diskProposal(base, structuredClone(base), 5)).toThrow(/same/i);
  });
  it("receiveDisk lists the proposal even when the local title changed after opening, because the file on disk is this very document", () => {
    const base = make(), disk = edit(base, 6, 9), mine = edit(base, 2, 7); mine.title = "Etude, take 2";
    const s = new Session();
    s.begin(base, { name: "Me" }, 0);
    const o = receiveDisk(s, base, disk, mine, 5);
    expect("proposal" in o).toBe(true);
    expect(s.proposals).toHaveLength(1);
    expect(s.identity).toBeTruthy();
  });
  it("receiveDisk uses the identity of the file when it has one", () => {
    const base = make(), disk = edit(base, 6, 9), s = new Session();
    s.begin(base, { name: "Me" }, 0);
    const o = receiveDisk(s, base, disk, base, 5, "doc-from-the-file");
    if (!("proposal" in o)) throw new Error("refused");
    expect(o.proposal.pkg.identity).toBe("doc-from-the-file");
    expect(s.identity).toBeUndefined();
  });
  it("receiveDisk keeps the identity the document already has", () => {
    const base = make(), disk = edit(base, 6, 9);
    const s = new Session();
    s.begin(base, { name: "Me" }, 0); s.identity = "doc-7";
    const o = receiveDisk(s, base, disk, base, 5);
    if (!("proposal" in o)) throw new Error("refused");
    expect(o.proposal.pkg.identity).toBe("doc-7");
  });
  it("receiveDisk of a file equal to what was opened says so and lists nothing", () => {
    const base = make(), s = new Session();
    s.begin(base, { name: "Me" }, 0);
    expect(receiveDisk(s, base, structuredClone(base), base, 5)).toEqual({ refused: "There are no changes to send yet." });
    expect(s.proposals).toEqual([]);
  });
});
