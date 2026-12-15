import { beforeEach, describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song, ensureIds } from "../model";
import { refresh, setFret, snap, st } from "../state";
import { Change, diffSongs, groupChanges } from "./diff";

const bar = (f: number): Beat[][] => [[bt(4, `6/${f}`), bt(4, "5/2"), bt(4), bt(4)]];
const make = (n = 4, tracks = 1): Song => { const s = songOf(Array.from({ length: tracks }, () => Array.from({ length: n }, (_, i) => bar(i)))); ensureIds(s); return s; };
const clone = <T>(x: T): T => structuredClone(x);
const only = (cs: Change[]) => { expect(cs).toHaveLength(1); return cs[0]; };
/** il brano con una battuta nuova (con celle in ogni traccia) davanti alla battuta `at` */
function insertedAt(s: Song, at: number): Song {
  const t = clone(s), b = clone(s.bars[at]);
  b.id = "new-bar"; delete b.section; delete b.link; delete b.repeatStart; delete b.repeatEnd;
  t.bars.splice(at, 0, b);
  t.tracks.forEach(tr => tr.bars.splice(at, 0, [[{ id: "new-beat", d: 1, notes: [{ id: "new-note", s: 0, f: 7 }] }]]));
  return t;
}

const reordered = (s: Song, order: number[]): Song => ({ ...clone(s), tracks: order.map(i => clone(s.tracks[i])) });

describe("diffSongs: the order of the tracks", () => {
  it("moving one track is one move that names it, with where it was and where it goes", () => {
    const a = make(4, 4), b = reordered(a, [1, 2, 0, 3]);
    expect(only(diffSongs(a, b))).toMatchObject({ kind: "move", scope: "track", target: a.tracks[0].id, field: "position", before: 0, after: 2, place: { index: 2 }, bar: -1, track: 2, trackId: a.tracks[0].id });
  });
  it("a full reversal moves every track but the one that can stay, and no cell is reported", () => {
    const a = make(4, 4), cs = diffSongs(a, reordered(a, [3, 2, 1, 0]));
    expect(cs.every(c => c.kind === "move" && c.scope === "track")).toBe(true);
    expect(cs).toHaveLength(3);
  });
  it("the place of a moved track is among the tracks both songs have, whatever was added or removed", () => {
    const a = make(4, 4), b = reordered(a, [1, 2, 0]);
    const added = clone(a.tracks[3]); added.id = "fresh"; b.tracks.splice(1, 0, added);
    const cs = diffSongs(a, b), mv = cs.find(c => c.kind === "move")!;
    expect(cs.map(c => `${c.kind}:${c.scope}`).sort()).toEqual(["add:track", "move:track", "remove:track"]);
    expect(mv).toMatchObject({ target: a.tracks[0].id, place: { index: 2 } });
  });
  it("the same order is no change", () => { const a = make(4, 3); expect(diffSongs(a, reordered(a, [0, 1, 2]))).toEqual([]); });
  it("a moved track and an edited note in it are two changes of one group", () => {
    const a = make(4, 3), b = reordered(a, [2, 0, 1]); b.tracks[0].bars[1][0][0].notes[0].f = 9;
    const cs = diffSongs(a, b);
    expect(cs.map(c => `${c.kind}:${c.scope}`).sort()).toEqual(["move:track", "replace:note"]);
    expect(groupChanges(cs).length).toBeGreaterThan(0);
  });
});

describe("diffSongs: nothing to report", () => {
  it("identical songs yield no changes", () => { const s = make(); expect(diffSongs(s, s)).toEqual([]); expect(diffSongs(s, clone(s))).toEqual([]); });
  it("a bar or cell shared by reference is skipped without being read", () => {
    const a = make(), poison = new Proxy([] as Beat[][], { get() { throw new Error("cell read"); } });
    a.tracks[0].bars[1] = poison;
    const b = { ...a, bars: [...a.bars], tracks: a.tracks.map(t => ({ ...t, bars: [...t.bars] })) };
    expect(diffSongs(a, b)).toEqual([]);
  });
});

describe("diffSongs: notes and beats", () => {
  it("one changed fret is one replace on a note, field f", () => {
    const a = make(), b = clone(a);
    b.tracks[0].bars[2][0][0].notes[0].f = 9;
    const c = only(diffSongs(a, b));
    expect(c).toMatchObject({ kind: "replace", scope: "note", field: "f", before: 2, after: 9, bar: 2, track: 0, target: a.tracks[0].bars[2][0][0].notes[0].id });
    expect(c.id).toBe(`replace:note:${c.target}:f`);
  });
  it("an added note and a removed note are add and remove on scope note", () => {
    const a = make(), b = clone(a);
    b.tracks[0].bars[1][0][2].notes.push({ id: "n-new", s: 3, f: 4 });
    b.tracks[0].bars[0][0][1].notes = [];
    const cs = diffSongs(a, b);
    expect(cs.map(c => `${c.kind}:${c.scope}`).sort()).toEqual(["add:note", "remove:note"]);
    expect(cs.find(c => c.kind === "add")).toMatchObject({ target: "n-new", bar: 1 });
  });
  it("a beat that is added, removed or retimed is reported on scope beat", () => {
    const a = make(), b = clone(a);
    b.tracks[0].bars[0][0].push({ id: "beat-new", d: 4, notes: [] });
    b.tracks[0].bars[1][0].pop();
    b.tracks[0].bars[2][0][0].dyn = "f";
    const cs = diffSongs(a, b);
    expect(cs.filter(c => c.scope === "beat").map(c => `${c.kind}:${c.field ?? ""}`).sort()).toEqual(["add:", "add:dyn", "remove:"]);
  });
  it("reordering beats is a move, not a remove and an add", () => {
    const a = make(), b = clone(a), v = b.tracks[0].bars[0][0];
    v.reverse();
    const cs = diffSongs(a, b);
    expect(cs.every(c => c.kind === "move" && c.scope === "beat")).toBe(true);
    expect(cs.length).toBeGreaterThan(0);
  });
  it("a note that changes beat keeps its identity and is one move", () => {
    const a = make(), b = clone(a), n = b.tracks[0].bars[0][0][0].notes.pop()!;
    b.tracks[0].bars[0][0][2].notes.push(n);
    const c = only(diffSongs(a, b));
    expect(c).toMatchObject({ kind: "move", scope: "note", target: n.id });
  });
  it("entities without an identity fall back to their position", () => {
    const a = songOf([[bar(0), bar(1)]]), b = clone(a);
    b.tracks[0].bars[1][0][0].notes[0].f = 8;
    a.bars.forEach((x, i) => { x.id = `b${i}`; }); b.bars.forEach((x, i) => { x.id = `b${i}`; }); a.tracks[0].id = b.tracks[0].id = "t0";
    const c = only(diffSongs(a, b));
    expect(c).toMatchObject({ kind: "replace", scope: "note", field: "f", bar: 1, after: 8 });
  });
});

describe("diffSongs: bars", () => {
  it("an inserted measure is one add on scope bar and the later bars are not reported", () => {
    const a = make(6), b = insertedAt(a, 3);
    const c = only(diffSongs(a, b));
    expect(c).toMatchObject({ kind: "add", scope: "bar", target: "new-bar", bar: 3 });
  });
  it("a note keeps its identity when its measure is shifted by an insertion", () => {
    const a = make(6), b = insertedAt(a, 1);
    expect(diffSongs(a, b).filter(c => c.scope === "note" || c.scope === "beat")).toEqual([]);
  });
  it("a removed measure is one remove, reported at its place in the earlier song", () => {
    const a = make(6), b = clone(a);
    b.bars.splice(2, 1); b.tracks[0].bars.splice(2, 1);
    expect(only(diffSongs(a, b))).toMatchObject({ kind: "remove", scope: "bar", target: a.bars[2].id, bar: 2 });
  });
  it("moving a section is one move on scope meta, not one change per bar", () => {
    const a = make(6); a.bars[0].section = "A"; a.bars[2].section = "B"; a.bars[4].section = "C";
    const b = clone(a), order = [0, 1, 4, 5, 2, 3];
    b.bars = order.map(i => a.bars[i]); b.tracks[0].bars = order.map(i => a.tracks[0].bars[i]);
    const c = only(diffSongs(a, b));
    expect(c).toMatchObject({ kind: "move", scope: "meta" });
  });
  it("tempo, time signature and repeat count are bar fields", () => {
    const a = make(), b = clone(a);
    b.bars[1].tempo = 90; b.bars[2].ts = [3, 4]; b.bars[3].repeatEnd = 2;
    const cs = diffSongs(a, b);
    expect(cs.map(c => `${c.scope}:${c.field}:${c.kind}`).sort()).toEqual(["bar:repeatEnd:add", "bar:tempo:add", "bar:ts:replace"]);
    expect(cs.find(c => c.field === "ts")).toMatchObject({ before: [4, 4], after: [3, 4], bar: 2 });
  });
});

describe("diffSongs: tracks and song", () => {
  it("a track property is scope track, an added track is one add", () => {
    const a = make(4, 2), b = clone(a);
    b.tracks[1].volume = 40;
    expect(only(diffSongs(a, b))).toMatchObject({ kind: "replace", scope: "track", field: "volume", track: 1, target: a.tracks[1].id });
    const c = clone(a); c.tracks.push({ ...clone(a.tracks[1]), id: "t-new" });
    expect(only(diffSongs(a, c))).toMatchObject({ kind: "add", scope: "track", target: "t-new" });
  });
  it("title and artist are scope meta", () => {
    const a = make(), b = { ...clone(a), title: "Nuovo" };
    expect(only(diffSongs(a, b))).toMatchObject({ kind: "replace", scope: "meta", field: "title", before: a.title, after: "Nuovo" });
  });
  it("changes carry the section and link of the bar they sit in", () => {
    const a = make(); a.bars[0].section = "Strofa"; a.bars[2].section = "Ponte"; a.bars[2].link = "L";
    const b = clone(a); b.tracks[0].bars[3][0][0].notes[0].f = 11;
    expect(only(diffSongs(a, b))).toMatchObject({ section: "Ponte", link: "L" });
  });
});

describe("groupChanges", () => {
  it("groups by section, then track, then contiguous bars", () => {
    const a = make(8, 2); a.bars[0].section = "A"; a.bars[4].section = "B";
    const b = clone(a);
    b.tracks[0].bars[0][0][0].notes[0].f = 9; b.tracks[0].bars[1][0][0].notes[0].f = 9; // A, traccia 0, battute 0 e 1
    b.tracks[0].bars[3][0][0].notes[0].f = 9;                                            // A, traccia 0, battuta 3: non contigua
    b.tracks[1].bars[0][0][0].notes[0].f = 9;                                            // A, traccia 1
    b.tracks[0].bars[5][0][0].notes[0].f = 9;                                            // B
    const gs = groupChanges(diffSongs(a, b));
    expect(gs.map(g => [g.section, g.track, g.bars, g.changes.length])).toEqual([["A", 0, [0, 1], 2], ["A", 0, [3, 3], 1], ["A", 1, [0, 0], 1], ["B", 0, [5, 5], 1]]);
    expect(new Set(gs.map(g => g.key)).size).toBe(gs.length);
  });
  it("gives the same changes and groups for the same pair of songs", () => {
    const a = make(), b = clone(a); b.tracks[0].bars[0][0][0].notes[0].f = 9;
    expect(JSON.stringify(groupChanges(diffSongs(a, b)))).toBe(JSON.stringify(groupChanges(diffSongs(a, b))));
  });
});

describe("linked sections (Review Focus 1)", () => {
  const linked = () => {
    const s = songOf([[...[0, 1, 0, 1].map(bar)]]);
    s.bars[0].section = "A"; s.bars[0].link = "L"; s.bars[2].section = "A"; s.bars[2].link = "L"; // le occorrenze collegate hanno lo stesso nome
    return s;
  };
  beforeEach(() => {
    const s = linked(); ensureIds(s);
    st.song = s; st.undo = []; st.redo = []; st.anchor = null; st.structural = null; st.hint = "";
    st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 };
    refresh(true);
  });
  it("an edit through propagate is several raw changes and one group", () => {
    const a = snap; setFret(9);
    const cs = diffSongs(a, snap);
    expect(cs.length).toBe(2); expect(new Set(cs.map(c => c.bar))).toEqual(new Set([0, 2]));
    expect(cs.every(c => c.link === "L")).toBe(true);
    const gs = groupChanges(cs);
    expect(gs).toHaveLength(1);
    expect(gs[0]).toMatchObject({ link: "L", bars: [0, 2] });
    expect(gs[0].changes).toHaveLength(2);
  });
});

describe("diffSongs: changes carry what is needed to apply them", () => {
  it("an added measure carries its bar, the cells of the tracks both sides have, and its place", () => {
    const a = make(4, 2), b = insertedAt(a, 2), c = only(diffSongs(a, b));
    expect(c.place).toEqual({ index: 2 });
    expect(c.after).toEqual({ bar: b.bars[2], cells: { [b.tracks[0].id]: b.tracks[0].bars[2], [b.tracks[1].id]: b.tracks[1].bars[2] } });
  });
  it("a removed measure carries the bar and cells it had, so that it can be put back", () => {
    const a = make(4, 2), b = clone(a);
    b.bars.splice(1, 1); b.tracks.forEach(t => t.bars.splice(1, 1));
    const c = only(diffSongs(a, b));
    expect(c.place).toEqual({ index: 1 });
    expect(c.before).toEqual({ bar: a.bars[1], cells: { [a.tracks[0].id]: a.tracks[0].bars[1], [a.tracks[1].id]: a.tracks[1].bars[1] } });
  });
  it("an added track carries the whole track, and a removed one too", () => {
    const a = make(4, 2), b = clone(a); b.tracks.pop();
    const c = only(diffSongs(a, b));
    expect(c).toMatchObject({ kind: "remove", scope: "track", place: { index: 1 } });
    expect(c.before).toEqual(a.tracks[1]);
    expect(only(diffSongs(b, a))).toMatchObject({ kind: "add", scope: "track", after: a.tracks[1] });
  });
  it("a measure inserted next to a track that was added carries no cell for that track", () => {
    const a = make(4, 1), b = insertedAt(a, 1); b.tracks.push({ ...clone(a.tracks[0]), id: "t-new", bars: b.bars.map(() => [[]]) });
    const bar = diffSongs(a, b).find(c => c.scope === "bar")!;
    expect(Object.keys((bar.after as { cells: object }).cells)).toEqual([a.tracks[0].id]);
  });
  it("a cell change says which track and which bar it is in, by identity", () => {
    const a = make(4, 2), b = clone(a); b.tracks[1].bars[2][0][0].notes[0].f = 9;
    expect(only(diffSongs(a, b))).toMatchObject({ trackId: a.tracks[1].id, barId: a.bars[2].id });
  });
  it("an added beat and an added note say where they go", () => {
    const a = make(), b = clone(a), cell = b.tracks[0].bars[1][0];
    cell.splice(1, 0, { id: "nb", d: 4, notes: [{ id: "nn", s: 2, f: 1 }] });
    cell[0].notes.push({ id: "n2", s: 3, f: 5 });
    const cs = diffSongs(a, b);
    expect(cs.find(c => c.scope === "beat")).toMatchObject({ kind: "add", place: { voice: 0, index: 1 } });
    expect(cs.find(c => c.scope === "note")).toMatchObject({ kind: "add", target: "n2", place: { parent: cell[0].id, index: 1 } });
  });
  it("a note that changes beat says its new beat and place", () => {
    const a = make(), b = clone(a), n = b.tracks[0].bars[3][0][0].notes.pop()!;
    b.tracks[0].bars[3][0][2].notes.push(n);
    expect(only(diffSongs(a, b))).toMatchObject({ kind: "move", scope: "note", place: { parent: b.tracks[0].bars[3][0][2].id, index: 0 } });
  });
  it("a moved bar says its place among the bars both songs have, and a moved block says its length", () => {
    const a = make(6), b = clone(a), order = [0, 3, 4, 1, 2, 5];
    b.bars = order.map(i => a.bars[i]); b.tracks[0].bars = order.map(i => a.tracks[0].bars[i]);
    expect(only(diffSongs(a, b))).toMatchObject({ kind: "move", scope: "meta", target: a.bars[1].id, before: 1, after: 3, span: 2, place: { index: 3 } });
    const c = clone(a), swap = [1, 0, 2, 3, 4, 5];
    c.bars = swap.map(i => a.bars[i]); c.tracks[0].bars = swap.map(i => a.tracks[0].bars[i]);
    expect(only(diffSongs(a, c)).span).toBeUndefined();
  });
});
