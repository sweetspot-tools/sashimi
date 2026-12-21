import { describe, expect, it } from "vitest";
import { allocate } from "./midialloc";
import { newTrack } from "./model";

const el = (n = 1) => Array.from({ length: n }, () => newTrack("electric", "G", 1, "#000"));
const drums = () => newTrack("drums", "D", 1, "#000");

describe("primary channels", () => {
  it("gives drums channel 10 (index 9) and skips it for pitched tracks", () => {
    const a = allocate([newTrack("electric", "G", 1, "#000"), newTrack("drums", "D", 1, "#000")], { maxPorts: 1 });
    expect(a.primary[1]).toEqual({ port: 0, ch: 9 });
    expect(a.primary[0].ch).not.toBe(9);
  });
  it("pitched tracks take channels in order, one each, skipping the drum channel", () => {
    const a = allocate(el(11), { maxPorts: 1 });
    expect(a.primary.map(s => s.ch)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11]);
    expect(new Set(a.primary.map(s => `${s.port}.${s.ch}`)).size).toBe(11);
  });
  it("a track keeps its channel when drums sit between pitched tracks", () => {
    const a = allocate([...el(1), drums(), ...el(1)], { maxPorts: 1 });
    expect(a.primary).toEqual([{ port: 0, ch: 0 }, { port: 0, ch: 9 }, { port: 0, ch: 1 }]);
  });
  it("seventeen pitched tracks spill to a second port when allowed", () => {
    const a = allocate(el(17), { maxPorts: 2 });
    expect(a.primary.at(-1)!.port).toBe(1);
    expect(a.ports).toBe(2);
    expect(a.losses).toEqual([]);
  });
  it("every pitched track gets its own channel across ports, never channel 9", () => {
    const a = allocate(el(30), { maxPorts: 2 });
    expect(new Set(a.primary.map(s => `${s.port}.${s.ch}`)).size).toBe(30);
    expect(a.primary.every(s => s.ch !== 9)).toBe(true);
    expect(a.losses).toEqual([]);
  });
  it("tracks spread over the ports they need, keeping spare channels on each", () => {
    const a = allocate(el(17), { maxPorts: 4 });
    expect(a.ports).toBe(2);
    expect(a.primary.filter(s => s.port === 0)).toHaveLength(9);
    expect(a.primary.filter(s => s.port === 1)).toHaveLength(8);
  });
  it("a small song uses one port", () => expect(allocate(el(3), { maxPorts: 4 }).ports).toBe(1));
  it("no tracks, no ports to speak of", () => {
    const a = allocate([], { maxPorts: 2 });
    expect(a.primary).toEqual([]);
    expect(a.ports).toBe(1);
  });
  it("too many pitched tracks share channels and say so, as a material loss", () => {
    const a = allocate(el(16), { maxPorts: 1 });
    expect(a.primary).toHaveLength(16);
    expect(a.primary[15]).toEqual(a.primary[0]);
    const l = a.losses.find(x => x.code === "midi.tracks.shared")!;
    expect(l.material).toBe(true);
    expect(l.scope).toBe("track 16");
    expect(l.text).toMatch(/volume, pan, dynamics and bends of the two act on each other/);
  });
  it("each track that has to share is reported once", () => {
    const a = allocate(el(18), { maxPorts: 1 });
    expect(a.losses.filter(x => x.code === "midi.tracks.shared").map(x => x.scope)).toEqual(["track 16", "track 17", "track 18"]);
  });
  it("drum tracks each take a port while ports last, then share channel 10 and say so", () => {
    const a = allocate([drums(), drums(), drums()], { maxPorts: 2 });
    expect(a.primary).toEqual([{ port: 0, ch: 9 }, { port: 1, ch: 9 }, { port: 0, ch: 9 }]);
    expect(a.ports).toBe(2);
    expect(a.losses.map(x => [x.code, x.scope, x.material])).toEqual([["midi.drums.shared", "track 3", true]]);
  });
  it("a second drum track needs no extra port when pitched tracks already use two", () => {
    const a = allocate([...el(17), drums(), drums()], { maxPorts: 2 });
    expect(a.primary.slice(-2)).toEqual([{ port: 0, ch: 9 }, { port: 1, ch: 9 }]);
    expect(a.losses).toEqual([]);
  });
  it("one port at least, even when asked for none", () => {
    expect(allocate(el(2), { maxPorts: 0 }).ports).toBe(1);
    expect(allocate(el(2), { maxPorts: 0 }).primary).toEqual([{ port: 0, ch: 0 }, { port: 0, ch: 1 }]);
    expect(allocate(el(2), { maxPorts: -3 }).ports).toBe(1);
    expect(allocate(el(2), { maxPorts: NaN }).ports).toBe(1);
  });
});

describe("borrowing", () => {
  it("a borrowed channel returns to the pool after release", () => {
    const a = allocate([newTrack("electric", "G", 1, "#000")], { maxPorts: 1 });
    const s = a.borrow(0, 0, 100)!; a.release(s, 100);
    expect(a.borrow(0, 100, 200)).toEqual(s);
  });
  it("a borrowed channel is never a primary channel nor the drum channel", () => {
    const a = allocate([...el(2), drums()], { maxPorts: 1 });
    const got = [a.borrow(0, 0, 10)!, a.borrow(0, 0, 10)!, a.borrow(0, 0, 10)!];
    const taken = new Set(a.primary.map(s => `${s.port}.${s.ch}`));
    for (const s of got) { expect(taken.has(`${s.port}.${s.ch}`)).toBe(false); expect(s.ch).not.toBe(9); }
    expect(new Set(got.map(s => s.ch)).size).toBe(3);
  });
  it("two notes sounding together get different channels", () => {
    const a = allocate(el(1), { maxPorts: 1 });
    expect(a.borrow(0, 0, 100)).not.toEqual(a.borrow(0, 50, 150));
  });
  it("a channel is free again when the note ends, without a release", () => {
    const a = allocate(el(1), { maxPorts: 1 });
    const s = a.borrow(0, 0, 100)!;
    expect(a.borrow(0, 100, 150)).toEqual(s);
    expect(a.borrow(0, 99, 120)).not.toEqual(s);
  });
  it("an earlier release frees the channel from that moment", () => {
    const a = allocate(el(1), { maxPorts: 1 });
    const s = a.borrow(0, 0, 1000)!;
    expect(a.borrow(0, 400, 500)).not.toEqual(s);
    a.release(s, 300);
    expect(a.borrow(0, 300, 350)).toEqual(s);
    a.release(s, 300);
    expect(a.borrow(0, 300, 350)).not.toEqual(s);
  });
  it("a note that starts before an already booked one and runs into it takes another channel", () => {
    const a = allocate(el(1), { maxPorts: 1 });
    const s = a.borrow(0, 100, 200)!;
    expect(a.borrow(0, 50, 150)).not.toEqual(s);
    expect(a.borrow(0, 0, 100)).toEqual(s);
  });
  it("borrows on the port of the track, so a midi track never mixes ports", () => {
    const a = allocate(el(17), { maxPorts: 2 });
    expect(a.borrow(0, 0, 10)!.port).toBe(0);
    expect(a.borrow(16, 0, 10)!.port).toBe(1);
  });
  it("a release after the booking has ended extends nothing", () => {
    const a = allocate(el(1), { maxPorts: 1 });
    const s = a.borrow(0, 0, 100)!;
    a.release(s, 500);
    expect(a.borrow(0, 200, 300)).toEqual(s);
  });
  it("an unknown track gets nothing and breaks nothing", () => {
    const a = allocate(el(1), { maxPorts: 1 });
    expect(a.borrow(5, 0, 10)).toBeNull();
    expect(a.losses).toEqual([]);
  });
  it("exhausted pool reports a loss instead of bending the shared channel", () => {
    const tr = Array.from({ length: 15 }, () => newTrack("electric", "G", 1, "#000"));
    const a = allocate(tr, { maxPorts: 1 });
    expect(a.borrow(0, 0, 100)).toBeNull();
    expect(a.losses.some(l => l.code === "midi.channels.exhausted" && l.material)).toBe(true);
  });
  it("a pool used up by simultaneous notes reports the loss, once per track", () => {
    const a = allocate(el(14), { maxPorts: 1 });
    expect(a.borrow(0, 0, 100)).not.toBeNull();
    expect(a.borrow(0, 0, 100)).toBeNull();
    expect(a.borrow(0, 10, 100)).toBeNull();
    expect(a.borrow(1, 10, 100)).toBeNull();
    expect(a.losses.filter(l => l.code === "midi.channels.exhausted").map(l => l.scope)).toEqual(["track 1", "track 2"]);
  });
  it("drums never borrow and never report a loss for it", () => {
    const a = allocate([drums()], { maxPorts: 1 });
    expect(a.borrow(0, 0, 10)).toBeNull();
    expect(a.losses).toEqual([]);
  });
  it("a track that shares a primary channel finds no spare when every channel is a primary", () => {
    const a = allocate(el(16), { maxPorts: 1 });
    expect(a.borrow(15, 0, 10)).toBeNull();
    expect(a.losses.some(l => l.code === "midi.channels.exhausted")).toBe(true);
  });
  it("a note of no length still gets a channel for that moment", () => {
    const a = allocate(el(1), { maxPorts: 1 });
    const s = a.borrow(0, 10, 10)!;
    expect(a.borrow(0, 10, 11)).not.toEqual(s);
  });
  it("is deterministic", () => {
    const run = () => { const a = allocate(el(3), { maxPorts: 1 }); return [a.borrow(0, 0, 5), a.borrow(1, 3, 9), a.borrow(2, 5, 7)]; };
    expect(run()).toEqual(run());
  });
});
