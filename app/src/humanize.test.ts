import { describe, expect, it } from "vitest";
import { humanize } from "./humanize";
import { Q, demoSong, emptySong, newTrack, setRepeat } from "./model";
import { boundPlan, compilePlay } from "./perfplan";

describe("humanize", () => {
  it("amount 0 returns the input unchanged", () => { const p = compilePlay(demoSong()); expect(humanize(p, 0)).toBe(p); });
  it("a negative or invalid amount is zero", () => {
    const p = compilePlay(demoSong());
    expect(humanize(p, -5)).toBe(p);
    expect(humanize(p, NaN)).toBe(p);
  });
  it("is deterministic for identical content and amount", () => {
    const p = compilePlay(demoSong());
    expect(humanize(p, 50)).toEqual(humanize(p, 50));
    expect(humanize(compilePlay(demoSong()), 50)).toEqual(humanize(p, 50));
  });
  it("keeps simultaneous notes of a chord simultaneous", () => {
    const p = humanize(compilePlay(demoSong()), 100);
    const byAt = new Map<string, Set<number>>();
    for (const n of p.notes.filter(x => x.src.bar === 8 && x.track === 0)) { const k = `${n.src.beat}`; (byAt.get(k) ?? byAt.set(k, new Set()).get(k)!).add(n.at); }
    expect(byAt.size).toBeGreaterThan(0);
    for (const set of byAt.values()) expect(set.size).toBe(1);
  });
  it("keeps notes that start together in different voices of a track together", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0 }] }, { d: 4, notes: [{ s: 0, f: 2 }] }], [{ d: 4, notes: [{ s: 3, f: 0 }] }, { d: 4, notes: [{ s: 3, f: 2 }] }]];
    const h = humanize(compilePlay(s), 100);
    expect(h.notes[0].at - compilePlay(s).notes[0].at).toBe(h.notes.find(n => n.src.voice === 1 && n.src.beat === 0)!.at - compilePlay(s).notes.find(n => n.src.voice === 1 && n.src.beat === 0)!.at);
  });
  it("never moves occurrence boundaries or the duration", () => {
    const p = compilePlay(demoSong()), h = humanize(p, 100);
    expect(h.occurrences).toEqual(p.occurrences); expect(h.durationTicks).toBe(p.durationTicks);
    expect(h.tempo).toEqual(p.tempo); expect(h.meters).toEqual(p.meters); expect(h.marks).toEqual(p.marks); expect(h.dyns).toEqual(p.dyns); expect(h.leadTicks).toBe(p.leadTicks);
  });
  it("variation is bounded", () => {
    const p = compilePlay(demoSong()), h = humanize(p, 100);
    p.notes.forEach((n, i) => { expect(Math.abs(h.notes[i].at - n.at)).toBeLessThanOrEqual(Q / 32); expect(Math.abs(h.notes[i].vel - n.vel)).toBeLessThanOrEqual(0.15); });
  });
  it("actually varies, in both directions", () => {
    const p = compilePlay(demoSong()), h = humanize(p, 100);
    const d = p.notes.map((n, i) => h.notes[i].at - n.at), v = p.notes.map((n, i) => h.notes[i].vel - n.vel);
    expect(d.some(x => x > 0)).toBe(true);
    expect(d.some(x => x < 0)).toBe(true);
    expect(v.some(x => x > 0.05)).toBe(true);
    expect(v.some(x => x < -0.05)).toBe(true);
    expect(Math.max(...d.map(Math.abs))).toBeGreaterThan(Q / 64);
  });
  it("scales with the amount", () => {
    const p = compilePlay(demoSong()), h = humanize(p, 40);
    p.notes.forEach((n, i) => { expect(Math.abs(h.notes[i].at - n.at)).toBeLessThanOrEqual((Q / 32) * 0.4 + 0.5); expect(Math.abs(h.notes[i].vel - n.vel)).toBeLessThanOrEqual(0.15 * 0.4 + 1e-9); });
  });
  it("an amount above one hundred counts as one hundred", () => {
    const p = compilePlay(demoSong());
    expect(humanize(p, 500)).toEqual(humanize(p, 100));
  });
  it("a different seed gives a different but still bounded result", () => {
    const p = compilePlay(demoSong()), a = humanize(p, 100), b = humanize(p, 100, "altro");
    expect(b.notes.map(n => n.at)).not.toEqual(a.notes.map(n => n.at));
    expect(b.notes.every((n, i) => Math.abs(n.at - p.notes[i].at) <= Q / 32)).toBe(true);
    expect(humanize(p, 100, "altro")).toEqual(b);
  });
  it("keeps the order, the identity and the pitch of every note", () => {
    const p = compilePlay(demoSong()), h = humanize(p, 100);
    expect(h.notes).toHaveLength(p.notes.length);
    h.notes.forEach((n, i) => expect({ ...n, at: 0, vel: 0, len: 0 }).toEqual({ ...p.notes[i], at: 0, vel: 0, len: 0 }));
  });
  it("moves the attack only: the release stays on the grid", () => {
    const p = compilePlay(demoSong()), h = humanize(p, 100);
    p.notes.forEach((n, i) => { if (n.perc || h.notes[i].at === n.at) return; expect(h.notes[i].at + h.notes[i].len).toBe(n.at + n.len); });
  });
  it("never starts before the beginning, never leaves a note without length, never past the end", () => {
    const p = compilePlay(demoSong()), h = humanize(p, 100);
    for (const n of h.notes) { expect(n.at).toBeGreaterThanOrEqual(0); expect(n.len).toBeGreaterThanOrEqual(1); expect(n.at + n.len).toBeLessThanOrEqual(h.durationTicks); }
  });
  it("percussion keeps its timing and varies only in velocity", () => {
    const p = compilePlay(demoSong()), h = humanize(p, 100), drums = p.notes.map((n, i) => ({ n, h: h.notes[i] })).filter(x => x.n.perc);
    expect(drums.length).toBeGreaterThan(0);
    expect(drums.every(x => x.h.at === x.n.at && x.h.len === x.n.len)).toBe(true);
    expect(drums.some(x => x.h.vel !== x.n.vel)).toBe(true);
  });
  it("a note reattacked at the start of a range keeps its place", () => {
    const s = emptySong(); s.tracks = Array.from({ length: 12 }, (_, i) => newTrack("electric", `T${i}`, 8, "#000"));
    for (const t of s.tracks) t.bars[0] = [[{ d: 1, notes: [{ s: 0, f: 0 }] }]];
    const p = boundPlan(compilePlay(s), Q, 4 * Q), h = humanize(p, 100);
    expect(h.notes).toHaveLength(12);
    for (const n of h.notes) expect(n).toMatchObject({ at: 0, len: 3 * Q, reattack: true });
  });
  it("a very short note keeps a length whatever the shift", () => {
    const p = compilePlay(demoSong()), short = { ...p, notes: p.notes.filter(n => !n.perc).slice(0, 80).map(n => ({ ...n, len: 5 })) };
    const h = humanize(short, 100);
    for (const n of h.notes) expect(n.len).toBeGreaterThanOrEqual(1);
    short.notes.forEach((n, i) => expect(h.notes[i].at + h.notes[i].len).toBe(n.at + n.len));
  });
  it("a very soft note never goes below silence", () => {
    const p = compilePlay(demoSong()), soft = { ...p, notes: p.notes.map(n => ({ ...n, vel: 0.01 })) };
    for (const n of humanize(soft, 100).notes) expect(n.vel).toBeGreaterThanOrEqual(0);
  });
  it("two passes of a repeated bar are not identical, note for note", () => {
    const s = emptySong(); s.tracks[0].bars[1] = [[{ d: 4, notes: [{ s: 0, f: 0 }] }, { d: 4, notes: [{ s: 0, f: 2 }] }, { d: 4, notes: [{ s: 0, f: 3 }] }, { d: 4, notes: [{ s: 0, f: 5 }] }]]; setRepeat(s.bars, 1, 1, 2);
    const p = compilePlay(s), h = humanize(p, 100), pass = (k: number) => h.notes.filter(n => n.occ === k).map((n, i) => n.at - p.notes.filter(m => m.occ === k)[i].at);
    const a = pass(1), b = pass(2);
    expect(a).toHaveLength(4);
    expect(a.filter((x, i) => x !== b[i]).length).toBeGreaterThanOrEqual(3);
  });
  it("the notes of a chord vary in velocity on their own", () => {
    const s = emptySong(), chord = { d: 4 as const, notes: [{ s: 0, f: 0 }, { s: 1, f: 0 }, { s: 2, f: 0 }] };
    s.tracks[0].bars[1] = [[chord, chord, chord, chord]];
    const p = compilePlay(s), h = humanize(p, 100);
    let varied = 0;
    for (let k = 0; k < 4; k++) { const d = [0, 1, 2].map(j => h.notes[k * 3 + j].vel - p.notes[k * 3 + j].vel); if (new Set(d).size > 1) varied++; }
    expect(varied).toBeGreaterThanOrEqual(3);
  });
  it("timing and velocity do not move together", () => {
    const p = compilePlay(demoSong()), h = humanize(p, 100), pairs = p.notes.filter(n => !n.perc).map(n => [h.notes[p.notes.indexOf(n)].at - n.at, h.notes[p.notes.indexOf(n)].vel - n.vel]);
    const same = pairs.filter(([a, b]) => Math.abs(a / (Q / 32) - b / 0.15) < 0.02 && a !== 0).length;
    expect(same).toBeLessThan(pairs.length / 10);
    expect(pairs.length).toBeGreaterThan(50);
  });
  it("tracks differ from each other", () => {
    const s = emptySong(); s.tracks.push(newTrack("electric", "B", 8, "#000"));
    const beat = { d: 4 as const, notes: [{ s: 0, f: 0 }] };
    s.tracks[0].bars[1] = [[beat, beat, beat, beat]]; s.tracks[1].bars[1] = [[beat, beat, beat, beat]];
    const p = compilePlay(s), h = humanize(p, 100), off = (t: number) => h.notes.filter(n => n.track === t && n.src.bar === 1).map((n, i) => n.at - p.notes.filter(m => m.track === t && m.src.bar === 1)[i].at);
    expect(off(0)).not.toEqual(off(1));
  });
  it("does not change the input plan", () => {
    const p = compilePlay(demoSong()), before = JSON.stringify(p);
    humanize(p, 100);
    expect(JSON.stringify(p)).toBe(before);
  });
});
