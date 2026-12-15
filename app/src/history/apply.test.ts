import { describe, expect, it } from "vitest";
import { bt, plain, songOf } from "../fixtures";
import { Beat, Song, demoSong, ensureIds } from "../model";
import { applyChanges, validateSong } from "./apply";
import { Change, diffSongs } from "./diff";

const bar = (f: number): Beat[][] => [[bt(4, `6/${f}`), bt(4, "5/2"), bt(4), bt(4)]];
const make = (n = 4, tracks = 1): Song => { const s = songOf(Array.from({ length: tracks }, () => Array.from({ length: n }, (_, i) => bar(i)))); ensureIds(s); return s; };
const clone = <T>(x: T): T => structuredClone(x);
const cells = (s: Song, t = 0) => s.tracks[t].bars;
const ok = (a: Song, cs: Change[]) => { const r = applyChanges(a, cs); if (!r.ok) throw new Error(`${r.reason}: ${r.detail}`); return r; };
/** applicando la differenza a `a` si ottiene `b`, senza toccare `a` */
function roundtrip(a: Song, b: Song) {
  const was = JSON.stringify(a), cs = diffSongs(a, b), r = ok(a, cs);
  expect(JSON.stringify(a)).toBe(was);
  expect(r.applied).toEqual(cs.map(c => c.id));
  expect(diffSongs(r.song, b)).toEqual([]);
  expect(r.song).toEqual(b);
  // l'ordine in cui arrivano le modifiche non conta
  expect(ok(a, cs.slice().reverse()).song).toEqual(b);
  return r.song;
}
const insertedAt = (s: Song, at: number): Song => {
  const t = clone(s), nb = clone(s.bars[at]);
  nb.id = "new-bar"; delete nb.section; delete nb.link; delete nb.repeatStart; delete nb.repeatEnd;
  t.bars.splice(at, 0, nb);
  t.tracks.forEach(tr => tr.bars.splice(at, 0, [[{ id: `nb-${tr.id}`, d: 1, notes: [{ id: `nn-${tr.id}`, s: 0, f: 7 }] }]]));
  return t;
};

describe("applyChanges: applying diff(a, b) to a yields b", () => {
  it("a fret edit", () => { const a = make(), b = clone(a); cells(b)[2][0][0].notes[0].f = 9; roundtrip(a, b); });
  it("a technique that appears and one that disappears", () => {
    const a = make(), b = clone(a); cells(a)[1][0][0].notes[0].palmMute = true; cells(b)[1][0][1].notes[0].hopo = true; roundtrip(a, b);
  });
  it("a beat insertion that keeps the rhythm whole", () => {
    const a = make(), b = clone(a), v = cells(b)[1][0];
    v[1].d = 8; v.splice(2, 0, { id: "nb", d: 8, notes: [{ id: "nn", s: 2, f: 1 }] });
    roundtrip(a, b);
  });
  it("a beat removal that keeps the rhythm whole", () => {
    const a = make(), b = clone(a), v = cells(b)[1][0];
    v[1].d = 2; v.splice(2, 1);
    roundtrip(a, b);
  });
  it("a note added, a note removed, a note moved to another beat", () => {
    const a = make(), b = clone(a);
    cells(b)[0][0][2].notes.push({ id: "n-add", s: 3, f: 2 });
    cells(b)[1][0][1].notes = [];
    const n = cells(b)[3][0][0].notes.pop()!; cells(b)[3][0][2].notes.push(n);
    roundtrip(a, b);
  });
  it("a measure insertion", () => { const a = make(4, 2); roundtrip(a, insertedAt(a, 2)); });
  it("a measure insertion at the start and one at the end", () => { const a = make(4, 2); roundtrip(a, insertedAt(a, 0)); roundtrip(a, insertedAt(a, 4 - 1)); });
  it("a measure removal", () => { const a = make(5, 2), b = clone(a); b.bars.splice(2, 1); b.tracks.forEach(t => t.bars.splice(2, 1)); roundtrip(a, b); });
  it("a section rename", () => {
    const a = make(); a.bars[0].section = "Intro"; a.bars[2].section = "Strofa";
    const b = clone(a); b.bars[2].section = "Verso"; roundtrip(a, b);
  });
  it("tempo, meter and repeat fields", () => {
    const a = make(), b = clone(a); b.bars[1].tempo = 90; b.bars[3].repeatEnd = 2; b.bars[0].tempo = undefined; delete b.bars[0].tempo; roundtrip(a, b);
  });
  it("a title, a track name and a track volume", () => {
    const a = make(4, 2), b = clone(a); b.title = "Nuovo"; b.tracks[1].name = "Basso"; b.tracks[1].volume = 60; roundtrip(a, b);
  });
  it("a track added and a track removed", () => {
    const a = make(4, 2), b = clone(a); b.tracks.pop(); roundtrip(a, b); roundtrip(b, a);
  });
  it("a track added together with a measure inserted", () => {
    const a = make(4, 1), b = insertedAt(a, 1); b.tracks.push({ ...clone(a.tracks[0]), id: "t-new", bars: b.bars.map(() => [[]]) });
    roundtrip(a, b);
  });
  it("beats reordered, several at once, and a beat moved to a second voice", () => {
    const a = make(), b = clone(a); cells(b)[1][0].reverse(); roundtrip(a, b);
    const c = clone(a), moved = cells(c)[2][0].splice(3, 1)[0]; cells(c)[2][0][2].d = 2; moved.d = 1; cells(c)[2].push([moved]); roundtrip(a, c);
  });
  it("a block of bars moved", () => {
    const a = make(6), b = clone(a), order = [0, 3, 4, 1, 2, 5];
    b.bars = order.map(i => clone(a.bars[i])); cells(b).splice(0, 6, ...order.map(i => clone(cells(a)[i])));
    roundtrip(a, b);
  });
  it("two blocks of bars moved, and several notes added to one beat", () => {
    const a = make(6), b = clone(a), order = [4, 5, 2, 3, 0, 1];
    b.bars = order.map(i => clone(a.bars[i])); cells(b).splice(0, 6, ...order.map(i => clone(cells(a)[i])));
    expect(diffSongs(a, b).filter(c => c.kind === "move").length).toBeGreaterThan(1);
    roundtrip(a, b);
    const c = clone(a); cells(c)[1][0][1].notes.push({ id: "x1", s: 3, f: 1 }, { id: "x2", s: 4, f: 2 }); roundtrip(a, c);
  });
  it("a measure inserted and another one moved", () => {
    const a = make(6), m = clone(a), order = [2, 0, 1, 3, 4, 5];
    m.bars = order.map(i => clone(a.bars[i])); cells(m).splice(0, 6, ...order.map(i => clone(cells(a)[i])));
    roundtrip(a, insertedAt(m, 4));
  });
  it("several kinds of change at once on the demo song", () => {
    const a = demoSong(), b = clone(a);
    b.title = "Altro"; cells(b)[1][0][0].notes[0].f += 1; b.bars[2].tempo = 99;
    roundtrip(a, b);
  });
  it("applying no changes returns an equal song and a copy", () => { const a = make(), r = ok(a, []); expect(r.song).toEqual(a); expect(r.song).not.toBe(a); expect(r.applied).toEqual([]); });
});

describe("applyChanges: refusals leave the base untouched", () => {
  const rhythm = () => {
    const a = make(), b = clone(a), v = cells(b)[1][0];
    v[1].d = 8; v.splice(2, 0, { id: "nb", d: 8, notes: [{ id: "nn", s: 2, f: 1 }] });
    return { a, b, cs: diffSongs(a, b) };
  };
  it("only the add of a beat to a full voice is incoherent", () => {
    const { a, cs } = rhythm(), was = JSON.stringify(a), add = cs.find(c => c.kind === "add" && c.scope === "beat")!;
    const r = applyChanges(a, [add]);
    expect(r).toMatchObject({ ok: false, reason: "incoherent", change: add.id });
    expect(JSON.stringify(a)).toBe(was);
  });
  it("only the shortening of a beat is incoherent too, and both together are fine", () => {
    const { a, cs } = rhythm(), short = cs.find(c => c.field === "d")!;
    expect(applyChanges(a, [short])).toMatchObject({ ok: false, reason: "incoherent" });
    expect(applyChanges(a, cs)).toMatchObject({ ok: true });
  });
  it("a bar that was already wrong does not block an unrelated change", () => {
    const a = make(); cells(a)[0][0].pop(); // battuta 1 incompleta fin dall'inizio
    const b = clone(a); cells(b)[2][0][0].notes[0].f = 9;
    expect(applyChanges(a, diffSongs(a, b))).toMatchObject({ ok: true });
  });
  it("a change whose target is absent is dangling", () => {
    const a = make(), b = clone(a); cells(b)[2][0][0].notes[0].f = 9;
    const base = clone(a); cells(base)[2][0][0].notes = [];
    const r = applyChanges(base, diffSongs(a, b));
    expect(r).toMatchObject({ ok: false, reason: "dangling" });
    expect(cells(base)[2][0][0].notes).toEqual([]);
  });
  it("a change into a bar or a track that does not exist is dangling", () => {
    const a = make(4, 2), b = clone(a); cells(b, 1)[2][0][0].notes[0].f = 9;
    const noTrack = clone(a); noTrack.tracks.pop();
    const noBar = clone(a); noBar.bars.splice(2, 1); noBar.tracks.forEach(t => t.bars.splice(2, 1));
    expect(applyChanges(noTrack, diffSongs(a, b))).toMatchObject({ ok: false, reason: "dangling" });
    expect(applyChanges(noBar, diffSongs(a, b))).toMatchObject({ ok: false, reason: "dangling" });
  });
  it("a change whose before value no longer matches is stale, and nothing is relocated", () => {
    const a = make(), b = clone(a); cells(b)[2][0][0].notes[0].f = 9;
    const base = clone(a); cells(base)[2][0][0].notes[0].f = 5;
    const was = JSON.stringify(base), r = applyChanges(base, diffSongs(a, b));
    expect(r).toMatchObject({ ok: false, reason: "stale" });
    expect(JSON.stringify(base)).toBe(was);
  });
  it("a property added where the base already has one is stale", () => {
    const a = make(), b = clone(a); cells(b)[1][0][0].notes[0].palmMute = true;
    const base = clone(a); cells(base)[1][0][0].notes[0].palmMute = true;
    expect(applyChanges(base, diffSongs(a, b))).toMatchObject({ ok: false, reason: "stale" });
  });
  it("removing a note or a measure that was edited meanwhile is stale", () => {
    const a = make(4, 1), b = clone(a); cells(b)[1][0][1].notes = [];
    const edited = clone(a); cells(edited)[1][0][1].notes[0].f = 7;
    expect(applyChanges(edited, diffSongs(a, b))).toMatchObject({ ok: false, reason: "stale" });
    const c = clone(a); c.bars.splice(2, 1); cells(c).splice(2, 1);
    const touched = clone(a); cells(touched)[2][0][0].notes[0].f = 3;
    expect(applyChanges(touched, diffSongs(a, c))).toMatchObject({ ok: false, reason: "stale" });
  });
  it("removing a bar whose own properties changed meanwhile, or a track that changed, is stale", () => {
    const a = make(4, 2), b = clone(a); b.bars.splice(1, 1); b.tracks.forEach(t => t.bars.splice(1, 1));
    const tempo = clone(a); tempo.bars[1].tempo = 77;
    expect(applyChanges(tempo, diffSongs(a, b))).toMatchObject({ ok: false, reason: "stale" });
    const gone = clone(a); gone.tracks.pop();
    const renamed = clone(a); renamed.tracks[1].name = "Altro";
    const d = clone(a); d.tracks.pop();
    expect(applyChanges(renamed, diffSongs(a, d))).toMatchObject({ ok: false, reason: "stale" });
    expect(applyChanges(gone, diffSongs(a, d))).toMatchObject({ ok: false, reason: "dangling" });
  });
  it("adding a beat that the bar already has is stale", () => {
    const a = make(), b = clone(a), v = cells(b)[1][0]; v[1].d = 8; v.splice(2, 0, { id: "nb", d: 8, notes: [] });
    const base = clone(b);
    expect(applyChanges(base, diffSongs(a, b).filter(c => c.kind === "add"))).toMatchObject({ ok: false, reason: "stale" });
  });
  it("adding what the base already has is stale", () => {
    const a = make(), b = clone(a); cells(b)[0][0][2].notes.push({ id: "n-add", s: 3, f: 2 });
    expect(applyChanges(b, diffSongs(a, b))).toMatchObject({ ok: false, reason: "stale" });
  });
  it("a track that arrives without the measures it needs is incoherent", () => {
    const a = make(4, 1), b = insertedAt(a, 1); b.tracks.push({ ...clone(a.tracks[0]), id: "t-new", bars: b.bars.map(() => [[]]) });
    const add = diffSongs(a, b).find(c => c.scope === "track")!;
    expect(applyChanges(a, [add])).toMatchObject({ ok: false, reason: "incoherent" });
  });
  it("one bad change refuses the whole set and names that change", () => {
    const a = make(), b = clone(a); cells(b)[0][0][0].notes[0].f = 1; cells(b)[2][0][0].notes[0].f = 9;
    const base = clone(a); cells(base)[2][0][0].notes[0].f = 5;
    const cs = diffSongs(a, b), bad = cs.find(c => c.bar === 2)!;
    expect(applyChanges(base, cs)).toMatchObject({ ok: false, reason: "stale", change: bad.id });
  });
  it("one occurrence of a linked section cannot change alone", () => {
    const a = make(4); a.bars[0].section = "A"; a.bars[0].link = "L"; a.bars[2].section = "A"; a.bars[2].link = "L";
    cells(a)[2] = plain(cells(a)[0]); cells(a)[3] = plain(cells(a)[1]); ensureIds(a);
    expect(validateSong(a)).toEqual([]);
    const b = clone(a); cells(b)[0][0][0].notes[0].f = 9; cells(b)[2][0][0].notes[0].f = 9;
    const cs = diffSongs(a, b);
    expect(cs).toHaveLength(2);
    expect(applyChanges(a, [cs[0]])).toMatchObject({ ok: false, reason: "incoherent" });
    expect(applyChanges(a, cs)).toMatchObject({ ok: true });
  });
});

describe("applyChanges: the order of the tracks", () => {
  const order = (s: Song, o: number[]): Song => ({ ...clone(s), tracks: o.map(i => clone(s.tracks[i])) });
  it("one track moved, several moved, all reversed", () => {
    const a = make(4, 4);
    roundtrip(a, order(a, [1, 2, 0, 3]));
    roundtrip(a, order(a, [3, 0, 2, 1]));
    roundtrip(a, order(a, [3, 2, 1, 0]));
  });
  it("a reorder together with a track added and a track removed", () => {
    const a = make(4, 4), b = order(a, [2, 0, 1]), fresh = clone(a.tracks[3]); fresh.id = "fresh"; fresh.name = "Nuova"; b.tracks.splice(1, 0, fresh);
    roundtrip(a, b);
  });
  it("a reorder together with an edit of a note in the moved track", () => {
    const a = make(4, 3), b = order(a, [2, 0, 1]); cells(b, 0)[1][0][0].notes[0].f = 9;
    roundtrip(a, b);
  });
  it("a track that is no longer in the song is dangling and the song is unchanged", () => {
    const a = make(4, 3), cs = diffSongs(a, order(a, [1, 2, 0])), base = clone(a);
    base.tracks = base.tracks.filter(t => t.id !== cs[0].target);
    expect(applyChanges(base, cs)).toMatchObject({ ok: false, reason: "dangling", change: cs[0].id });
  });
});

describe("validateSong", () => {
  it("accepts the demo song and an empty bar", () => { expect(validateSong(demoSong())).toEqual([]); expect(validateSong(make())).toEqual([]); });
  it("reports rhythm when a voice does not fill its closed bar, too short or too long", () => {
    const s = make(); cells(s)[1][0].pop(); cells(s)[2][0].push(bt(4));
    expect(validateSong(s).map(f => `${f.code}:${f.at}`).sort()).toEqual([`rhythm:${s.bars[1].id}`, `rhythm:${s.bars[2].id}`].sort());
  });
  it("an empty voice is not a rhythm error", () => { const s = make(); cells(s)[1] = [[]]; expect(validateSong(s)).toEqual([]); });
  it("reports dangling when a bar keeps apart a track that is gone", () => {
    const s = make(2, 1); s.bars[0].apart = ["gone"];
    expect(validateSong(s)).toEqual([{ code: "dangling", at: s.bars[0].id }]);
  });
  it("reports structure when a track has a different number of bars", () => {
    const s = make(); cells(s).pop();
    expect(validateSong(s)).toEqual([{ code: "structure", at: s.tracks[0].id }]);
  });
  it("reports structure when an identity repeats or a note uses a string the track lacks", () => {
    const s = make(); cells(s)[1][0][0].id = cells(s)[0][0][0].id;
    expect(validateSong(s).map(f => f.code)).toEqual(["structure"]);
    const t = make(); cells(t)[1][0][0].notes[0].s = 9;
    expect(validateSong(t).map(f => f.code)).toEqual(["structure"]);
  });
  it("reports structure when occurrences of a linked section differ, apart tracks excepted", () => {
    const s = make(4, 2); s.bars[0].section = "A"; s.bars[0].link = "L"; s.bars[2].section = "A"; s.bars[2].link = "L";
    cells(s)[0] = clone(cells(s)[2]); cells(s)[1] = clone(cells(s)[3]); cells(s, 1)[0] = clone(cells(s, 1)[2]); cells(s, 1)[1] = clone(cells(s, 1)[3]);
    ensureIds(s);
    expect(validateSong(s)).toEqual([]);
    cells(s, 0)[2][0][0].notes[0].f = 11;
    expect(validateSong(s).map(f => f.code)).toEqual(["structure"]);
    s.bars[2].apart = [s.tracks[0].id];
    expect(validateSong(s)).toEqual([]);
  });
  it("does not change the song, and reads a song that was mutated after an earlier read", () => {
    const s = make(); expect(validateSong(s)).toEqual([]); cells(s)[1][0].pop();
    expect(validateSong(s)).toHaveLength(1);
  });
});
