import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));

import { Player } from "./audio";
import { toOccurrences } from "./core/playback";
import { bt, songOf } from "./fixtures";
import { Q, newTrack, type Song } from "./model";

type Snd = { at: number; len: number | null; gain: number; kind: string; midi: number };
type Inside = { scheduleBar: (o: unknown, at: number, from: number) => number; queue: Snd[]; seq: unknown[] };
const song = (): Song => songOf([Array.from({ length: 4 }, () => [[bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0")]])]);
const play = (s: Song, pct: number, bar = 1, from = 0, p = new Player(() => s)) => {
  const i = p as unknown as Inside, seq = toOccurrences(s);
  i.seq = seq; p.humanize = pct; i.queue = [];
  i.scheduleBar(seq.find(x => x.bar === bar)!, 10, from);
  return i.queue.filter(q => q.kind !== "click").map(q => ({ at: q.at, len: q.len, gain: q.gain, midi: q.midi }));
};
const MAX = (Q / 32) * (0.5 / Q);

describe("playback humanization", () => {
  it("defaults to none", () => expect(new Player(() => song()).humanize).toBe(0));
  it("amount 0 plays the written grid", () => {
    const a = play(song(), 0), b = play(song(), 0);
    expect(a.map(x => x.at)).toEqual([10, 10.5, 11, 11.5]);
    expect(a).toEqual(b);
  });
  it("moves the attacks by a bounded amount and leaves the releases where they were", () => {
    const grid = play(song(), 0), h = play(song(), 100);
    expect(h.some((x, i) => x.at !== grid[i].at)).toBe(true);
    h.forEach((x, i) => {
      expect(Math.abs(x.at - grid[i].at)).toBeLessThanOrEqual(MAX + 1e-9);
      expect(x.at + x.len!).toBeCloseTo(grid[i].at + grid[i].len!, 9);
    });
  });
  it("changes the loudness within the bound of the plan", () => {
    const grid = play(song(), 0), h = play(song(), 100);
    expect(h.some((x, i) => x.gain !== grid[i].gain)).toBe(true);
    h.forEach((x, i) => { const r = x.gain / grid[i].gain; expect(r).toBeGreaterThan(0.8); expect(r).toBeLessThan(1.19); });
  });
  it("is the same every time", () => expect(play(song(), 70)).toEqual(play(song(), 70)));
  it("keeps the notes of a chord together", () => {
    const s = songOf([Array.from({ length: 4 }, () => [[bt(4, "1/0 2/0 3/0"), bt(4, "1/0 2/0 3/0"), bt(4, "1/0 2/0 3/0"), bt(4, "1/0 2/0 3/0")]])]);
    const grid = play(s, 0), h = play(s, 100);
    for (let k = 0; k < 4; k++) {
      const d = [0, 1, 2].map(j => +(h[k * 3 + j].at - grid[k * 3 + j].at).toFixed(9));
      expect(new Set(d).size).toBe(1);
    }
  });
  it("percussion keeps its time and changes only its level", () => {
    const s = song(); s.tracks[0] = newTrack("drums", "D", 4, "#000"); s.tracks[0].bars = Array.from({ length: 4 }, () => [[bt(4, "1/38"), bt(4, "1/38"), bt(4, "1/38"), bt(4, "1/38")]]);
    const grid = play(s, 0), h = play(s, 100);
    expect(h.map(x => x.at)).toEqual(grid.map(x => x.at));
    expect(h.some((x, i) => x.gain !== grid[i].gain)).toBe(true);
  });
  it("does not start a note before the point where playback begins", () => {
    for (let k = 0; k < 6; k++) {
      const s = song(), h = play(s, 100, 1, k % 4 * 0 + 2 * Q);
      expect(h.every(x => x.at >= 10 - 1e-9)).toBe(true);
    }
  });
  it("a staccato note keeps a positive length even when pushed late", () => {
    const s = songOf([Array.from({ length: 4 }, () => [[bt(64, "1/0 s"), bt(4), bt(4), bt(4)]])]);
    for (const x of play(s, 100)) expect(x.len!).toBeGreaterThan(0);
  });
  it("follows a change of the amount on the same player", () => {
    const s = song(), p = new Player(() => s), a = play(s, 0, 1, 0, p), b = play(s, 100, 1, 0, p), c = play(s, 0, 1, 0, p);
    expect(b.map(x => x.at)).not.toEqual(a.map(x => x.at));
    expect(c).toEqual(a);
  });
  it("follows a change from one amount to another", () => {
    const s = song(), p = new Player(() => s), a = play(s, 100, 1, 0, p), b = play(s, 30, 1, 0, p);
    expect(b.map(x => x.at)).not.toEqual(a.map(x => x.at));
    expect(b.map(x => x.at)).toEqual(play(s, 30).map(x => x.at));
  });
  it("a note cut short by the end of the playback keeps a positive length however late it is pushed", () => {
    const s = songOf(Array.from({ length: 8 }, () => Array.from({ length: 4 }, () => [[bt(4, "1/0"), bt(4), bt(4), bt(4)]])));
    const p = new Player(() => s), i = p as unknown as Inside & { scheduleBar: (o: unknown, at: number, from: number, launch: null, end: number) => number };
    i.seq = toOccurrences(s); p.humanize = 100; i.queue = [];
    i.scheduleBar(i.seq[1], 10, 0, null, 5);
    const notes = i.queue.filter(q => q.kind !== "click");
    expect(notes).toHaveLength(8);
    for (const n of notes) expect(n.len!).toBeGreaterThan(0);
  });
  it("follows the song when it is edited", () => {
    const s = song(), p = new Player(() => s), a = play(s, 100, 1, 0, p);
    s.tracks[0].bars[1][0][1] = bt(4, "1/5");
    (p as unknown as { reseq(song: Song): void }).reseq(s);
    const b = play(s, 100, 1, 0, p);
    expect(b[1].midi).not.toBe(a[1].midi);
  });
});
