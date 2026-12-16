import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song, ensureIds } from "../model";
import { PlayerLike, playComparison, slice } from "./playback";

const bar = (f: number): Beat[][] => [[bt(4, `6/${f}`), bt(4, "5/2"), bt(4), bt(4)]];
const make = (n = 10): Song => { const s = songOf([Array.from({ length: n }, (_, i) => bar(i)), Array.from({ length: n }, (_, i) => bar(i))]); ensureIds(s); return s; };

describe("slice", () => {
  it("takes the bars of the span, in every track, as a song of its own", () => {
    const s = make(), part = slice(s, [3, 5]);
    expect(part.bars.map(b => b.id)).toEqual(s.bars.slice(3, 6).map(b => b.id));
    expect(part.tracks.map(t => t.bars.length)).toEqual([3, 3]);
    expect(part.tracks[1].bars[0]).toBe(s.tracks[1].bars[3]);
    expect(part.tracks[0].name).toBe(s.tracks[0].name);
    // the song it came from is not touched
    expect(s.bars).toHaveLength(10);
  });
  it("the tempo in force at the start of the span moves to its first bar", () => {
    const s = make(); s.bars.forEach(b => delete b.tempo); s.bars[0].tempo = 90; s.bars[3].tempo = 140;
    expect(slice(s, [1, 2]).bars[0].tempo).toBe(90);
    expect(slice(s, [4, 5]).bars[0].tempo).toBe(140);
    expect(slice(s, [3, 4]).bars.map(b => b.tempo)).toEqual([140, undefined]);
    expect(s.bars[1].tempo).toBeUndefined();
  });
  it("with no tempo written anywhere the span has none either", () => {
    const s = make(); s.bars.forEach(b => delete b.tempo);
    expect(slice(s, [2, 3]).bars[0].tempo).toBeUndefined();
  });
  it("repeats and endings are dropped, so the span plays once", () => {
    const s = make(); Object.assign(s.bars[2], { repeatStart: true, ending: 1 }); Object.assign(s.bars[3], { repeatEnd: 2 });
    const part = slice(s, [2, 3]);
    for (const b of part.bars) { expect(b.repeatStart).toBeUndefined(); expect(b.repeatEnd).toBeUndefined(); expect(b.ending).toBeUndefined(); }
    expect(s.bars[2].repeatStart).toBe(true);
  });
  it("a single bar is a song of one bar", () => {
    expect(slice(make(), [7, 7]).bars).toHaveLength(1);
  });
});

function fake() {
  const players: (PlayerLike & { songs: Song[]; played: number; stopped: number })[] = [];
  const make_ = (song: () => Song) => {
    const p = { songs: [] as Song[], played: 0, stopped: 0, onStop: () => {}, onError: (_m: string) => {}, play() { p.played++; p.songs.push(song()); }, stop() { p.stopped++; p.onStop(); } };
    players.push(p); return p;
  };
  return { players, make: make_ };
}
const plan = (s: Song) => [{ song: s, bars: [0, 1] as [number, number] }, { song: s, bars: [4, 4] as [number, number] }, { song: s, bars: [7, 8] as [number, number] }];

describe("playComparison", () => {
  it("starts the first piece at once and the next one only when the previous stops", () => {
    const f = fake(), s = make(); let done = 0;
    playComparison(plan(s), f.make, () => done++);
    expect(f.players).toHaveLength(1);
    f.players[0].onStop(); expect(f.players).toHaveLength(2);
    f.players[1].onStop(); expect(f.players).toHaveLength(3);
    expect(done).toBe(0);
    f.players[2].onStop();
    expect(done).toBe(1);
    expect(f.players.map(p => p.played)).toEqual([1, 1, 1]);
    expect(f.players.map(p => p.songs[0].bars.length)).toEqual([2, 1, 2]);
  });
  it("a player that stops twice does not start the next piece twice", () => {
    const f = fake();
    playComparison(plan(make()), f.make);
    f.players[0].onStop(); f.players[0].onStop();
    expect(f.players).toHaveLength(2);
  });
  it("stop ends everything: the piece in play stops, the others never start, done is called once", () => {
    const f = fake(); let done = 0;
    const run = playComparison(plan(make()), f.make, () => done++);
    run.stop();
    expect(f.players).toHaveLength(1);
    expect(f.players[0].stopped).toBe(1);
    expect(done).toBe(1);
    run.stop();
    expect(done).toBe(1);
  });
  it("an error in a piece ends the comparison", () => {
    const f = fake(); let done = 0;
    playComparison(plan(make()), f.make, () => done++);
    f.players[0].onError("no audio");
    expect(done).toBe(1);
    f.players[0].onStop();
    expect(f.players).toHaveLength(1);
  });
  it("an empty plan ends at once", () => {
    const f = fake(); let done = 0;
    playComparison([], f.make, () => done++);
    expect(done).toBe(1);
    expect(f.players).toHaveLength(0);
  });
  it("a piece plays the slice, not the whole song", () => {
    const f = fake(), s = make(); s.bars[2].tempo = 77;
    playComparison([{ song: s, bars: [3, 4] }], f.make);
    expect(f.players[0].songs[0].bars[0].tempo).toBe(77);
  });
});
