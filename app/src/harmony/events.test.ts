import { describe, expect, it } from "vitest";
import { Q, Song, Track, demoSong, emptySong, midiOf, newTrack, setRepeat } from "../model";
import { collectEvents } from "./events";

const oneNote = (s: number, f: number, d: 1 | 2 | 4 | 8 | 16 = 4, tie = false) => ({ d, notes: [{ s, f, ...(tie ? { tie: true } : {}) }] });

describe("normalized events", () => {
  it("excludes drums and ignores mute and solo", () => {
    const s = demoSong();
    const a = collectEvents(s);
    s.tracks.forEach(t => { t.mute = true; });
    s.tracks[2].solo = true;
    expect(collectEvents(s)).toEqual(a);
    expect(a.some(e => e.track === 4)).toBe(false);
    expect(a.length).toBeGreaterThan(50);
  });
  it("counts a repeat once", () => {
    const s = demoSong();
    const once = collectEvents(s).filter(e => e.bar >= 4 && e.bar <= 7).length;
    setRepeat(s.bars, 4, 7, 4);
    expect(collectEvents(s).filter(e => e.bar >= 4 && e.bar <= 7).length).toBe(once);
  });
  it("keeps ending identity as a copy", () => {
    const s = emptySong();
    s.bars[1].ending = [1];
    s.bars[2].ending = [2];
    s.tracks[0].bars[1] = [[oneNote(0, 0)]];
    s.tracks[0].bars[2] = [[oneNote(0, 1)]];
    const ev = collectEvents(s);
    expect(ev.filter(e => e.ending?.includes(2)).every(e => !e.ending!.includes(1))).toBe(true);
    expect(ev.map(e => e.ending)).toEqual([[1], [2]]);
    ev[0].ending!.push(9);
    expect(s.bars[1].ending).toEqual([1]);
  });
  it("applies transposition", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[oneNote(0, 0)]];
    s.tracks[0].transpose = -3;
    expect(collectEvents(s)[0].midi).toBe(64 - 3);
    expect(collectEvents(s)[0].pc).toBe((64 - 3) % 12);
  });
  it("uses tuning and capo", () => {
    const s = emptySong();
    s.tracks[0].strings = [64, 59, 55, 50, 45, 38];
    s.tracks[0].capo = 2;
    s.tracks[0].bars[0] = [[oneNote(5, 0)]];
    expect(collectEvents(s)[0].midi).toBe(40);
  });
  it("restricts to an explicit track selection", () => {
    const s = demoSong();
    expect(new Set(collectEvents(s, { tracks: [1] }).map(e => e.track))).toEqual(new Set([1]));
  });
  it("restricts to a bar range and never reads outside it", () => {
    const s = demoSong();
    const r = collectEvents(s, { bars: [4, 5] });
    expect(r.length).toBeGreaterThan(0);
    expect(r.every(e => e.bar >= 4 && e.bar <= 5)).toBe(true);
    expect(collectEvents(s, { bars: [14, 99] }).every(e => e.bar >= 14 && e.bar <= 15)).toBe(true);
  });
  it("merges tie continuations", () => {
    const s = demoSong();
    const lead = collectEvents(s, { tracks: [1], bars: [11, 11] });
    expect(lead).toHaveLength(1);
    expect(lead[0].dur).toBe(Q * 4);
  });
  it("carries a tie over the barline", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[oneNote(0, 0, 1)]];
    s.tracks[0].bars[1] = [[oneNote(0, 0, 2, true), oneNote(0, 3, 2)]];
    const ev = collectEvents(s);
    expect(ev.map(e => [e.bar, e.midi, e.dur])).toEqual([[0, 64, Q * 6], [1, 67, Q * 2]]);
  });
  it("does not tie across a string change, a gap or a different pitch", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[oneNote(0, 0, 4), { d: 4, notes: [] }, oneNote(0, 0, 4, true), oneNote(1, 0, 4, true)]];
    expect(collectEvents(s).map(e => e.dur)).toEqual([Q, Q, Q]);
  });
  it("skips events past the end of an overfilled bar and survives a short bar", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[oneNote(0, 0, 1), oneNote(0, 2, 4)]];
    expect(collectEvents(s).map(e => e.midi)).toEqual([64]);
    s.tracks[0].bars[1] = [[oneNote(0, 0, 4)]];
    expect(collectEvents(s).length).toBe(2);
  });
  it("clips the last event of an overfilled bar to the bar end", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[oneNote(0, 0, 2), oneNote(0, 2, 1)]];
    const ev = collectEvents(s);
    expect(ev.map(e => e.dur)).toEqual([Q * 2, Q * 2]);
  });
  it("weights the downbeat, the other beats and the off-beats", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[oneNote(0, 0, 4), oneNote(0, 1, 8), oneNote(0, 2, 8), oneNote(0, 3, 4)]];
    expect(collectEvents(s).map(e => e.weight)).toEqual([1, 0.5, 0.25, 0.5]);
  });
  it("counts compound meters by dotted beats", () => {
    const s = emptySong();
    s.bars[0].ts = [6, 8];
    s.tracks[0].bars[0] = [[oneNote(0, 0, 8), oneNote(0, 1, 8), oneNote(0, 2, 8), oneNote(0, 3, 8), oneNote(0, 4, 8), oneNote(0, 5, 8)]];
    expect(collectEvents(s).map(e => e.weight)).toEqual([1, 0.25, 0.25, 0.5, 0.25, 0.25]);
  });
  it("puts a pickup against the end of its grid: two eighths before the downbeat fall on the fourth beat and its off-beat", () => {
    const s = emptySong();
    s.bars[0].pickup = true;
    s.tracks[0].bars[0] = [[oneNote(0, 0, 8), oneNote(0, 2, 8)]];
    const ev = collectEvents(s);
    expect(ev.map(e => e.weight)).toEqual([0.5, 0.25]);
    expect(ev.map(e => e.start)).toEqual([0, Q / 2]);
    expect(ev.map(e => e.dur)).toEqual([Q / 2, Q / 2]);
  });
  it("marks the lowest simultaneous pitch as bass", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0 }, { s: 5, f: 0 }, { s: 3, f: 2 }] }]];
    const other = newTrack("electric", "Lead", 8, "#000");
    other.bars[0] = [[oneNote(0, 12)]];
    s.tracks.push(other);
    const ev = collectEvents(s);
    expect(ev.filter(e => e.bass).map(e => e.midi)).toEqual([40]);
    expect(ev.filter(e => !e.bass)).toHaveLength(3);
  });
  it("leaves out dead notes: they have no pitch", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0, dead: true }] }, oneNote(0, 0)]];
    expect(collectEvents(s)).toHaveLength(1);
  });
  it("reads every voice of a bar from its start", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[oneNote(0, 0, 2)], [oneNote(1, 0, 2)]];
    expect(collectEvents(s).map(e => [e.voice, e.start])).toEqual([[0, 0], [1, 0]]);
  });
  it("is ordered by time and does not change the song", () => {
    const s = demoSong();
    const before = JSON.stringify(s);
    const ev = collectEvents(s);
    expect(JSON.stringify(s)).toBe(before);
    for (let i = 1; i < ev.length; i++) expect(ev[i - 1].bar * 1e7 + ev[i - 1].start).toBeLessThanOrEqual(ev[i].bar * 1e7 + ev[i].start);
  });
  it("keeps the value the model gives for an unassigned note", () => {
    const s: Song = emptySong();
    const t: Track = s.tracks[0];
    t.bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0, unassigned: 70 }] }]];
    expect(collectEvents(s)[0].midi).toBe(midiOf(t, t.bars[0][0][0].notes[0]));
  });
  it("does not choke on a track with fewer bars than the song", () => {
    const s = emptySong();
    const t = newTrack("electric", "Short", 1, "#000");
    t.bars[0] = [[oneNote(0, 0)]];
    s.tracks.push(t);
    expect(() => collectEvents(s)).not.toThrow();
  });
});

describe("final minors: a tie out of a short bar", () => {
  it("continues across the barline out of a pickup, so the pitch counts once", () => {
    const s = emptySong();
    s.bars[0].pickup = true;
    s.tracks[0].bars[0] = [[oneNote(0, 0, 8), { d: 8, notes: [{ s: 0, f: 2 }] }]];
    s.tracks[0].bars[1] = [[{ d: 4, notes: [{ s: 0, f: 2, tie: true }] }]];
    const ev = collectEvents(s).filter(e => e.midi === 66);
    expect(ev).toHaveLength(1);
    expect(ev[0].dur).toBe(Q / 2 + Q);
  });
  it("continues out of an underfilled bar", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0 }] }, { d: 4, notes: [{ s: 0, f: 3 }] }]];
    s.tracks[0].bars[1] = [[{ d: 4, notes: [{ s: 0, f: 3, tie: true }] }]];
    expect(collectEvents(s).filter(e => e.midi === 67)).toHaveLength(1);
  });
  it("does not tie across a gap: a note that starts later in the bar is a note of its own", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 3 }] }]];
    s.tracks[0].bars[1] = [[{ d: 4, notes: [{ s: 1, f: 0 }] }, { d: 4, notes: [{ s: 0, f: 3, tie: true }] }]];
    expect(collectEvents(s).filter(e => e.midi === 67)).toHaveLength(2);
  });
  it("events carry no extra fields", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[oneNote(0, 0)]];
    expect(Object.keys(collectEvents(s)[0]).sort()).toEqual(["bar", "bass", "dur", "midi", "pc", "start", "track", "voice", "weight"]);
  });
});
