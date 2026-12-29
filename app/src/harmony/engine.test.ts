import { describe, expect, it } from "vitest";
import { Song, demoSong, emptySong, newTrack } from "../model";
import { setScaleDecl } from "./authored";
import { CATALOG_VERSION } from "./catalog";
import { ANALYZER_VERSION, createGuidance, revisionOf } from "./engine";

/** Cambia l'altezza della prima nota che trova nella battuta, in qualunque traccia intonata. */
function edit(song: Song, bar: number, by = 1) {
  for (const t of song.tracks) {
    if (t.kind === "drums") continue;
    for (const v of t.bars[bar] ?? []) for (const b of v) if (b.notes.length) { b.notes[0].f += by; return; }
  }
  throw new Error(`no note in bar ${bar}`);
}

/** `tracks` tracce di tastiera con otto note per battuta, per misurare un brano denso. */
function denseSong(tracks: number, bars: number): Song {
  const s = emptySong();
  while (s.bars.length < bars) s.bars.push({ ts: [4, 4], key: 0 });
  s.tracks = Array.from({ length: tracks }, (_, k) => {
    const t = newTrack("keys", `K${k}`, bars, "#000");
    const scale = [0, 2, 4, 5, 7, 9, 11];
    t.bars = Array.from({ length: bars }, (_, b) => [Array.from({ length: 8 }, (_, i) => ({ d: 8 as const, notes: [{ s: 0, f: 48 + 12 * (k % 3) + scale[(b + i + k) % 7] }] }))]);
    return t;
  });
  return s;
}

describe("guidance engine", () => {
  it("reuses the cache for an unchanged range", () => {
    const song = demoSong();
    const g = createGuidance();
    const a = g.current(song, 2);
    expect(g.current(song, 2)).toBe(a);
    expect(a.stale).toBe(false);
    expect(a.analyzer).toBe(ANALYZER_VERSION);
    expect(a.catalog).toBe(CATALOG_VERSION);
  });
  it("editing outside the scope keeps the very same result", () => {
    const song = demoSong();
    const g = createGuidance();
    const a = g.current(song, 2);
    expect(a.scope.to).toBeLessThan(14);
    edit(song, 14);
    expect(g.current(song, 2)).toBe(a);
  });
  it("editing inside the scope recomputes", () => {
    const song = demoSong();
    const g = createGuidance();
    const a = g.current(song, 2);
    edit(song, 2);
    const b = g.current(song, 2);
    expect(b).not.toBe(a);
    expect(b.revision).not.toBe(a.revision);
  });
  it("a key or scale declaration inside the scope recomputes", () => {
    const song = demoSong();
    const g = createGuidance();
    const a = g.current(song, 2);
    setScaleDecl(song.bars, 3, { tonic: 7, id: "major" });
    expect(g.current(song, 2)).not.toBe(a);
  });
  it("a scale declared before the scope changes what governs it, so the result is recomputed", () => {
    const song = demoSong();
    const g = createGuidance();
    const a = g.current(song, 9);
    setScaleDecl(song.bars, 4, { tonic: 0, id: "major" });
    expect(g.current(song, 9)).not.toBe(a);
  });
  it("muting, soloing, volume and names do not change the revision", () => {
    const song = demoSong();
    const r = revisionOf(song);
    song.tracks[0].mute = true;
    song.tracks[1].solo = true;
    song.tracks[2].volume = 10;
    song.tracks[0].name = "Altro";
    song.title = "Un altro titolo";
    expect(revisionOf(song)).toBe(r);
  });
  it("pitch, tuning, capo, transposition, keys and chord symbols change the revision", () => {
    const base = revisionOf(demoSong());
    const variants: ((s: Song) => void)[] = [
      s => edit(s, 5),
      s => { s.tracks[0].capo = 2; },
      s => { s.tracks[0].strings[0] += 1; },
      s => { s.tracks[1].transpose = -2; },
      s => { s.bars[3].key = 4; },
      s => { s.tracks[0].bars[0][0][0].chord = "Am"; },
      s => { s.bars[4].repeatEnd = 5; },
      s => { setScaleDecl(s.bars, 2, { tonic: 0, id: "major" }); },
    ];
    const seen = new Set([base]);
    for (const v of variants) { const s = demoSong(); v(s); seen.add(revisionOf(s)); }
    expect(seen.size).toBe(variants.length + 1);
  });
  it("drum edits do not change the revision: analysis never reads them", () => {
    const song = demoSong();
    const r = revisionOf(song);
    song.tracks[4].bars[0][0][0].notes[0].f += 1;
    expect(revisionOf(song)).toBe(r);
  });
  it("the experiment token is part of the revision", () => {
    const song = demoSong();
    expect(revisionOf(song, "a")).not.toBe(revisionOf(song, "b"));
    expect(revisionOf(song, "a")).toBe(revisionOf(song, "a"));
  });
  it("bumping the analyzer or catalog version invalidates", () => {
    const song = demoSong();
    const versions = { analyzer: 1, catalog: 1 };
    const g = createGuidance({ versions });
    const a = g.current(song, 2);
    expect(g.current(song, 2)).toBe(a);
    versions.analyzer = 2;
    const b = g.current(song, 2);
    expect(b).not.toBe(a);
    expect(b.analyzer).toBe(2);
    versions.catalog = 5;
    const c = g.current(song, 2);
    expect(c).not.toBe(b);
    expect(c.catalog).toBe(5);
  });
  it("a stale result is marked, not current", () => {
    const song = demoSong();
    const g = createGuidance();
    expect(g.last()).toBeNull();
    const a = g.current(song, 2);
    g.invalidate();
    expect(g.last()?.stale).toBe(true);
    expect(a.stale).toBe(false);
    const b = g.current(song, 2);
    expect(b).not.toBe(a);
    expect(b.stale).toBe(false);
    expect(g.last()).toBe(b);
  });
  it("the previous result stays readable, marked stale, until the new one is computed", () => {
    const song = demoSong();
    const g = createGuidance();
    const a = g.current(song, 2);
    edit(song, 2);
    expect(g.stale(song, 2)?.proposals).toEqual(a.proposals);
    expect(g.stale(song, 2)?.stale).toBe(true);
    g.current(song, 2);
    expect(g.stale(song, 2)).toBeNull();
  });
  it("whole run is aborted without publishing", async () => {
    const sig = { aborted: false };
    const g = createGuidance();
    const p = g.runWhole(denseSong(2, 40), sig);
    sig.aborted = true;
    expect(await p).toBeNull();
    expect(g.whole()).toBeNull();
  });
  it("whole run publishes only for the revision it analyzed", async () => {
    const song = denseSong(2, 40);
    const g = createGuidance();
    const p = g.runWhole(song, { aborted: false });
    edit(song, 3);
    expect(await p).toBeNull();
    expect(g.whole()).toBeNull();
  });
  it("whole run publishes a result and keeps it", async () => {
    const song = demoSong();
    const g = createGuidance();
    const r = await g.runWhole(song, { aborted: false });
    expect(r).not.toBeNull();
    expect(r!.scope).toMatchObject({ from: 0, to: 15, reason: "whole" });
    expect(r!.proposals.length).toBeGreaterThan(0);
    expect(g.whole()).toBe(r);
    expect(r!.stale).toBe(false);
  });
  it("whole run yields to the event loop while it works", async () => {
    const song = denseSong(3, 60);
    let ticks = 0;
    const timer = setInterval(() => { ticks++; }, 0);
    const r = await createGuidance().runWhole(song, { aborted: false });
    clearInterval(timer);
    expect(r).not.toBeNull();
    expect(ticks).toBeGreaterThan(1);
  });
  it("invalidate marks the whole result stale too", async () => {
    const song = demoSong();
    const g = createGuidance();
    await g.runWhole(song, { aborted: false });
    g.invalidate();
    expect(g.whole()?.stale).toBe(true);
  });
  // misurato: sei tracce da otto note per battuta su 64 battute, analisi di otto battute: 12 ms a freddo, 5 ms a caldo; il tetto di 50 ms tiene margine per macchine lente
  it("eight-measure analysis of a dense 6-track song stays interactive", () => {
    const song = denseSong(6, 64);
    const g = createGuidance();
    const t0 = performance.now();
    g.current(song, 20);
    expect(performance.now() - t0).toBeLessThan(50);
  });
  it("the saved song contains no derived data", () => {
    const song = demoSong();
    createGuidance().current(song, 0);
    expect(JSON.stringify(song)).not.toMatch(/proposal|confidence|analyzer/);
  });
  it("does not change the song", () => {
    const song = demoSong();
    const before = JSON.stringify(song);
    const g = createGuidance();
    g.current(song, 9);
    expect(JSON.stringify(song)).toBe(before);
  });
  it("the cache is bounded: old scopes are dropped", () => {
    const song = denseSong(1, 40);
    const g = createGuidance();
    const a = g.current(song, 0);
    for (let i = 1; i < 40; i++) g.current(song, i); // ogni cursore dà una finestra diversa fino al tetto, 33 in tutto
    expect(g.current(song, 0)).not.toBe(a);
    const b = g.current(song, 39);
    expect(g.current(song, 39)).toBe(b);
  });
  it("two guidance instances do not share a cache", () => {
    const song = demoSong();
    expect(createGuidance().current(song, 2)).not.toBe(createGuidance().current(song, 2));
  });
});

describe("final review: a plain progression is read as one piece, not bar by bar", () => {
  it("every cursor bar of an 8-bar C major progression gives C major", async () => {
    const { emptySong, newTrack } = await import("../model");
    const s = emptySong();
    while (s.bars.length < 8) s.bars.push({ ts: [4, 4], key: 0 });
    s.tracks = [newTrack("keys", "Piano", 8, "#000")];
    const C = 48, F = 53, G = 55, A = 57, D = 50;
    const prog = [[C, C + 4, C + 7], [F, F + 4, F + 7], [G, G + 4, G + 7], [C, C + 4, C + 7], [A, A + 3, A + 7], [D, D + 3, D + 7], [G, G + 4, G + 7], [C, C + 4, C + 7]];
    prog.forEach(([r, t, f], b) => { s.tracks[0].bars[b] = [[r, t, f, r + 12].map(m => ({ d: 4 as const, notes: [{ s: 0, f: m }] }))]; });
    const g = createGuidance();
    for (let b = 0; b < 8; b++) {
      const a = g.current(s, b);
      expect(a.proposals.length, `bar ${b}`).toBeGreaterThan(0);
      expect(a.proposals[0].best.tonic, `bar ${b}`).toBe(0);
    }
  });
});
