import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));
import { type ExportDeps, type MidiIo, runExport } from "./midiexport";
import { analyzeTempoMap } from "./exportmidi";
import { emptySong, demoSong, newTrack, setRepeat } from "./model";
import { parseSmf } from "./smf";

const quarter = { d: 4 as const, notes: [{ s: 0, f: 0 }] };
function rig(over: Partial<ExportDeps> = {}, io: Partial<MidiIo> | null = {}) {
  const writes: { path: string; bytes: Uint8Array }[] = [], said: string[] = [], unavailable: string[] = [], asked: string[] = [], confirmed: number[] = [];
  const deps: ExportDeps = {
    io: io && { choosePath: async s => (asked.push(s), "/out/" + s), write: async (path, bytes) => void writes.push({ path, bytes }), ...io },
    confirm: async r => (confirmed.push(r.materialCount), true),
    say: x => void said.push(x), unavailable: x => void unavailable.push(x), ...over,
  };
  return { deps, writes, said, unavailable, asked, confirmed };
}
const lossy = () => { const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0, trill: true }] }]]; return s; };

describe("runExport", () => {
  it("writes the file the chosen path and says so", async () => {
    const r = rig(), s = demoSong();
    expect(await runExport("midi", s, {}, r.deps)).toBe("done");
    expect(r.writes).toHaveLength(1);
    expect(r.writes[0].path).toBe("/out/" + r.asked[0]);
    expect(parseSmf(r.writes[0].bytes).format).toBe(1);
    expect(r.said[0]).toContain(r.writes[0].path);
  });
  it("names the file after the title and keeps path characters out of it", async () => {
    const r = rig(), s = emptySong(); s.title = 'A/B: "x"\n';
    await runExport("midi", s, {}, r.deps);
    expect(r.asked[0]).toBe("A B x.mid");
    for (const bad of ["a|b", "a\\b", "a*b", "a?b", "a<b>c", "a\u0001b", "a\u001fb"]) {
      const q = rig(), t = emptySong(); t.title = bad;
      await runExport("midi", t, {}, q.deps);
      expect(q.asked[0]).toMatch(/^a b( c)?\.mid$/);
    }
  });
  it("an empty title gets a name", async () => {
    const r = rig(), s = emptySong(); s.title = "  ";
    await runExport("midi", s, {}, r.deps);
    expect(r.asked[0]).toBe("Senza titolo.mid");
  });
  it("without the app nothing is asked or written and the user is told", async () => {
    const r = rig({}, null);
    expect(await runExport("midi", demoSong(), {}, r.deps)).toBe("unavailable");
    expect(r.unavailable).toEqual(["MIDI export works in the app, not in the browser."]);
    expect(r.asked).toEqual([]); expect(r.confirmed).toEqual([]); expect(r.said).toEqual([]);
  });
  it("material losses are confirmed before the path is asked, informational ones are not", async () => {
    const calm = rig(), repeated = emptySong(); setRepeat(repeated.bars, 0, 1, 2);
    await runExport("midi", repeated, {}, calm.deps);
    expect(calm.confirmed).toEqual([]);
    expect(calm.said[0]).toContain("bars play from");
    const lost = rig();
    expect(await runExport("midi", lossy(), {}, lost.deps)).toBe("done");
    expect(lost.confirmed).toEqual([1]);
    expect(lost.said[0]).not.toContain("trill");
  });
  it("refusing the confirmation stops before the path is asked", async () => {
    const r = rig({ confirm: async () => false });
    expect(await runExport("midi", lossy(), {}, r.deps)).toBe("cancelled");
    expect(r.asked).toEqual([]); expect(r.writes).toEqual([]); expect(r.said).toEqual([]);
  });
  it("a cancelled chooser writes nothing and stays silent", async () => {
    const r = rig({}, { choosePath: async () => null });
    expect(await runExport("midi", demoSong(), {}, r.deps)).toBe("cancelled");
    expect(r.writes).toEqual([]); expect(r.said).toEqual([]);
  });
  it("a failed write is reported without throwing and says the old file is untouched", async () => {
    const r = rig({}, { write: async () => { throw new Error("disco pieno"); } });
    expect(await runExport("midi", demoSong(), {}, r.deps)).toBe("failed");
    expect(r.said).toEqual(["Export failed: disco pieno. The previous file is untouched."]);
  });
  it("a failure that is not an Error is still reported", async () => {
    const r = rig({}, { write: () => Promise.reject("no") });
    expect(await runExport("midi", demoSong(), {}, r.deps)).toBe("failed");
    expect(r.said[0]).toContain("no");
  });
  it("a failed chooser is reported", async () => {
    const r = rig({}, { choosePath: async () => { throw new Error("x"); } });
    expect(await runExport("midi", demoSong(), {}, r.deps)).toBe("failed");
    expect(r.writes).toEqual([]);
  });
  it("informational items follow the path in the status line", async () => {
    const r = rig();
    await runExport("midi", demoSong(), {}, r.deps);
    expect(r.said[0]).toContain("20 bars play from 16 written");
    const plain = rig();
    await runExport("midi", emptySong(), {}, plain.deps);
    expect(plain.said[0]).toBe("File written: /out/Senza titolo.mid");
  });
  it("the options reach the file", async () => {
    const a = rig(), b = rig(), s = demoSong();
    await runExport("midi", s, {}, a.deps);
    await runExport("midi", s, { range: { fromBar: 0, toBar: 0 }, humanizePct: 40 }, b.deps);
    expect(b.writes[0].bytes.length).toBeLessThan(a.writes[0].bytes.length);
    expect(b.said[0]).toContain("40");
  });
  it("tracks that need ports are confirmed with the options given", async () => {
    const s = emptySong(); s.tracks = Array.from({ length: 17 }, (_, i) => newTrack("electric", `T${i}`, 8, "#000"));
    const one = rig(), two = rig();
    await runExport("midi", s, {}, one.deps);
    await runExport("midi", s, { maxPorts: 2 }, two.deps);
    expect(one.confirmed).toHaveLength(1);
    expect(two.confirmed).toEqual([]);
  });
});

describe("tempo map export", () => {
  it("writes the conductor track alone and says there are no notes", async () => {
    const r = rig(), s = demoSong();
    expect(await runExport("tempoMap", s, {}, r.deps)).toBe("done");
    const p = parseSmf(r.writes[0].bytes);
    expect(p.tracks).toHaveLength(1);
    expect(p.tracks[0].some(e => e.type === "on")).toBe(false);
    expect(r.said[0]).toContain("no notes");
    expect(r.asked[0]).toBe("Senza titolo tempi.mid".replace("Senza titolo", s.title));
  });
  it("a technique that sounds plain in a note file does not weigh on a file without notes", async () => {
    const r = rig();
    await runExport("tempoMap", lossy(), {}, r.deps);
    expect(r.confirmed).toEqual([]);
    expect(analyzeTempoMap(lossy()).materialCount).toBe(0);
  });
  it("a marker range end is a material loss and is confirmed", async () => {
    const s = emptySong(); s.bars[1].marker = "Hook"; s.bars[1].markerEnd = 3;
    const r = rig();
    await runExport("tempoMap", s, {}, r.deps);
    expect(r.confirmed).toEqual([1]);
  });
  it("keeps the other conductor items and only those", () => {
    const s = emptySong(); s.bars[0].pickup = true; s.tracks[0].bars[0] = [[quarter]]; setRepeat(s.bars, 1, 2, 2);
    expect(analyzeTempoMap(s).items.map(i => i.code).sort()).toEqual(["pickup.offset", "repeats.expanded"]);
  });
  it("without the app the tempo map is unavailable too", async () => {
    const r = rig({}, null);
    expect(await runExport("tempoMap", demoSong(), {}, r.deps)).toBe("unavailable");
  });
});
