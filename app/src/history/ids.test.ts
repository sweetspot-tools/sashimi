import { beforeEach, describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Song, demoSong, ensureIds } from "../model";
import { restore, snapshot } from "../snapshot";
import { copy, paste, redo, refresh, setFret, st, undo } from "../state";
import { createAlternative, createGroup, setActive } from "../experiments/lifecycle";
import { route } from "../experiments/route";
import { workingView } from "../experiments/view";
import { findNote, stripIds } from "./ids";

const idsOf = (s: Song): string[] => {
  const out: string[] = [];
  for (const b of s.bars) if (b.id) out.push(b.id);
  for (const t of s.tracks) {
    out.push(t.id);
    for (const cell of t.bars) for (const v of cell) for (const b of v) { if (b.id) out.push(b.id); for (const n of b.notes) if (n.id) out.push(n.id); }
  }
  return out;
};
const reset = (song: Song) => {
  ensureIds(song);
  st.song = song; st.undo = []; st.redo = []; st.anchor = null; st.structural = null; st.clipboard = null; st.hint = "";
  st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 };
  refresh(true);
};
const four = () => songOf([[...[0, 1, 2, 3].map(i => [[bt(4, `6/${i}`), bt(4, "5/2"), bt(4), bt(4)]])]]);
const note = (s: Song, bar: number, beat = 0) => s.tracks[0].bars[bar][0][beat].notes[0];

describe("ensureIds", () => {
  it("gives every bar, track, beat and note a unique id and is idempotent", () => {
    const s = demoSong(); ensureIds(s);
    const a = idsOf(s), notes = s.tracks.flatMap(t => t.bars.flat(2).flatMap(b => b.notes)), beats = s.tracks.flatMap(t => t.bars.flat(2));
    expect(notes.every(n => n.id) && beats.every(b => b.id)).toBe(true);
    expect(new Set(a).size).toBe(a.length);
    const copy = JSON.stringify(s); ensureIds(s);
    expect(JSON.stringify(s)).toBe(copy);
  });
  it("a copy placed before the original does not take its identity", () => {
    const s = four(); ensureIds(s);
    const original = s.tracks[0].bars[1][0][0], id = original.id!, nid = original.notes[0].id!;
    const dup = structuredClone(original);
    s.tracks[0].bars[0][0].unshift(dup); // la copia viene prima nell'ordine del brano
    ensureIds(s, new Set<object>([original, original.notes[0]]));
    expect(original.id).toBe(id); expect(original.notes[0].id).toBe(nid);
    expect(dup.id).not.toBe(id); expect(dup.notes[0].id).not.toBe(nid);
    const all = idsOf(s); expect(new Set(all).size).toBe(all.length);
  });
});

describe("identities across snapshots and history", () => {
  it("survive snapshot and restore", () => {
    const s = four(); ensureIds(s);
    const r = restore(snapshot(s, null), s);
    expect(note(r, 0).id).toBe(note(s, 0).id); expect(r.tracks[0].bars[0][0][0].id).toBe(s.tracks[0].bars[0][0][0].id);
  });
  it("a changed id is a changed note for the snapshot", () => {
    const s = four(); ensureIds(s);
    const a = snapshot(s, null); note(s, 0).id = "other";
    expect(snapshot(s, a)).not.toBe(a);
  });
  beforeEach(() => reset(four()));
  it("survive an edit, undo and redo, and an untouched note keeps its id", () => {
    const keep = note(st.song, 2).id!, edited = note(st.song, 0).id!;
    setFret(7);
    expect(note(st.song, 0).f).toBe(7); expect(note(st.song, 0).id).toBe(edited); expect(note(st.song, 2).id).toBe(keep);
    undo(); expect(note(st.song, 0).f).toBe(0); expect(note(st.song, 0).id).toBe(edited); expect(note(st.song, 2).id).toBe(keep);
    redo(); expect(note(st.song, 0).f).toBe(7); expect(note(st.song, 0).id).toBe(edited);
  });
  it("a new note gets an id when it is typed", () => {
    st.cur.beat = 2; setFret(4, 3);
    const n = st.song.tracks[0].bars[0][0][2].notes[0];
    expect(n.id).toBeTruthy(); expect(st.song.tracks[0].bars[0][0][2].id).toBeTruthy();
  });
});

describe("paste", () => {
  beforeEach(() => reset(four()));
  it("stripIds removes ids from beats and notes and leaves the originals alone", () => {
    const beats = [structuredClone(st.song.tracks[0].bars[0][0][0])], out = stripIds(beats);
    expect(out[0].id).toBeUndefined(); expect(out[0].notes[0].id).toBeUndefined();
    expect(beats[0].id).toBeTruthy();
  });
  it("a pasted copy gets a new identity and the original keeps its place", () => {
    const oldId = note(st.song, 0).id!;
    copy(); st.cur.bar = 1; st.cur.beat = 0; paste();
    expect(findNote(st.song, oldId)).toEqual({ track: 0, bar: 0, voice: 0, beat: 0, note: 0 });
    const all = idsOf(st.song); expect(new Set(all).size).toBe(all.length);
    expect(st.song.tracks[0].bars[1][0].flatMap(b => b.notes).every(n => n.id)).toBe(true);
  });
});

describe("findNote", () => {
  it("locates a note by id and answers null for an unknown id", () => {
    const s = four(); ensureIds(s);
    expect(findNote(s, note(s, 3, 1).id!)).toEqual({ track: 0, bar: 3, voice: 0, beat: 1, note: 0 });
    expect(findNote(s, "missing")).toBeNull();
  });
});

describe("linked sections", () => {
  const linked = () => {
    const s = songOf([[...[0, 1, 0, 1].map(i => [[bt(4, `6/${i}`), bt(4, "5/2"), bt(4), bt(4)]])]]);
    s.bars[0].section = "A"; s.bars[0].link = "L"; s.bars[2].section = "B"; s.bars[2].link = "L";
    return s;
  };
  it("an edit in one occurrence keeps the other occurrence's ids and repeats none", () => {
    reset(linked());
    const mine = note(st.song, 0).id!, twin = note(st.song, 2).id!, twinBeat = st.song.tracks[0].bars[2][0][0].id!;
    expect(mine).not.toBe(twin);
    setFret(9);
    expect(note(st.song, 0).f).toBe(9); expect(note(st.song, 2).f).toBe(9);
    expect(note(st.song, 0).id).toBe(mine); expect(note(st.song, 2).id).toBe(twin); expect(st.song.tracks[0].bars[2][0][0].id).toBe(twinBeat);
    const all = idsOf(st.song); expect(new Set(all).size).toBe(all.length);
  });
});

describe("demo and experiments", () => {
  it("the demo song shares no object between positions, so no two places can hold one identity", () => {
    const s = demoSong(), seen = new Set<object>();
    let repeats = 0;
    for (const t of s.tracks) for (const cell of t.bars) for (const v of cell) for (const b of v) { for (const x of [b, ...b.notes]) { if (seen.has(x)) repeats++; seen.add(x); } }
    expect(repeats).toBe(0);
  });
  it("an alternative written without note identities still accepts an edit elsewhere", () => {
    const s = four(); ensureIds(s);
    const g = createGroup({ groups: [] }, s, { kind: "measures", fromBar: s.bars[1].id!, toBar: s.bars[1].id!, tracks: "all" }), gid = g.groups[0].id;
    const r = createAlternative(g, s, gid, "original");
    const cell = [[bt(4, "6/9"), bt(4), bt(4), bt(4)]]; // senza identità, come le scrive chi non le conosce
    r.exp.groups[0].alternatives[0].changes = [{ op: "cell", bar: s.bars[1].id!, track: s.tracks[0].id, cell }];
    const exp = setActive(r.exp, gid, r.id), before = structuredClone(workingView(s, exp));
    ensureIds(before); // l'editor fotografa la vista dopo aver dato le identità mancanti, anche alla cella scritta senza
    const after = structuredClone(before);
    after.tracks[0].bars[3][0][0].notes[0].f = 5;
    const out = route(s, exp, before, after);
    expect("error" in out).toBe(false);
  });
  it("a linked edit that adds a note keeps ids unique", () => {
    reset(songOf([[...[0, 1, 0, 1].map(i => [[bt(4, `6/${i}`), bt(4, "5/2"), bt(4), bt(4)]])]]));
    st.song.bars[0].section = "A"; st.song.bars[0].link = "L"; st.song.bars[2].section = "B"; st.song.bars[2].link = "L"; refresh(true);
    setFret(4, 3);
    const all = idsOf(st.song); expect(new Set(all).size).toBe(all.length);
    expect(st.song.tracks[0].bars[2][0][0].notes).toHaveLength(2);
    expect(st.song.tracks[0].bars[2][0][0].notes.every(n => n.id)).toBe(true);
  });
});
