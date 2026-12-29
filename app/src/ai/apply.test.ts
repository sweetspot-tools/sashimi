import { describe, expect, it } from "vitest";
import { Song, emptySong, ensureIds, midiOf, newTrack } from "../model";
import { EditPort, apply, plan } from "./apply";
import { buildPreview, Preview } from "./preview";
import { Candidate, NoteSpec, Op } from "./proposal";

const q = (...pitches: number[]): NoteSpec => ({ d: 4, pitches });
const bar = (p: number): NoteSpec[] => [q(p), q(p), q(p), q(p)];
const fixture = (): Song => {
  const s = emptySong();
  while (s.bars.length < 8) s.bars.push({ ts: [4, 4], key: 0 });
  s.tracks = [newTrack("electric", "Chitarra", 8, "#000"), newTrack("drums", "Batteria", 8, "#000")];
  s.tracks[0].bars[2] = [[{ d: 1, notes: [{ s: 0, f: 0 }] }]];
  ensureIds(s);
  return s;
};
const FIX = fixture();
const song = (): Song => structuredClone(FIX);
const refs = { T1: 0, T2: 1 };
const add: Op = { op: "addTrack", id: "bass1", kind: "bass", name: "Basso essenziale" };
const bassNotes: Op = { op: "setBars", track: "bass1", from: 2, to: 3, bars: [bar(40), bar(38)] };
const guitarNotes: Op = { op: "setBars", track: "T1", from: 2, to: 3, bars: [[q(64), q(64), q(64), q(64)], bar(67)] };
const cand: Candidate = { name: "Arrangiamento", ops: [add, bassNotes, guitarNotes] };
const preview = (base = song()): Preview => buildPreview(base, cand, refs, "Basso essenziale");
const ids = (p: Preview, re: RegExp) => p.changes.filter(c => re.test(c.label)).map(c => c.id);

/** Un'editor finto: applica `fn` a una copia del brano e registra le chiamate. */
function port(current: Song, ok = true): EditPort & { calls: string[]; song: Song } {
  const o = { calls: [] as string[], song: current, edit(label: string, fn: (s: Song) => void) { o.calls.push(label); if (ok) fn(o.song); return ok ? { ok: true } : { ok: false, why: "bloccata" }; }, snapshotNow: () => structuredClone(o.song) };
  return o;
}

describe("apply", () => {
  it("clean apply is one undoable edit labelled with the preview name", () => {
    const p = preview(), pt = port(song());
    const r = apply(p, ids(p, /./), pt, { expansions: false });
    expect(r).toEqual({ applied: true });
    expect(pt.calls).toHaveLength(1);
    expect(pt.calls[0]).toContain("Basso essenziale");
  });
  it("apply with new track and notes is atomic", () => {
    const p = preview(), pt = port(song());
    apply(p, ids(p, /Note su «Basso/), pt, { expansions: false });
    expect(pt.song.tracks).toHaveLength(3);
    const bass = pt.song.tracks[2];
    expect(bass.name).toBe("Basso essenziale");
    expect(bass.bars).toHaveLength(pt.song.bars.length);
    expect(midiOf(bass, bass.bars[2][0][0].notes[0])).toBe(40);
    expect(bass.bars[0]).toEqual([[]]);
    expect(pt.song.tracks[0]).toEqual(song().tracks[0].id ? pt.song.tracks[0] : undefined);
  });
  it("a refused edit leaves neither the track nor the notes, and says why", () => {
    const p = preview(), pt = port(song(), false);
    const r = apply(p, ids(p, /Note su «Basso/), pt, { expansions: false });
    expect(r).toMatchObject({ applied: false, reason: "rejected", message: "bloccata" });
    expect(pt.song.tracks).toHaveLength(2);
  });
  it("only the picked changes are written", () => {
    const p = preview(), pt = port(song());
    apply(p, ids(p, /Note su «Basso/), pt, { expansions: false });
    expect(pt.song.tracks[0].bars[3]).toEqual(song().tracks[0].bars[3]);
    expect(pt.song.tracks[0].bars[2]).toEqual(song().tracks[0].bars[2]);
  });
  it("applying nothing is not an apply", () => {
    const p = preview(), pt = port(song());
    expect(apply(p, [], pt, { expansions: false })).toMatchObject({ applied: false });
    expect(pt.calls).toEqual([]);
  });
});

describe("three-way conflicts", () => {
  it("no conflict where current equals base and proposal differs", () => {
    const p = preview();
    expect(plan(p, ids(p, /./), song()).conflicts).toEqual([]);
  });
  it("conflict when target bar changed since base", () => {
    const p = preview(), cur = song();
    cur.tracks[0].bars[3] = [[{ d: 1, notes: [{ s: 2, f: 7 }] }]];
    const pt = port(cur), before = JSON.stringify(cur);
    const r = apply(p, ids(p, /«Chitarra»/), pt, { expansions: false });
    expect(r).toMatchObject({ applied: false, reason: "conflict" });
    expect(r.conflicts).toEqual([{ track: "T1", bar: 3, kind: "changed-since-base" }]);
    expect(pt.calls).toEqual([]);
    expect(JSON.stringify(pt.song)).toBe(before);
  });
  it("a change in a bar the picked changes do not write is not a conflict", () => {
    const p = preview(), cur = song();
    cur.tracks[0].bars[6] = [[{ d: 1, notes: [{ s: 2, f: 7 }] }]];
    expect(plan(p, ids(p, /./), cur).conflicts).toEqual([]);
  });
  it("a change in a track the picked changes do not write is not a conflict", () => {
    const p = preview(), cur = song();
    cur.tracks[0].bars[3] = [[{ d: 1, notes: [{ s: 2, f: 7 }] }]];
    expect(plan(p, ids(p, /Note su «Basso/), cur).conflicts).toEqual([]);
  });
  it("conflict when target bar removed", () => {
    const p = preview(), cur = song();
    cur.bars.splice(2, 2); cur.tracks.forEach(t => t.bars.splice(2, 2));
    const r = plan(p, ids(p, /./), cur);
    expect(r.conflicts.map(c => c.kind)).toContain("removed");
    expect([...new Set(r.conflicts.filter(c => c.kind === "removed").map(c => c.bar))].sort()).toEqual([2, 3]);
  });
  it("conflict when the bar is removed even without identities, when the song is shorter", () => {
    const base = song();
    for (const b of base.bars) delete b.id;
    const p = buildPreview(base, { name: "x", ops: [{ op: "setBars", track: "T1", from: 6, to: 7, bars: [bar(64), bar(64)] }] }, refs, "x");
    const cur = structuredClone(base); cur.bars.length = 5; cur.tracks.forEach(t => { t.bars.length = 5; });
    expect(plan(p, p.changes.map(c => c.id), cur).conflicts.map(c => c.kind)).toEqual(["removed", "removed"]);
  });
  it("bars inserted before the target do not move the target: the bar is found by identity", () => {
    const p = preview(), cur = song();
    cur.bars.splice(0, 0, { ts: [4, 4], key: 0, id: "new" }); cur.tracks.forEach(t => t.bars.splice(0, 0, [[]]));
    const pt = port(cur);
    expect(apply(p, ids(p, /«Chitarra»/), pt, { expansions: false })).toEqual({ applied: true });
    expect(midiOf(pt.song.tracks[0], pt.song.tracks[0].bars[4][0][0].notes[0])).toBe(67);
    expect(midiOf(pt.song.tracks[0], pt.song.tracks[0].bars[3][0][0].notes[0])).toBe(64);
  });
  it("a new track covers every bar of the song as it is now, not as it was", () => {
    const p = preview(), cur = song();
    cur.bars.push({ ts: [4, 4], key: 0, id: "extra" }); cur.tracks.forEach(t => t.bars.push([[]]));
    const pt = port(cur);
    apply(p, ids(p, /Note su «Basso/), pt, { expansions: false });
    expect(pt.song.tracks[2].bars).toHaveLength(9);
  });
  it("conflict when the track was removed", () => {
    const p = preview(), cur = song();
    cur.tracks.splice(0, 1);
    expect(plan(p, ids(p, /«Chitarra»/), cur).conflicts).toEqual([{ track: "T1", bar: 2, kind: "track-missing" }]);
  });
  it("a track that moved is found by identity", () => {
    const p = preview(), cur = song();
    cur.tracks.reverse();
    const pt = port(cur);
    expect(apply(p, ids(p, /«Chitarra»/), pt, { expansions: false })).toEqual({ applied: true });
    expect(pt.song.tracks[1].bars[3][0][0].notes.length).toBe(1);
    expect(pt.song.tracks[0].bars[3]).toEqual([[]]);
  });
  it("a bar already as proposed is not a conflict and is not rewritten", () => {
    const p = preview(), cur = song();
    const r0 = plan(p, ids(p, /«Chitarra»/), cur);
    const done = r0.result;
    const again = plan(p, ids(p, /«Chitarra»/), done);
    expect(again.conflicts).toEqual([]);
    expect(again.writes).toEqual([]);
  });
  it("a frozen section is a conflict, not a silent refusal later", () => {
    const p = preview(), cur = song();
    cur.bars[0].section = "A"; cur.bars[0].frozen = true;
    expect(plan(p, ids(p, /«Chitarra»/), cur).conflicts).toEqual([{ track: "T1", bar: 2, kind: "frozen" }, { track: "T1", bar: 3, kind: "frozen" }]);
  });
  it("conflicts name each cell once", () => {
    const p = preview(), cur = song();
    cur.tracks[0].bars[2] = [[{ d: 1, notes: [{ s: 1, f: 1 }] }]];
    expect(plan(p, ids(p, /./), cur).conflicts).toEqual([{ track: "T1", bar: 2, kind: "changed-since-base" }]);
  });
  it("other tracks and bars changed since the base are kept as they are", () => {
    const p = preview(), cur = song();
    cur.tracks[1].bars[6] = [[{ d: 4, notes: [{ s: 0, f: 38 }] }]]; cur.title = "Nuovo titolo";
    const r = plan(p, ids(p, /./), cur).result;
    expect(r.tracks[1].bars[6]).toEqual(cur.tracks[1].bars[6]);
    expect(r.title).toBe("Nuovo titolo");
  });
  it("plan never mutates the current song", () => {
    const p = preview(), cur = song(), before = JSON.stringify(cur);
    plan(p, ids(p, /./), cur);
    expect(JSON.stringify(cur)).toBe(before);
  });
});

describe("linked occurrences", () => {
  function linked(): Song {
    const s = song();
    s.bars[0].section = "A"; s.bars[0].link = "L"; s.bars[4].section = "A"; s.bars[4].link = "L";
    return s;
  }
  const one = (s: Song) => buildPreview(s, { name: "x", ops: [{ op: "setBars", track: "T1", from: 1, to: 1, bars: [bar(64)] }] }, refs, "x");
  it("linked occurrence edit is reported as expansion", () => {
    const s = linked(), p = one(s), pt = port(s);
    const pl = plan(p, p.changes.map(c => c.id), s);
    expect(pl.expansions).toEqual([{ link: "L", name: "A", occurrences: 2 }]);
    const r = apply(p, p.changes.map(c => c.id), pt, { expansions: false });
    expect(r).toMatchObject({ applied: false, reason: "expansion" });
    expect(r.expansions).toHaveLength(1);
    expect(pt.calls).toEqual([]);
  });
  it("confirming the expansion applies", () => {
    const s = linked(), p = one(s), pt = port(s);
    expect(apply(p, p.changes.map(c => c.id), pt, { expansions: true })).toEqual({ applied: true });
    expect(pt.calls).toHaveLength(1);
  });
  it("a section that is not linked is not an expansion", () => {
    const s = song(); s.bars[0].section = "A"; s.bars[4].section = "A";
    const p = one(s);
    expect(plan(p, p.changes.map(c => c.id), s).expansions).toEqual([]);
  });
  it("a link with a single occurrence is not an expansion", () => {
    const s = song(); s.bars[0].section = "A"; s.bars[0].link = "L";
    const p = one(s);
    expect(plan(p, p.changes.map(c => c.id), s).expansions).toEqual([]);
  });
  it("a linked section the changes do not touch is not an expansion", () => {
    const s = linked(); s.bars[6].section = "B"; const p = buildPreview(s, { name: "x", ops: [{ op: "setBars", track: "T1", from: 6, to: 6, bars: [bar(64)] }] }, refs, "x");
    expect(plan(p, p.changes.map(c => c.id), s).expansions).toEqual([]);
  });
  it("one section touched by several writes is reported once", () => {
    const s = linked(), p = buildPreview(s, { name: "x", ops: [{ op: "setBars", track: "T1", from: 1, to: 2, bars: [bar(64), bar(64)] }] }, refs, "x");
    expect(plan(p, p.changes.map(c => c.id), s).expansions).toHaveLength(1);
  });
});

describe("facts about the bar and the track since the preview", () => {
  it("a time signature changed after the preview is a conflict, even if the cell was not touched", () => {
    const p = preview(), now = song();
    now.bars[2].ts = [3, 4];
    const pl = plan(p, ids(p, /./), now);
    expect(pl.conflicts.some(c => c.track === "T1" && c.bar === 2 && c.kind === "changed-since-base")).toBe(true);
    expect(pl.conflicts.some(c => c.track === "bass1" && c.bar === 2)).toBe(true);
    const pt = port(now);
    expect(apply(p, ids(p, /./), pt, { expansions: false })).toMatchObject({ applied: false, reason: "conflict" });
    expect(pt.calls).toEqual([]);
  });
  it("a bar that kept its time signature is not a conflict", () => {
    const p = preview(), now = song();
    expect(plan(p, ids(p, /./), now).conflicts).toEqual([]);
  });
  it("a capo or tuning changed after the preview is a conflict on that track only", () => {
    const p = preview(), capo = song(), tuned = song();
    capo.tracks[0].capo = 2;
    tuned.tracks[0].strings = tuned.tracks[0].strings.map((m, i) => (i === 0 ? m - 2 : m));
    for (const now of [capo, tuned]) {
      const cs = plan(p, ids(p, /./), now).conflicts;
      expect(cs.length).toBeGreaterThan(0);
      expect(cs.every(c => c.track === "T1" && c.kind === "changed-since-base")).toBe(true);
    }
  });
  it("the new track's cells are checked against the bar's time signature too", () => {
    const p = buildPreview(song(), { name: "Solo basso", ops: [add, bassNotes] }, refs, "Solo basso"), now = song();
    now.bars[3].ts = [6, 8];
    const cs = plan(p, ids(p, /./), now).conflicts;
    expect(cs).toEqual([{ track: "bass1", bar: 3, kind: "changed-since-base" }]);
  });
});

describe("linked occurrences: what is auditioned is what is applied", () => {
  const linked = (): Song => {
    const s = song();
    s.bars[0].section = "A"; s.bars[0].link = "L"; s.bars[2].section = "B"; s.bars[4].section = "A"; s.bars[4].link = "L"; s.bars[6].section = "C";
    return s;
  };
  const note = (s: Song, bar: number) => s.tracks[0].bars[bar][0][0].notes[0].f;
  const write = (...parts: { from: number; to: number; p: number }[]): Op[] => parts.map(x => ({ op: "setBars", track: "T1", from: x.from, to: x.to, bars: Array.from({ length: x.to - x.from + 1 }, () => bar(x.p)) }));
  const prev = (ops: Op[]) => buildPreview(linked(), { name: "x", ops }, refs, "x");
  it("writing one occurrence shows the expansion in the audition result and in the applied song", () => {
    const p = prev(write({ from: 0, to: 1, p: 64 })), now = linked();
    const pl = plan(p, ids(p, /./), now);
    expect(pl.expansions).toHaveLength(1);
    expect(note(pl.result, 4)).toBe(note(pl.result, 0));
    expect(note(pl.result, 5)).toBe(note(pl.result, 1));
    expect(midiOf(pl.result.tracks[0], pl.result.tracks[0].bars[4][0][0].notes[0])).toBe(64);
    const pt = port(structuredClone(now));
    apply(p, ids(p, /./), pt, { expansions: true });
    expect(pt.song.tracks[0].bars.map(c => JSON.stringify(c))).toEqual(pl.result.tracks[0].bars.map(c => JSON.stringify(c)));
  });
  it("two occurrences written with different music are a conflict, not a silent overwrite", () => {
    const p = prev(write({ from: 0, to: 1, p: 64 }, { from: 4, to: 5, p: 60 })), now = linked();
    const pl = plan(p, ids(p, /./), now);
    expect(pl.conflicts.map(c => c.kind)).toContain("linked");
    const pt = port(structuredClone(now));
    expect(apply(p, ids(p, /./), pt, { expansions: true })).toMatchObject({ applied: false, reason: "conflict" });
    expect(pt.calls).toEqual([]);
  });
  it("two occurrences written with the same music are fine", () => {
    const p = prev(write({ from: 0, to: 1, p: 64 }, { from: 4, to: 5, p: 64 })), now = linked();
    expect(plan(p, ids(p, /./), now).conflicts).toEqual([]);
  });
  it("the conflict says which bar and why in words", async () => {
    const { conflictText } = await import("./audition");
    expect(conflictText({ track: "T1", bar: 4, kind: "linked" }, ["Chitarra"], { T1: 0 })).toBe("Chitarra, battuta 5: le occorrenze collegate hanno proposte diverse");
  });
});
