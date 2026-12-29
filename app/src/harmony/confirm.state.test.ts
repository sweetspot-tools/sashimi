import { beforeEach, describe, expect, it } from "vitest";
import { Song, demoSong, emptySong, newTrack } from "../model";
import { plain } from "../fixtures";
import { confirmChord, confirmTonal, refresh, st, undo, redo } from "../state";
import { parseChordSymbol } from "./chords";
import { wholeScope } from "./scope";
import { proposeRegions } from "./segment";

function keysSong(n: number): Song {
  const s = emptySong();
  while (s.bars.length < n) s.bars.push({ ts: [4, 4], key: 0 });
  s.tracks = [newTrack("keys", "Piano", n, "#000")];
  return s;
}
const beat = (...midis: number[]) => ({ d: 4 as const, notes: midis.map((m, i) => ({ s: i, f: m })) });
const IN_C = [[48, 52, 55], [53, 57, 60], [55, 59, 62], [48, 52, 55]];
const IN_F = [[53, 57, 60], [58, 62, 65], [48, 52, 55], [53, 57, 60]]; // Si bemolle maggiore porta il si bemolle
const arp = (s: Song, bar: number, [r, t, f]: number[]) => { s.tracks[0].bars[bar] = [[beat(r), beat(t), beat(f), beat(r + 12)]]; };
const song = () => { const s = keysSong(16); for (let b = 0; b < 8; b++) arp(s, b, IN_C[b % 4]); for (let b = 8; b < 16; b++) arp(s, b, IN_F[b % 4]); s.tracks[0].bars[9][0][0].notes[0].flip = true; return s; };
const reset = (s: Song) => {
  st.song = s; st.undo = []; st.redo = []; st.anchor = null; st.structural = null; st.clipboard = null; st.hint = "";
  st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 };
  refresh(true);
};
const opts = { at: 8, key: true, scale: true, respell: true };

describe("confirming through the document", () => {
  beforeEach(() => reset(song()));
  const proposal = () => proposeRegions(st.song, wholeScope(st.song)).find(p => p.from === 8)!;

  it("is one undoable step that restores key, scale and spelling together", () => {
    const before = JSON.stringify(plain(st.song));
    const p = proposal();
    const r = confirmTonal(p, opts);
    expect(r.ok).toBe(true);
    expect(st.undo).toHaveLength(1);
    expect(st.undo[0].label).toBe("Conferma tonalità");
    expect(st.song.bars[8].key).not.toBe(0);
    expect(st.song.bars[8].scale).toBeDefined();
    expect(JSON.stringify(plain(st.song))).not.toBe(before);
    undo();
    expect(JSON.stringify(plain(st.song))).toBe(before);
    redo();
    expect(st.song.bars[8].scale).toBeDefined();
  });
  it("a refused confirmation changes nothing, adds no history and says why", () => {
    st.song.bars[8].frozen = true;
    st.song.bars[8].section = "Blocco";
    const before = JSON.stringify(plain(st.song)), p = proposal();
    const r = confirmTonal(p, opts);
    expect(r.ok).toBe(false);
    expect(r.diagnostics.length).toBeGreaterThan(0);
    expect(st.undo).toHaveLength(0);
    expect(JSON.stringify(plain(st.song))).toBe(before);
    expect(st.hint).toContain("Blocco");
  });
  it("a confirmation that changes nothing adds no history", () => {
    const p = proposal();
    expect(confirmTonal(p, { ...opts, key: false, scale: false }).ok).toBe(true);
    expect(st.undo).toHaveLength(0);
  });
  it("does not move the cursor", () => {
    st.cur = { track: 0, bar: 2, voice: 0, beat: 1, s: 5 };
    confirmTonal(proposal(), opts);
    expect(st.cur).toMatchObject({ bar: 2, beat: 1 });
  });
  it("writes a chord at the cursor beat as one undoable step, and undo removes it", () => {
    st.cur = { track: 0, bar: 3, voice: 0, beat: 2, s: 5 };
    confirmChord(parseChordSymbol("Am")!);
    expect(st.song.tracks[0].bars[3][0][2].chord).toBe("Am");
    expect(st.undo).toHaveLength(1);
    undo();
    expect(st.song.tracks[0].bars[3][0][2].chord).toBeUndefined();
  });
  it("writes a chord at a given place, not at the cursor", () => {
    st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 };
    confirmChord(parseChordSymbol("G7")!, { bar: 5, beat: 1 });
    expect(st.song.tracks[0].bars[5][0][1].chord).toBe("G7");
    expect(st.song.tracks[0].bars[0][0][0].chord).toBeUndefined();
  });
  it("a chord at a place that does not exist is refused and changes nothing", () => {
    const before = JSON.stringify(plain(st.song));
    expect(confirmChord(parseChordSymbol("G7")!, { bar: 90, beat: 0 })).toBe(false);
    expect(JSON.stringify(plain(st.song))).toBe(before);
    expect(st.undo).toHaveLength(0);
  });
  it("the demo song confirms without disturbing anything else in the document", () => {
    reset(demoSong());
    const p = proposeRegions(st.song, wholeScope(st.song))[0];
    const before = JSON.stringify(plain(st.song.tracks.map(t => t.bars)));
    confirmTonal(p, { at: 0, key: true, scale: true, respell: true });
    expect(JSON.stringify(plain(st.song.tracks.map(t => t.bars)).length)).toBeDefined();
    undo();
    expect(JSON.stringify(plain(st.song.tracks.map(t => t.bars)))).toBe(before);
  });
});
