import { describe, expect, it } from "vitest";
import { Q, barTicks, demoSong, newTrack, type Song } from "../model";
import { compile } from "./compile";
import { build } from "./fixtures";
import type { Id } from "./ids";
import { playbackRange, tickSeconds, toOccurrences } from "./playback";
import { rat } from "./rational";

const A = "g:A" as Id, B = "g:B" as Id;
/** L'algoritmo del lettore prima del compilatore, per confronto. */
function legacy(song: Song) {
  const order: number[] = [];
  let start = 0, pass = 1;
  for (let i = 0; i < song.bars.length && order.length < 5000; ) {
    const b = song.bars[i];
    if (b.repeatStart && i !== start) { start = i; pass = 1; }
    if (b.ending && !b.ending.includes(pass)) { i++; continue; }
    order.push(i);
    if (b.repeatEnd && pass < b.repeatEnd) { pass++; i = start; continue; }
    if (b.repeatEnd && !song.bars[i + 1]?.ending) { start = i + 1; pass = 1; }
    i++;
  }
  let t = 0;
  return order.map(bar => {
    let bpm = 120;
    for (let j = bar; j >= 0; j--) if (song.bars[j].tempo) { bpm = song.bars[j].tempo!; break; }
    const spq = 60 / bpm, dur = (barTicks(song.bars[bar]) / Q) * spq, o = { bar, start: t, dur, spq };
    t += dur;
    return o;
  });
}
/** Due gruppi: A resta in accordo con B fino al punto `p`, poi la seconda ancora `x` cade in posti diversi. */
const split = () => build([{
  [A]: { bars: [[4, 4], [4, 4], [4, 4], [4, 4], [4, 4], [4, 4]], anchors: [["p", 4, rat(0)], ["x", 5, rat(0)]] },
  [B]: { bars: [[4, 4], [4, 4], [4, 4], [4, 4], [3, 4], [4, 4]], anchors: [["p", 4, rat(0)], ["x", 5, rat(0)]] },
}]);

describe("playback range", () => {
  it("combined playback stops at the first incompatible sync point with SYNC_MISMATCH", () => {
    const r = playbackRange(compile(split()), "combined");
    expect(r.stoppedAt).toEqual(rat(4));
    expect(r.diagnostic!.code).toBe("SYNC_MISMATCH");
    expect(r.occurrences.filter(o => o.groupId === A)).toHaveLength(4);
    expect(r.occurrences.filter(o => o.groupId === B)).toHaveLength(4);
  });

  it("solo playback of either group plays to its own end", () => {
    const plan = compile(split());
    for (const g of [A, B]) {
      const r = playbackRange(plan, { solo: g });
      expect(r.stoppedAt).toBeNull();
      expect(r.diagnostic).toBeNull();
      expect(r.occurrences).toHaveLength(6);
    }
  });

  it("compatible groups play together without a limit", () => {
    const r = playbackRange(compile(build([{ [A]: { bars: [[4, 4], [4, 4]] }, [B]: { bars: [[4, 4], [4, 4]] } }])), "combined");
    expect(r.stoppedAt).toBeNull();
    expect(r.occurrences).toHaveLength(4);
  });
});

/** La partenza dei giri è una cosa nuova: il vecchio lettore non la conosceva, il resto deve coincidere. */
const withoutPass = (list: ReturnType<typeof toOccurrences>) => list.map(({ pass: _pass, ...rest }) => rest);
describe("toOccurrences", () => {
  it("names the pass each bar plays in", () => {
    const s = demoSong();
    for (const b of s.bars) { delete b.repeatStart; delete b.repeatEnd; delete b.ending; }
    s.bars[0].repeatStart = true; s.bars[1].repeatEnd = 3;
    expect(toOccurrences(s).slice(0, 6).map(o => `${o.bar}.${o.pass}`)).toEqual(["0.1", "1.1", "0.2", "1.2", "0.3", "1.3"]);
    expect(toOccurrences(s)[6].pass).toBe(1);
  });
  it("equals the previous player expansion for the demo song", () => {
    expect(withoutPass(toOccurrences(demoSong()))).toEqual(legacy(demoSong()));
  });

  it("tempo from Bar.tempo is preserved: bar 8 of the demo starts at 116 bpm", () => {
    const o = toOccurrences(demoSong()).find(x => x.bar === 8)!;
    expect(o.spq).toBeCloseTo(60 / 116, 9);
  });

  it("repeats, endings and a tempo inside a repeated passage match the previous expansion", () => {
    const s = demoSong();
    s.bars[2].repeatStart = true; s.bars[4].repeatEnd = 3; s.bars[3].tempo = 90;
    expect(withoutPass(toOccurrences(s))).toEqual(legacy(s));
  });

  it("a repeat that starts in one section and ends in the next plays like the previous expansion", () => {
    const s = demoSong();
    s.bars[0].repeatStart = true; s.bars[2].section = "Ponte"; s.bars[3].repeatEnd = 2;
    const bars = toOccurrences(s).map(o => o.bar);
    expect(bars.slice(0, 8)).toEqual([0, 1, 2, 3, 0, 1, 2, 3]);
    expect(withoutPass(toOccurrences(s))).toEqual(legacy(s));
  });

  it("a second ending that opens a new section is still played", () => {
    const s = demoSong();
    s.bars[0].repeatStart = true; s.bars[1].repeatEnd = 2; s.bars[1].ending = [1]; s.bars[2].ending = [2]; s.bars[2].section = "Finale";
    expect(withoutPass(toOccurrences(s))).toEqual(legacy(s));
    expect(toOccurrences(s).map(o => o.bar).slice(0, 5)).toEqual([0, 1, 0, 2, 3]);
  });

  it("a very long song is not cut at 5000 bars", () => {
    const s = demoSong();
    s.bars[0].repeatStart = true; s.bars[s.bars.length - 1].repeatEnd = 2000;
    expect(toOccurrences(s).length).toBeGreaterThan(5000);
  });

  it("does not need any note: a song without tracks expands the same", () => {
    const s = demoSong(), bare = { ...s, tracks: [newTrack("electric", "", s.bars.length, "#000")] };
    expect(toOccurrences(bare).map(o => o.bar)).toEqual(legacy(s).map(o => o.bar));
  });
});

describe("toOccurrences with ramps and pickups", () => {
  it("a ramp bar lasts as long as the closed form and carries both tempos", () => {
    const s = demoSong(); s.bars[0].tempo = 120; s.bars[1].tempoRamp = 240;
    const [, o, next] = toOccurrences(s);
    expect(o).toMatchObject({ bar: 1, spq: 0.5, bpmEnd: 240, rampTicks: 4 * Q });
    expect(o.dur).toBeCloseTo(2 * Math.log(2), 9);
    expect(next.start).toBeCloseTo(2 + 2 * Math.log(2), 9);
    expect(next.spq).toBeCloseTo(0.25, 9);
  });
  it("a ramp in a pickup bar runs over its content length", () => {
    const s = demoSong(); s.bars[0].tempo = 120; s.bars[0].tempoRamp = 240; s.bars[0].pickup = true; s.tracks.forEach(t => { t.bars[0] = [[{ d: 4, notes: [] }]]; });
    const [o] = toOccurrences(s);
    expect(o.rampTicks).toBe(Q);
    expect(o.dur).toBeCloseTo(0.5 * Math.log(2), 9);
  });
  it("tickSeconds is linear in a steady bar and on the curve in a ramp", () => {
    const o = { bar: 0, start: 0, dur: 2, spq: 0.5, pass: 1 };
    expect(tickSeconds(o, 2 * Q)).toBeCloseTo(1, 9);
    expect(tickSeconds({ ...o, bpmEnd: 240, rampTicks: 4 * Q }, 2 * Q)).toBeCloseTo(2 * Math.log(1.5), 9);
  });
  it("a pickup bar lasts as long as its content and the next bar starts right after", () => {
    const s = demoSong(); s.bars[0].pickup = true; s.tracks.forEach(t => { t.bars[0] = [[{ d: 4, notes: [] }]]; });
    const [a, b] = toOccurrences(s);
    expect(a.dur).toBeCloseTo(60 / 108, 9);
    expect(b.start).toBeCloseTo(a.dur, 9);
  });
});
