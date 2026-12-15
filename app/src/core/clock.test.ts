import { describe, expect, it } from "vitest";
import { performance_ } from "../audio";
import { demoSong } from "../model";
import { markerTime, withClock } from "./clock";
import { compile } from "./compile";
import { score1 } from "./fixtures";
import { fromSong } from "./fromSong";
import type { Id } from "./ids";
import { rat } from "./rational";
import type { Score, TempoEvent } from "./types";

const K = "k:1" as Id;
/** Una sezione di due battute 4/4 con un marcatore all'inizio della seconda, ripetuta due volte. */
function repeated(): Score {
  const s = score1(), def = s.sections[0], ms = def.segments[s.groups[0].id].measures;
  ms[0].repeatStart = true; ms[1].repeatEnd = 2;
  def.markers.push({ id: K, offset: rat(1), name: "B" });
  return s;
}
const at = (s: Score, tempo: TempoEvent[] = s.tempo) => withClock(compile(s), tempo);
const bpm = (segment: number, v: number): TempoEvent => ({ id: `e:${v}` as Id, segment, offset: rat(0), bpm: v, transition: { kind: "step" } });

describe("clock", () => {
  it("marker in a section repeated twice has two occurrences with different clock times and one written reference", () => {
    const m = at(repeated()).markers.filter(x => x.markerId === K);
    expect(m).toHaveLength(2);
    expect(m.map(x => x.pass)).toEqual([1, 2]);
    expect(m[1].clock).toBeGreaterThan(m[0].clock);
    expect(m.map(x => x.clock)).toEqual([2, 6]);
  });

  it("marker in a linked section used twice gets two instance paths", () => {
    const s = score1();
    s.sections[0].markers.push({ id: K, offset: rat(1, 2), name: "M" });
    s.arrangement.push({ id: "i:second" as Id, defId: s.sections[0].id });
    const m = at(s).markers;
    expect(m.map(x => x.instancePath)).toEqual([[s.arrangement[0].id], ["i:second"]]);
    expect(m.map(x => x.clock)).toEqual([1, 5]);
  });

  it("markerTime returns the time of the selected occurrence only", () => {
    const c = at(repeated());
    expect(markerTime(c, K, { pass: 2, instancePath: c.markers[1].instancePath })).toBe(6);
    expect(markerTime(c, K, { pass: 1, instancePath: c.markers[0].instancePath })).toBe(2);
    expect(markerTime(c, K, { pass: 3, instancePath: c.markers[0].instancePath })).toBeNull();
    expect(markerTime(c, K, { pass: 1, instancePath: ["nope" as Id] })).toBeNull();
  });

  it("changing a tempo event recomputes every later marker time", () => {
    const s = repeated(), before = at(s), after = at(s, [bpm(0, 60)]);
    expect(after.markers[1].clock).toBeCloseTo(before.markers[1].clock * 2, 6);
    expect(at(s, [bpm(0, 120)]).markers[0].clock).toBeCloseTo(before.markers[0].clock, 9);
  });

  it("deleting a repeat shortens total and drops the second occurrence", () => {
    const s = repeated(), before = at(s), ms = s.sections[0].segments[s.groups[0].id].measures;
    delete ms[0].repeatStart; delete ms[1].repeatEnd;
    const after = at(s);
    expect(before.total).toBeCloseTo(8, 9);
    expect(after.total).toBeCloseTo(4, 9);
    expect(after.markers).toHaveLength(1);
  });

  it("total equals the sum of occurrence durations at 120 bpm: 4 bars of 4/4 = 8 s", () => {
    const s = score1();
    s.arrangement.push({ id: "i:second" as Id, defId: s.sections[0].id });
    const c = at(s);
    expect(c.total).toBeCloseTo(8, 9);
    expect(c.occurrences.reduce((a, o) => a + (o.t1 - o.t0), 0)).toBeCloseTo(8, 9);
    expect(c.anchors.find(a => a.syncId === "score-end")!.clock).toBeCloseTo(8, 9);
  });

  it("a global marker sits at its instance start plus its offset", () => {
    const s = score1();
    s.arrangement.push({ id: "i:second" as Id, defId: s.sections[0].id });
    s.markers.push({ id: "k:g" as Id, name: "G", position: { segment: "i:second" as Id, offset: rat(1, 2) } });
    expect(at(s).markers.find(m => m.markerId === "k:g")!.clock).toBeCloseTo(5, 9);
  });

  it("the clock never enters the score", () => {
    const s = repeated(), before = structuredClone(s);
    at(s);
    expect(s).toEqual(before);
  });

  it("parity: demo song bar starts equal performance_ starts", () => {
    const song = demoSong(), old = performance_(song), c = withClock(compile(fromSong(song)), fromSong(song).tempo);
    expect(c.occurrences).toHaveLength(old.length);
    c.occurrences.forEach((o, i) => {
      expect(o.t0).toBeCloseTo(old[i].start, 6);
      expect(o.t1 - o.t0).toBeCloseTo(old[i].dur, 6);
    });
  });

  it("a tempo after an internal repeat lands on its written bar, not on the written offset", () => {
    const song = demoSong();
    song.bars = song.bars.slice(0, 4).map(b => ({ ...b, tempo: undefined, section: undefined, link: undefined }));
    song.tracks.forEach(t => { t.bars = t.bars.slice(0, 4); });
    song.bars[0].tempo = 120; song.bars[0].repeatStart = true; song.bars[1].repeatEnd = 2; song.bars[2].tempo = 60;
    const score = fromSong(song), c = withClock(compile(score), score.tempo), old = performance_(song);
    expect(c.occurrences.map(o => o.t0)).toEqual(old.map(o => o.start));
  });
});
