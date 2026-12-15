import { describe, expect, it } from "vitest";
import { bt, plain, songOf } from "../fixtures";
import { Beat, Song, ensureIds } from "../model";
import { serializeScore } from "../score";
import { applyChanges } from "./apply";
import { Thread } from "./comments";
import { diffSongs } from "./diff";
import { ScorecPackage, buildPackage, fingerprint, minimumContext, sha256Hex } from "./package";
import { RevisionLog } from "./revisions";

const bar = (f: number): Beat[][] => [[bt(4, `6/${f}`), bt(4, "5/2"), bt(4), bt(4)]];
const make = (n = 12, tracks = 2): Song => { const s = songOf(Array.from({ length: tracks }, () => Array.from({ length: n }, (_, i) => bar(i % 10)))); ensureIds(s); return s; };
const clone = <T,>(x: T): T => structuredClone(x);
const cells = (s: Song, t = 0) => s.tracks[t].bars;
const ada = { name: "Ada", email: "ada@example.org" };
const idsOf = (s: Song) => s.bars.map(b => b.id);

describe("sha256Hex", () => {
  it("matches the published test vectors", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
    // a message that crosses the padding boundary, and a non-ASCII one, hashed as UTF-8
    expect(sha256Hex("a".repeat(1000))).toBe("41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3");
    expect(sha256Hex("è")).toBe("97c916cd94785d7b9b52ae7013c267854f275691ddaae212bc1c07f639b8a0c7");
  });
});

describe("fingerprint", () => {
  it("is the same for the same music whatever the order of the keys, and ignores comments and opaque data", () => {
    const a = make(), b = clone(a);
    expect(fingerprint(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(fingerprint(b)).toBe(fingerprint(a));
    const reordered = { artist: b.artist, tracks: b.tracks, bars: b.bars, title: b.title } as Song;
    expect(fingerprint(reordered)).toBe(fingerprint(a));
    b.comments = { threads: [] }; b.opaque = [];
    expect(fingerprint(b)).toBe(fingerprint(a));
    b.comments = { threads: [{ id: "t", anchor: { kind: "composition", revision: "r" }, comments: [{ id: "c", author: ada, at: 1, text: "hi" }], state: "open", audit: [] }] };
    expect(fingerprint(b)).toBe(fingerprint(a));
  });
  it("changes with one note", () => { const a = make(), b = clone(a); cells(b)[3][0][0].notes[0].f = 9; expect(fingerprint(b)).not.toBe(fingerprint(a)); });
});

describe("minimumContext", () => {
  it("package carries enough context to compare and play every touched bar offline", () => {
    const a = make(12, 2); a.bars[6].tempo = 90; a.bars[7].ts = [3, 4];
    cells(a)[7] = [[bt(4, "6/1"), bt(4), bt(4)]]; cells(a, 1)[7] = [[bt(4), bt(4), bt(4)]];
    ensureIds(a);
    const b = clone(a); cells(b)[5][0][0].notes[0].f = 9; cells(b, 1)[9][0][1].notes[0].f = 4; cells(b)[9][0][0].notes[0].f = 2;
    const cs = diffSongs(a, b);
    const ctx = minimumContext(a, b, cs);
    // the touched bars are there with the content of every track, and the music around them is not
    expect(idsOf(ctx)).toEqual(expect.arrayContaining([a.bars[5].id, a.bars[9].id]));
    expect(ctx.bars.length).toBeLessThan(a.bars.length);
    expect(ctx.tracks).toHaveLength(2);
    for (const t of ctx.tracks) expect(t.bars).toHaveLength(ctx.bars.length);
    // tempo and meter that govern a touched bar: the bar that set the tempo is in, and every bar keeps its meter
    expect(ctx.bars.some(x => x.tempo === 120)).toBe(true);
    expect(idsOf(ctx)).toContain(a.bars[6].id);
    expect(ctx.bars.find(x => x.id === a.bars[9].id)!.ts).toEqual([4, 4]);
    // the content is the base content, not a copy of the changed one
    const at = ctx.bars.findIndex(x => x.id === a.bars[5].id);
    expect(plain(ctx.tracks[0].bars[at])).toEqual(plain(cells(a)[5]));
    // applying the changes to the context alone works and yields the changed bars
    const r = applyChanges(ctx, cs);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const got = r.song.bars.findIndex(x => x.id === a.bars[5].id);
    expect(r.song.tracks[0].bars[got]).toEqual(cells(b)[5]);
    const got9 = r.song.bars.findIndex(x => x.id === a.bars[9].id);
    expect(r.song.tracks[1].bars[got9]).toEqual(cells(b, 1)[9]);
  });
  it("brings the whole linked section and the start of the section a touched bar sits in", () => {
    const a = make(8, 1);
    a.bars[0].section = "A"; a.bars[0].link = "L"; a.bars[4].section = "A"; a.bars[4].link = "L";
    cells(a)[4] = plain(cells(a)[0]); cells(a)[5] = plain(cells(a)[1]); cells(a)[6] = plain(cells(a)[2]); cells(a)[7] = plain(cells(a)[3]); ensureIds(a);
    const b = clone(a); cells(b)[1][0][0].notes[0].f = 9; cells(b)[5][0][0].notes[0].f = 9;
    const cs = diffSongs(a, b), ctx = minimumContext(a, b, cs);
    for (const i of [0, 1, 2, 3, 4, 5, 6, 7]) expect(idsOf(ctx)).toContain(a.bars[i].id);
    expect(applyChanges(ctx, cs).ok).toBe(true);
  });
  it("brings the first bar of an unlinked section, so the label of a touched bar is known", () => {
    const a = make(10, 1); a.bars[0].section = "A"; a.bars[4].section = "B"; a.bars[8].section = "C";
    const b = clone(a); cells(b)[6][0][0].notes[0].f = 9;
    const ctx = minimumContext(a, b, diffSongs(a, b));
    // bar 0 is in for the tempo; the sections the touched bar does not sit in are not
    expect(idsOf(ctx)).not.toContain(a.bars[8].id);
    expect(idsOf(ctx)).toEqual(expect.arrayContaining([a.bars[4].id, a.bars[6].id]));
    expect(applyChanges(ctx, diffSongs(a, b)).ok).toBe(true);
  });
  it("a block of bars moved together brings every bar of the block", () => {
    const a = make(10, 1), b = clone(a), [m1, m2] = [b.bars.splice(1, 2), b.tracks[0].bars.splice(1, 2)];
    b.bars.splice(5, 0, ...m1); b.tracks[0].bars.splice(5, 0, ...m2);
    const cs = diffSongs(a, b);
    expect(cs.some(c => c.span === 2)).toBe(true);
    const ctx = minimumContext(a, b, cs);
    expect(idsOf(ctx)).toEqual(expect.arrayContaining([a.bars[1].id, a.bars[2].id]));
  });
  it("a bar added, a bar removed, a section renamed and a title changed apply to the context", () => {
    const a = make(12, 2); a.bars[2].section = "Intro"; a.bars[8].section = "Strofa";
    const b = clone(a);
    b.title = "Nuovo";
    b.bars[8].section = "Verso";
    const gone = b.bars.splice(4, 1)[0]; b.tracks.forEach(t => t.bars.splice(4, 1));
    const nb = clone(b.bars[10]); nb.id = "nb-1"; delete nb.section;
    b.bars.splice(10, 0, nb); b.tracks.forEach((t, k) => t.bars.splice(10, 0, [[{ id: `nbt-${k}`, d: 1, notes: [{ id: `nbn-${k}`, s: 0, f: 7 }] }]]));
    const cs = diffSongs(a, b), ctx = minimumContext(a, b, cs);
    expect(idsOf(ctx)).toContain(gone.id);
    expect(idsOf(ctx)).not.toContain("nb-1");
    // the bar before the one added is there, for its tempo and meter
    expect(idsOf(ctx)).toContain(b.bars[9].id);
    const r = applyChanges(ctx, cs);
    expect(r.ok).toBe(true);
  });
  it("a track moved applies to the context alone", () => {
    const a = make(10, 3), b = { ...clone(a), tracks: [clone(a.tracks[2]), clone(a.tracks[0]), clone(a.tracks[1])] };
    cells(b, 1)[4][0][0].notes[0].f = 9;
    const cs = diffSongs(a, b), ctx = minimumContext(a, b, cs), r = applyChanges(ctx, cs);
    expect(r.ok && r.song.tracks.map(t => t.id)).toEqual(b.tracks.map(t => t.id));
  });
  it("a song with no identities travels whole: positions mean nothing in a reduced song", () => {
    const a = make(6, 1); a.bars.forEach(x => delete x.id);
    const b = clone(a); cells(b)[2][0][0].notes[0].f = 9;
    expect(minimumContext(a, b, diffSongs(a, b)).bars).toHaveLength(6);
  });
  it("does not carry comments, opaque data or the changed content", () => {
    const a = make(), b = clone(a); cells(b)[3][0][0].notes[0].f = 9; a.opaque = []; a.comments = { threads: [] };
    const ctx = minimumContext(a, b, diffSongs(a, b));
    expect(ctx.comments).toBeUndefined(); expect(ctx.opaque).toBeUndefined();
    expect(JSON.stringify(ctx)).not.toContain('"f":9');
  });
});

describe("buildPackage", () => {
  const history = (n: number) => {
    const log = new RevisionLog(), song = make(40, 3), states: Song[] = [clone(song)];
    log.commit(song, "auto", ada, 1000);
    for (let i = 1; i <= n; i++) {
      const s = clone(states[states.length - 1]);
      cells(s, i % 3)[(i * 7) % 40][0][i % 4].notes.push({ id: `x${i}`, s: i % 6, f: i % 12 });
      // a note that fills the beat does not break the rhythm: only the content changes
      states.push(s); log.commit(s, "auto", ada, 1000 + i * 60000);
    }
    return { log, states };
  };
  it("package spanning three consecutive revisions is one proposal", () => {
    const { log, states } = history(5), revs = log.list().reverse().slice(-3);
    const base = states[states.length - 4];
    const pkg = buildPackage(base, revs, [], ada, "doc-1");
    expect(pkg.revisions).toHaveLength(3);
    expect(pkg.revisions.map(r => r.id)).toEqual(revs.map(r => r.id));
    expect(pkg.changes).toEqual(diffSongs(base, revs[2].song));
    expect(pkg.base).toEqual({ revision: revs[0].parent });
    expect(pkg.identity).toBe("doc-1");
    expect(pkg.author).toEqual(ada);
    expect(pkg.context.fingerprint).toBe(fingerprint(base));
    // the proposal applies to the base it was built from, and gives the last state
    const r = applyChanges(base, pkg.changes);
    expect(r.ok && fingerprint(r.song)).toBe(fingerprint(revs[2].song));
  });
  it("the first revision of a log has no parent: the base is the fingerprint of the content", () => {
    const log = new RevisionLog(), a = make(), b = clone(a); cells(b)[0][0][0].notes[0].f = 9;
    const r = log.commit(b, "auto", ada, 5)!;
    const pkg = buildPackage(a, [r], [], ada, "doc-1");
    expect(pkg.base).toEqual({ fingerprint: fingerprint(a) });
  });
  it("revisions that are not consecutive are not one proposal", () => {
    const { log, states } = history(5), all = log.list().reverse();
    expect(() => buildPackage(states[0], [all[1], all[3]], [], ada, "doc-1")).toThrow(/consecutive/);
    expect(() => buildPackage(states[0], [], [], ada, "doc-1")).toThrow(/at least one/);
  });
  it("carries the comments it is given and nothing of the author beyond what was declared", () => {
    const { log, states } = history(2), revs = log.list().reverse().slice(-1);
    const th: Thread = { id: "th", anchor: { kind: "composition", revision: revs[0].id }, comments: [{ id: "c1", author: ada, at: 2, text: "Check this" }], state: "open", audit: [] };
    const pkg = buildPackage(states[1], revs, [th], { name: "Ada" }, "doc-1");
    expect(pkg.comments).toEqual([th]);
    expect(pkg.author).toEqual({ name: "Ada" });
    expect(Object.keys(pkg).sort()).toEqual(["author", "base", "changes", "comments", "context", "identity", "revisions"]);
  });
  it("is plain data that survives JSON, and its revisions carry no song", () => {
    const { log, states } = history(3), revs = log.list().reverse().slice(-2);
    const pkg = buildPackage(states[2], revs, [], ada, "doc-1");
    expect(JSON.parse(JSON.stringify(pkg))).toEqual(pkg);
    for (const r of pkg.revisions) expect(Object.keys(r).sort()).toEqual(["at", "author", "id", "parent", "summary"]);
  });
  it("size is recorded, not asserted", async () => {
    const { log, states } = history(200), all = log.list().reverse();
    const deflated = async (text: string) => {
      const out = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer();
      return out.byteLength;
    };
    const rows: string[] = [];
    const whole = serializeScore(states[states.length - 1]);
    rows.push(`whole song (40 bars, 3 tracks): ${whole.length} bytes, ${await deflated(whole)} deflated`);
    for (const n of [1, 3, 10, 50, 200]) {
      const revs = all.slice(-n), base = states[states.length - 1 - n];
      const pkg: ScorecPackage = buildPackage(base, revs, [], ada, "doc-1");
      const text = JSON.stringify(pkg);
      rows.push(`package of ${String(n).padStart(3)} revisions: ${pkg.changes.length} changes, ${pkg.context.song.bars.length} context bars, ${text.length} bytes, ${await deflated(text)} deflated`);
    }
    console.log(`scorec size\n${rows.join("\n")}`);
    expect(rows).toHaveLength(6);
  });
});
