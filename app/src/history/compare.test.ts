import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song, ensureIds } from "../model";
import { st } from "../state";
import { diffSongs } from "./diff";
import { chooseLayout, compareOpen, marksFor, overlayMarks, playbackPlan } from "./compare";

const bar = (f: number): Beat[][] => [[bt(4, `6/${f}`), bt(4, "5/2"), bt(4), bt(4)]];
const make = (n = 8): Song => { const s = songOf([Array.from({ length: n }, (_, i) => bar(i)), Array.from({ length: n }, (_, i) => bar(i))]); ensureIds(s); return s; };
const clone = <T>(x: T): T => structuredClone(x);
const fret = (s: Song, b: number, f: number, track = 0): Song => { const t = clone(s); t.tracks[track].bars[b][0][0].notes[0].f = f; return t; };
const insert = (s: Song, at: number): Song => {
  const t = clone(s), nb = clone(s.bars[at]); nb.id = "ins"; delete nb.section; delete nb.link;
  t.bars.splice(at, 0, nb); t.tracks.forEach(tr => tr.bars.splice(at, 0, [[{ id: "ib", d: 1, notes: [{ id: "in", s: 0, f: 3 }] }]]));
  return t;
};
const layout = (a: Song, b: Song) => chooseLayout(diffSongs(a, b));

const shuffled = (s: Song): Song => ({ ...clone(s), tracks: [clone(s.tracks[1]), clone(s.tracks[0])] });

describe("chooseLayout", () => {
  it("is side-by-side when the tracks change order, because an overlay cannot show it", () => {
    const a = make();
    expect(layout(a, shuffled(a))).toBe("side-by-side");
  });
  it("is overlay for note, rhythm, technique, text and property changes", () => {
    const a = make();
    const note = fret(a, 2, 9);
    const rhythm = clone(a); rhythm.tracks[0].bars[1][0][0].d = 8;
    const technique = clone(a); technique.tracks[0].bars[1][0][0].notes[0].palmMute = true;
    const text = clone(a); text.tracks[0].bars[1][0][1].text = "riff";
    const tempo = clone(a); tempo.bars[3].tempo = 100;
    const added = clone(a); added.tracks[0].bars[1][0][2].notes.push({ id: "x", s: 3, f: 2 });
    for (const b of [note, rhythm, technique, text, tempo, added]) expect(layout(a, b)).toBe("overlay");
    expect(chooseLayout([])).toBe("overlay");
  });
  it("is side-by-side when a measure is inserted or removed", () => {
    const a = make(); expect(layout(a, insert(a, 3))).toBe("side-by-side"); expect(layout(insert(a, 3), a)).toBe("side-by-side");
  });
  it("is side-by-side when a section is moved", () => {
    const a = make(6); a.bars[0].section = "A"; a.bars[2].section = "B"; a.bars[4].section = "C";
    const b = clone(a), order = [0, 1, 4, 5, 2, 3]; b.bars = order.map(i => a.bars[i]); b.tracks.forEach((t, k) => { t.bars = order.map(i => a.tracks[k].bars[i]); });
    expect(layout(a, b)).toBe("side-by-side");
  });
  it("is side-by-side when the meter changes or repeat paths differ", () => {
    const a = make();
    const meter = clone(a); meter.bars[2].ts = [3, 4];
    const repeatStart = clone(a); repeatStart.bars[1].repeatStart = true;
    const repeatEnd = clone(a); repeatEnd.bars[4].repeatEnd = 2;
    const ending = clone(a); ending.bars[5].ending = [1];
    for (const b of [meter, repeatStart, repeatEnd, ending]) expect(layout(a, b)).toBe("side-by-side");
  });
  it("is side-by-side when a track is added", () => {
    const a = make(), b = clone(a); b.tracks.push({ ...clone(a.tracks[1]), id: "t-new" });
    expect(layout(a, b)).toBe("side-by-side");
  });
});

describe("marksFor", () => {
  it("gives every mark a glyph and a text label, so colour is never the only distinction", () => {
    const a = make(); let b = insert(fret(a, 5, 9), 1);
    b.tracks[0].bars[4][0][1].notes = []; b.bars[6].tempo = 80;
    const marks = [...marksFor(diffSongs(a, b)).values()];
    expect(marks.length).toBeGreaterThan(2);
    const pair = new Map(marks.map(m => [m.glyph, m.label]));
    for (const m of marks) { expect(["+", "−", "~", "↦"]).toContain(m.glyph); expect(m.label).toBeTruthy(); }
    expect(Object.fromEntries(pair)).toMatchObject({ "+": "added", "~": "changed" });
    expect(new Set(marks.map(m => `${m.glyph}${m.label}`)).size).toBe(pair.size); // a glyph always carries the same word
  });
  it("maps glyphs to words: + added, − removed, ~ changed, ↦ moved", () => {
    const a = make(); const b = clone(a);
    b.tracks[0].bars[0][0][0].notes.push({ id: "n-add", s: 4, f: 1 });
    b.tracks[0].bars[1][0][0].notes = [];
    b.tracks[0].bars[2][0][0].notes[0].f = 9;
    const n = clone(a), moved = n.tracks[0].bars[3][0][0].notes.pop()!; n.tracks[0].bars[3][0][2].notes.push(moved);
    const m = marksFor(diffSongs(a, b));
    expect(m.get("n-add")).toMatchObject({ glyph: "+", label: "added" });
    expect(m.get(a.tracks[0].bars[1][0][0].notes[0].id!)).toMatchObject({ glyph: "−", label: "removed" });
    expect(m.get(a.tracks[0].bars[2][0][0].notes[0].id!)).toMatchObject({ glyph: "~", label: "changed" });
    expect(marksFor(diffSongs(a, n)).get(moved.id!)).toMatchObject({ glyph: "↦", label: "moved" });
  });
  it("a property that appears or disappears counts as changed", () => {
    const a = make(), b = clone(a); b.bars[3].tempo = 100;
    expect([...marksFor(diffSongs(a, b)).values()][0]).toMatchObject({ glyph: "~", label: "changed" });
  });
  it("a note that moves and changes is marked changed, not moved", () => {
    const a = make(), b = clone(a), n = b.tracks[0].bars[3][0][0].notes.pop()!; n.f = 9; b.tracks[0].bars[3][0][2].notes.push(n);
    const kinds = diffSongs(a, b).map(c => `${c.kind}:${c.field ?? ""}`).sort();
    expect(kinds).toEqual(["move:beat", "replace:f"]);
    expect(marksFor(diffSongs(a, b)).get(n.id!)).toMatchObject({ glyph: "~", label: "changed" });
  });
  it("a target touched twice keeps the strongest mark", () => {
    const a = make(), b = clone(a), n = b.tracks[0].bars[0][0][0].notes[0]; n.f = 9; n.palmMute = true;
    const m = marksFor(diffSongs(a, b));
    expect(m.size).toBe(1); expect([...m.values()][0].label).toBe("changed");
  });
});

describe("compareOpen", () => {
  it("a track moved is a moved mark on that track, in the side-by-side layout, with no bar marked", () => {
    const a = make(), b = shuffled(a), c = compareOpen(a, b);
    expect(c.layout).toBe("side-by-side");
    expect(c.marks.get(a.tracks[0].id)).toMatchObject({ glyph: "\u21a6", label: "moved" });
    expect(c.before.size + c.after.size).toBe(0);
  });
  it("lays marks on the bars of each side: removed only before, added only after, changed on both", () => {
    const a = make(), b = clone(a);
    b.tracks[0].bars[2][0][0].notes[0].f = 9;
    b.tracks[0].bars[4][0][2].notes.push({ id: "n-add", s: 4, f: 1 });
    b.tracks[0].bars[5][0][1].notes = [];
    const c = compareOpen(a, b);
    expect(c.layout).toBe("overlay");
    const word = (m: Map<number, { label: string }[]>, bar: number) => (m.get(bar) ?? []).map(x => x.label);
    expect(word(c.before, 2)).toEqual(["changed"]); expect(word(c.after, 2)).toEqual(["changed"]);
    expect(word(c.before, 4)).toEqual([]); expect(word(c.after, 4)).toEqual(["added"]);
    expect(word(c.before, 5)).toEqual(["removed"]); expect(word(c.after, 5)).toEqual([]);
  });
  it("puts an inserted bar after and a removed bar before, each at its own index", () => {
    const a = make(), b = insert(a, 3), c = compareOpen(a, b);
    expect(c.after.get(3)!.map(m => m.label)).toEqual(["added"]); expect(c.before.get(3)).toBeUndefined();
    const d = compareOpen(b, a);
    expect(d.before.get(3)!.map(m => m.label)).toEqual(["removed"]); expect(d.after.get(3)).toBeUndefined();
  });
  it("a changed bar after an insertion is marked at its own index on each side", () => {
    const a = make(), b = insert(fret(a, 4, 9), 1), c = compareOpen(a, b);
    expect([...c.before.keys()]).toEqual([4]); expect([...c.after.keys()].sort()).toEqual([1, 5]);
  });
  it("is read-only: it neither touches the undo list or the dirty flag nor either song", () => {
    const a = make(), b = fret(a, 2, 9), sa = JSON.stringify(a), sb = JSON.stringify(b);
    const undo = st.undo.length, redo = st.redo.length, dirty = st.dirty;
    compareOpen(a, b);
    expect(st.undo).toHaveLength(undo); expect(st.redo).toHaveLength(redo); expect(st.dirty).toBe(dirty);
    expect(JSON.stringify(a)).toBe(sa); expect(JSON.stringify(b)).toBe(sb);
  });
  it("reports groups and an empty comparison for equal songs", () => {
    const a = make(), c = compareOpen(a, clone(a));
    expect(c.changes).toEqual([]); expect(c.groups).toEqual([]); expect(c.layout).toBe("overlay"); expect(c.before.size + c.after.size).toBe(0);
    expect(compareOpen(a, fret(a, 1, 9)).groups).toHaveLength(1);
  });
});

describe("overlayMarks", () => {
  it("counts a changed thing once, though it sits on both sides", () => {
    const a = make(), c = compareOpen(a, fret(a, 2, 9));
    expect(overlayMarks(c).get(2)!.map(m => m.label)).toEqual(["changed"]);
  });
  it("keeps what exists on one side only: removed from before, added from after", () => {
    const a = make(), b = clone(a);
    b.tracks[0].bars[4][0][2].notes.push({ id: "n-add", s: 4, f: 1 }); b.tracks[0].bars[4][0][1].notes = [];
    expect(overlayMarks(compareOpen(a, b)).get(4)!.map(m => m.label).sort()).toEqual(["added", "removed"]);
  });
});

describe("playbackPlan", () => {
  it("before plays the old song over the changed bars, after plays the new song", () => {
    const a = make(), b = fret(fret(a, 2, 9), 3, 9);
    expect(playbackPlan(a, b, "before")).toEqual([{ song: a, bars: [2, 3] }]);
    expect(playbackPlan(a, b, "after")).toEqual([{ song: b, bars: [2, 3] }]);
  });
  it("alternate interleaves before and after for each changed range, before first", () => {
    const a = make(), b = fret(fret(a, 1, 9), 6, 9);
    expect(playbackPlan(a, b, "alternate")).toEqual([{ song: a, bars: [1, 1] }, { song: b, bars: [1, 1] }, { song: a, bars: [6, 6] }, { song: b, bars: [6, 6] }]);
  });
  it("an inserted bar has only an after side; the changed bar after it is found at its old place", () => {
    const a = make(), b = insert(fret(a, 4, 9), 2);
    expect(playbackPlan(a, b, "alternate")).toEqual([{ song: b, bars: [2, 2] }, { song: a, bars: [4, 4] }, { song: b, bars: [5, 5] }]);
    expect(playbackPlan(a, b, "before")).toEqual([{ song: a, bars: [4, 4] }]);
  });
  it("a removed bar has only a before side", () => {
    const a = make(), b = insert(a, 3);
    expect(playbackPlan(b, a, "alternate")).toEqual([{ song: b, bars: [3, 3] }]);
  });
  it("identical songs give an empty plan", () => { const a = make(); expect(playbackPlan(a, clone(a), "alternate")).toEqual([]); });
});
