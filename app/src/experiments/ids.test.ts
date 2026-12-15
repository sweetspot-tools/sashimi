import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { demoSong } from "../model";
import { snapshot } from "../snapshot";
import { ensureIds, barIndex, trackIndex } from "./ids";

describe("ids", () => {
  it("assigns unique ids once and keeps them across insert and delete", () => {
    const s = demoSong(); ensureIds(s);
    const ids = s.bars.map(b => b.id);
    expect(ids.every(Boolean)).toBe(true);
    expect(new Set(ids).size).toBe(s.bars.length);
    const third = s.bars[2].id;
    s.bars.splice(0, 1); ensureIds(s);
    expect(barIndex(s, third!)).toBe(1);
    expect(s.bars[1].id).toBe(third);
  });
  it("is idempotent: a second call changes nothing", () => {
    const s = demoSong(); ensureIds(s);
    const before = JSON.stringify(s);
    ensureIds(s);
    expect(JSON.stringify(s)).toBe(before);
  });
  it("gives a copied bar that carries a duplicate id a new one, the first keeps its own", () => {
    const s = demoSong(); ensureIds(s);
    const first = s.bars[1].id;
    s.bars.splice(2, 0, structuredClone(s.bars[1]));
    ensureIds(s);
    expect(s.bars[1].id).toBe(first);
    expect(s.bars[2].id).not.toBe(first);
    expect(new Set(s.bars.map(b => b.id)).size).toBe(s.bars.length);
  });
  it("tracks get ids too and trackIndex finds them", () => {
    const s = demoSong(); ensureIds(s);
    const t = s.tracks[s.tracks.length - 1].id!;
    expect(trackIndex(s, t)).toBe(s.tracks.length - 1);
    expect(trackIndex(s, "nessuno")).toBe(-1);
    expect(barIndex(s, "nessuna")).toBe(-1);
  });
  it("snapshot keeps ids and a snapshot of an unchanged song shares the bar objects", () => {
    const s = demoSong(); ensureIds(s);
    const a = snapshot(s, null);
    expect(a.bars[3].id).toBe(s.bars[3].id);
    const b = snapshot(s, a);
    expect(b.bars[3]).toBe(a.bars[3]);
  });
  it("when a copy is placed before its original the object that was already there keeps the identity", () => {
    const song = songOf([[[[bt(4)]], [[bt(4)]]]]); ensureIds(song);
    const original = song.bars[1], id = original.id, known = new Set<object>(song.bars);
    song.bars.splice(1, 0, { ...original }); // la copia precede l'originale
    ensureIds(song, known);
    expect(original.id).toBe(id);
    expect(song.bars[1].id).not.toBe(id);
    expect(new Set(song.bars.map(b => b.id)).size).toBe(3);
  });
});
