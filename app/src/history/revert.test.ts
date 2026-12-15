import { describe, expect, it } from "vitest";
import { bt, plain, songOf } from "../fixtures";
import { Beat, Song, ensureIds } from "../model";
import { validateSong } from "./apply";
import { diffSongs } from "./diff";
import { Author, RevisionLog } from "./revisions";
import { commitRevert, planRevert } from "./revert";

const bar = (f: number): Beat[][] => [[bt(4, `6/${f}`), bt(4, "5/2"), bt(4), bt(4)]];
const make = (n = 8, tracks = 2): Song => {
  const s = songOf(Array.from({ length: tracks }, () => Array.from({ length: n }, (_, i) => bar(i))));
  s.bars[0].section = "Verse"; if (n > 4) s.bars[4].section = "Chorus"; ensureIds(s); return s;
};
const clone = <T>(x: T): T => structuredClone(x);
const cells = (s: Song, t = 0) => s.tracks[t].bars;
const fret = (s: Song, b: number, f: number, t = 0): Song => { const c = clone(s); cells(c, t)[b][0][0].notes[0].f = f; return c; };
const me: Author = { name: "Me" };
const ok = <T extends { ok: boolean }>(p: T) => { if (!p.ok) throw new Error(JSON.stringify(p)); return p as Extract<T, { ok: true }>; };

describe("planRevert", () => {
  it("a bar range restores the earlier notes and nothing outside it", () => {
    const e = make(), c = fret(fret(e, 2, 9), 6, 7);
    const p = ok(planRevert(c, e, { kind: "bars", from: 2, to: 3 }));
    expect(cells(p.song)[2][0][0].notes[0].f).toBe(cells(e)[2][0][0].notes[0].f);
    expect(cells(p.song)[6][0][0].notes[0].f).toBe(7);
    expect(p.added).toEqual([]); expect(p.changes).toHaveLength(1);
  });
  it("the composition, a section, a track set and one change are selections", () => {
    const e = make(), c = fret(fret(fret(e, 1, 9), 5, 8), 6, 4, 1);
    expect(plain(ok(planRevert(c, e, { kind: "composition" })).song)).toEqual(plain(e));
    const verse = ok(planRevert(c, e, { kind: "section", name: "Verse" }));
    expect(cells(verse.song)[1][0][0].notes[0].f).toBe(cells(e)[1][0][0].notes[0].f); expect(cells(verse.song)[5][0][0].notes[0].f).toBe(8);
    const t1 = ok(planRevert(c, e, { kind: "tracks", tracks: [1] }));
    expect(cells(t1.song, 1)[6][0][0].notes[0].f).toBe(cells(e, 1)[6][0][0].notes[0].f); expect(cells(t1.song)[1][0][0].notes[0].f).toBe(9);
    const one = diffSongs(c, e).find(x => x.bar === 5)!;
    const only = ok(planRevert(c, e, { kind: "change", id: one.id }));
    expect(only.changes.map(x => x.id)).toEqual([one.id]); expect(cells(only.song)[1][0][0].notes[0].f).toBe(9);
  });
  it("a track moved since is put back by selecting that track, or the whole composition", () => {
    const e = make(8, 3), c = clone(e); c.tracks = [c.tracks[2], c.tracks[0], c.tracks[1]];
    const back = ok(planRevert(c, e, { kind: "tracks", tracks: [2] }));
    expect(back.song.tracks.map(t => t.id)).toEqual(e.tracks.map(t => t.id));
    expect(plain(ok(planRevert(c, e, { kind: "composition" })).song)).toEqual(plain(e));
  });
  it("a selection with nothing in it, or a change that is not in the difference, is refused", () => {
    const e = make(), c = fret(e, 2, 9);
    expect(planRevert(c, e, { kind: "bars", from: 6, to: 7 })).toMatchObject({ ok: false, blockedBy: [] });
    expect(planRevert(c, e, { kind: "change", id: "nope" })).toMatchObject({ ok: false, blockedBy: [] });
    expect(planRevert(e, e, { kind: "composition" })).toMatchObject({ ok: false });
  });
  it("restoring a track whose measure was later deleted expands to re-adding the measure and says so", () => {
    const e = make(4, 2), c = clone(e);
    c.tracks.pop(); c.bars.splice(2, 1); c.tracks[0].bars.splice(2, 1);
    const was = JSON.stringify(c), p = ok(planRevert(c, e, { kind: "tracks", tracks: [1] }));
    expect(p.added.map(x => `${x.kind}:${x.scope}`)).toEqual(["add:bar"]);
    expect(p.changes.map(x => `${x.kind}:${x.scope}`).sort()).toEqual(["add:bar", "add:track"]);
    expect(p.song.bars).toHaveLength(4); expect(p.song.tracks).toHaveLength(2); expect(validateSong(p.song)).toEqual([]);
    expect(JSON.stringify(c)).toBe(was);
  });
  it("restoring half of a rhythm change expands to the other half", () => {
    const e = make(), c = clone(e), v = cells(c)[1][0];
    v[1].d = 8; v.splice(2, 0, { id: "nb", d: 8, notes: [] });
    const gone = diffSongs(c, e).find(x => x.kind === "remove" && x.scope === "beat")!;
    const p = ok(planRevert(c, e, { kind: "change", id: gone.id }));
    expect(p.added.map(x => x.field)).toEqual(["d"]);
    expect(plain(p.song)).toEqual(plain(e));
  });
  it("a restore that would leave a voice with the wrong duration is refused whole and the song is untouched", () => {
    const e = make(), old = clone(e); cells(old)[1][0].pop(); // lo stato precedente aveva una battuta incompleta
    const c = clone(e), was = JSON.stringify(c);
    const r = planRevert(c, old, { kind: "bars", from: 1, to: 1 });
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.blockedBy.length).toBeGreaterThan(0);
    expect(!r.ok && r.reason).toMatch(/fill the bar/);
    expect(JSON.stringify(c)).toBe(was);
  });
  describe("linked sections", () => {
    const linked = () => {
      const e = make(4, 1); e.bars[0].section = "A"; e.bars[0].link = "L"; e.bars[2].section = "A"; e.bars[2].link = "L";
      cells(e)[2] = plain(cells(e)[0]); cells(e)[3] = plain(cells(e)[1]); ensureIds(e);
      return e;
    };
    it("reverting one occurrence reverts all of them, and says which were added", () => {
      const e = linked(), c = clone(e); cells(c)[0][0][0].notes[0].f = 11; cells(c)[2][0][0].notes[0].f = 11;
      const p = ok(planRevert(c, e, { kind: "bars", from: 0, to: 1 }));
      expect(p.changes).toHaveLength(2); expect(p.added).toHaveLength(1); expect(p.added[0].bar).toBe(2);
      expect(plain(p.song)).toEqual(plain(e));
    });
    it("is refused when the other occurrence cannot follow, never applied to one only", () => {
      const c = linked(), e = clone(c), was = JSON.stringify(c);
      cells(e)[2][0][0].notes[0].f = 3; // lo stato precedente aveva le occorrenze diverse
      const r = planRevert(c, e, { kind: "bars", from: 2, to: 2 });
      expect(r).toMatchObject({ ok: false });
      expect(JSON.stringify(c)).toBe(was);
    });
  });
});

describe("commitRevert", () => {
  const author = me;
  it("adds one revision and removes none", () => {
    const e = make(), c = fret(e, 2, 9), log = new RevisionLog();
    const r1 = log.commit(e, "auto", author, 1000)!, r2 = log.commit(c, "auto", author, 2000)!;
    const p = ok(planRevert(r2.song, r1.song, { kind: "bars", from: 2, to: 2 }));
    const r3 = commitRevert(log, p, author, 3000);
    const list = log.list();
    expect(list.map(r => r.id)).toEqual([r3.id, r2.id, r1.id]);
    expect(r3.parent).toBe(r2.id); expect(r3.kind).toBe("auto");
    expect(diffSongs(r3.song, r1.song)).toEqual([]);
    expect(r2.song).toBe(c);
  });
  it("commits a safety revision of the current state first when the log head is behind", () => {
    const e = make(), head = fret(e, 2, 9), working = fret(head, 5, 3), log = new RevisionLog();
    const r1 = log.commit(e, "auto", author, 1000)!; log.commit(head, "auto", author, 2000);
    const p = ok(planRevert(working, r1.song, { kind: "bars", from: 2, to: 2 }));
    const r = commitRevert(log, p, author, 3000), kinds = log.list().map(x => x.kind);
    expect(kinds).toEqual(["auto", "safety", "auto", "auto"]);
    const safety = log.list()[1];
    expect(diffSongs(safety.song, working)).toEqual([]);
    expect(r.parent).toBe(safety.id);
  });
  it("does not commit a safety revision when the head is already the current state", () => {
    const e = make(), c = fret(e, 2, 9), log = new RevisionLog();
    const r1 = log.commit(e, "auto", author, 1000)!; log.commit(c, "auto", author, 2000);
    commitRevert(log, ok(planRevert(c, r1.song, { kind: "composition" })), author, 3000);
    expect(log.list().map(x => x.kind)).toEqual(["auto", "auto", "auto"]);
  });
  it("a plan that fails commits nothing", () => {
    const e = make(), c = fret(e, 2, 9), log = new RevisionLog(); log.commit(c, "auto", author, 1000);
    const r = planRevert(c, e, { kind: "bars", from: 7, to: 7 });
    expect(r.ok).toBe(false); expect(log.list()).toHaveLength(1);
  });
});
