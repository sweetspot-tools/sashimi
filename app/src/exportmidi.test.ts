import { describe, expect, it } from "vitest";
import { analyzeExport, analyzeTempoMap, exportMidi } from "./exportmidi";
import { PPQ, compilePlay } from "./perfplan";
import { Q, demoSong, emptySong, newTrack, setRepeat } from "./model";
import { parseSmf } from "./smf";

const codes = (r: { items: { code: string }[] }) => r.items.map(i => i.code);
const quarter = (f = 0) => ({ d: 4 as const, notes: [{ s: 0, f }] });

describe("exportMidi", () => {
  it("complete export is type 1, unrolled, and ends at the plan duration", () => {
    const song = demoSong(), plan = compilePlay(song);
    const p = parseSmf(exportMidi(song).bytes);
    expect(p.format).toBe(1);
    expect(p.tracks).toHaveLength(1 + song.tracks.length);
    expect(Math.max(...p.tracks.flat().map(e => e.at))).toBe(Math.round((plan.durationTicks * PPQ) / Q));
  });
  it("track zero is the conductor with the tempo map and every other track carries notes", () => {
    const p = parseSmf(exportMidi(demoSong()).bytes);
    expect(p.tracks[0].some(e => e.type === "tempo")).toBe(true);
    expect(p.tracks[0].some(e => e.type === "on")).toBe(false);
    expect(p.tracks.slice(1).every(t => t.some(e => e.type === "on"))).toBe(true);
  });
  it("every track ends at the same tick, the end of the performance", () => {
    const song = demoSong(), end = Math.round((compilePlay(song).durationTicks * PPQ) / Q);
    for (const t of parseSmf(exportMidi(song).bytes).tracks) expect(t.at(-1)).toEqual({ at: end, type: "end" });
  });
  it("range export reattacks and truncates", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 0 }] }]];
    const p = parseSmf(exportMidi(s, { range: { fromBar: 0, toBar: 0 } }).bytes);
    expect(p.tracks[1].filter(e => e.type === "off").every(e => e.at <= 4 * PPQ)).toBe(true);
    expect(p.tracks[1].at(-1)!.at).toBe(4 * PPQ);
  });
  it("a range that starts mid-song begins at tick zero and reattacks a held note", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 0 }] }]]; s.tracks[0].bars[1] = [[{ d: 2, notes: [{ s: 0, f: 0, tie: true }] }, quarter(2), quarter(3)]];
    const p = parseSmf(exportMidi(s, { range: { fromBar: 1, toBar: 1 } }).bytes);
    const on = p.tracks[1].filter(e => e.type === "on");
    expect(on[0].at).toBe(0);
    expect(p.tracks[1].at(-1)!.at).toBe(4 * PPQ);
    expect(p.tracks[0].at(-1)!.at).toBe(4 * PPQ);
  });
  it("a range takes the bars between its ends and stops at the end of the last one", () => {
    const s = emptySong(); for (let i = 0; i < 4; i++) s.tracks[0].bars[i] = [[quarter(i)]];
    const p = parseSmf(exportMidi(s, { range: { fromBar: 1, toBar: 2 } }).bytes);
    expect(p.tracks[1].filter(e => e.type === "on").map(e => e.at)).toEqual([0, 4 * PPQ]);
    expect(p.tracks[0].at(-1)!.at).toBe(8 * PPQ);
  });
  it("reversed or out of range bars are put right", () => {
    const s = emptySong(); for (let i = 0; i < 4; i++) s.tracks[0].bars[i] = [[quarter(i)]];
    const a = exportMidi(s, { range: { fromBar: 2, toBar: 1 } }).bytes, b = exportMidi(s, { range: { fromBar: 1, toBar: 2 } }).bytes;
    expect(a).toEqual(b);
    const c = parseSmf(exportMidi(s, { range: { fromBar: 6, toBar: 99 } }).bytes);
    expect(c.tracks[0].at(-1)!.at).toBe(2 * 4 * PPQ);
    const d = parseSmf(exportMidi(s, { range: { fromBar: -5, toBar: 0 } }).bytes);
    expect(d.tracks[0].at(-1)!.at).toBe(4 * PPQ);
  });
  it("a range inside a repeat takes the first pass", () => {
    const s = emptySong(); for (let i = 0; i < 3; i++) s.tracks[0].bars[i] = [[quarter(i)]]; setRepeat(s.bars, 0, 1, 2);
    const p = parseSmf(exportMidi(s, { range: { fromBar: 0, toBar: 1 } }).bytes);
    expect(p.tracks[0].at(-1)!.at).toBe(8 * PPQ);
    expect(p.tracks[1].filter(e => e.type === "on")).toHaveLength(2);
  });
  it("a range that ends before it starts on the written page still follows the playing order", () => {
    const s = emptySong(); for (let i = 0; i < 4; i++) s.tracks[0].bars[i] = [[quarter(i)]]; setRepeat(s.bars, 0, 3, 2);
    const p = parseSmf(exportMidi(s, { range: { fromBar: 3, toBar: 3 } }).bytes);
    expect(p.tracks[0].at(-1)!.at).toBe(4 * PPQ);
  });
  it("a range that plays nothing writes an empty file and says so", () => {
    const s = emptySong(); s.bars[1].repeatEnd = 2; s.bars[0].repeatStart = true; s.bars[1].ending = [2]; s.bars[2].ending = [1];
    const r = analyzeExport(s, { range: { fromBar: 1, toBar: 1 } });
    expect(codes(r)).toContain("range.empty");
    expect(r.items.find(i => i.code === "range.empty")).toMatchObject({ material: true });
    const p = parseSmf(exportMidi(s, { range: { fromBar: 1, toBar: 1 } }).bytes);
    expect(p.tracks.flat().some(e => e.type === "on")).toBe(false);
    expect(p.tracks[0].at(-1)!.at).toBe(0);
  });
  it("a written bar that never plays does not stop the rest of the range", () => {
    const s = emptySong(); for (let i = 0; i < 4; i++) s.tracks[0].bars[i] = [[quarter(i)]];
    s.bars[0].repeatStart = true; s.bars[1].repeatEnd = 2; s.bars[1].ending = [2]; s.bars[2].ending = [1];
    const plays = compilePlay(s).occurrences.map(o => o.bar);
    expect(plays).not.toContain(1);
    const tail = parseSmf(exportMidi(s, { range: { fromBar: 1, toBar: 3 } }).bytes);
    expect(tail.tracks[0].at(-1)!.at).toBe(2 * 4 * PPQ);
    const head = parseSmf(exportMidi(s, { range: { fromBar: 0, toBar: 1 } }).bytes);
    expect(head.tracks[0].at(-1)!.at).toBe(4 * PPQ);
    expect(head.tracks[1].filter(e => e.type === "on")).toHaveLength(1);
  });
  it("keeps the pickup silence for a range from bar zero, and drops it from a later bar", () => {
    const s = emptySong(); s.bars[0].pickup = true; s.tracks[0].bars[0] = [[quarter()]]; s.tracks[0].bars[1] = [[quarter(), quarter(), quarter(), quarter()]];
    const whole = parseSmf(exportMidi(s, { range: { fromBar: 0, toBar: 1 } }).bytes), later = parseSmf(exportMidi(s, { range: { fromBar: 1, toBar: 1 } }).bytes);
    expect(whole.tracks[1].find(e => e.type === "on")!.at).toBe(3 * PPQ);
    expect(later.tracks[1].find(e => e.type === "on")!.at).toBe(0);
    expect(codes(analyzeExport(s, { range: { fromBar: 0, toBar: 1 } }))).toContain("pickup.offset");
    expect(codes(analyzeExport(s, { range: { fromBar: 1, toBar: 1 } }))).not.toContain("pickup.offset");
  });
  it("the file ends after the pickup silence plus the performance", () => {
    const s = emptySong(); s.bars[0].pickup = true; s.tracks[0].bars[0] = [[quarter()]]; s.tracks[0].bars[1] = [[quarter(), quarter(), quarter(), quarter()]];
    const plan = compilePlay(s), end = Math.round(((plan.leadTicks + plan.durationTicks) * PPQ) / Q);
    expect(end).toBeGreaterThan(Math.round((plan.durationTicks * PPQ) / Q));
    for (const t of parseSmf(exportMidi(s).bytes).tracks) expect(t.at(-1)).toEqual({ at: end, type: "end" });
  });
  it("bad numbers in the options are put right", () => {
    const s = emptySong(); for (let i = 0; i < 4; i++) s.tracks[0].bars[i] = [[quarter(i)]];
    const nan = parseSmf(exportMidi(s, { range: { fromBar: NaN, toBar: NaN } }).bytes);
    expect(nan.tracks[0].at(-1)!.at).toBe(4 * PPQ);
    expect(exportMidi(s, { humanizePct: NaN }).bytes).toEqual(exportMidi(s).bytes);
    expect(exportMidi(s, { humanizePct: -40 }).bytes).toEqual(exportMidi(s).bytes);
    expect(exportMidi(s, { humanizePct: 500 }).bytes).toEqual(exportMidi(s, { humanizePct: 100 }).bytes);
    expect(analyzeExport(s, { humanizePct: 500 }).items.find(i => i.code === "humanize.included")!.text).toContain("100");
    expect(codes(analyzeExport(s, { humanizePct: NaN }))).not.toContain("humanize.included");
    expect(codes(analyzeExport(s, { humanizePct: -40 }))).not.toContain("humanize.included");
  });
  it("two exports of the same song are byte-identical", () => expect(exportMidi(demoSong()).bytes).toEqual(exportMidi(demoSong()).bytes));
  it("humanization changes the notes only when requested, never the structure", () => {
    const plain = exportMidi(demoSong()).bytes;
    expect(exportMidi(demoSong(), { humanizePct: 0 }).bytes).toEqual(plain);
    const h = exportMidi(demoSong(), { humanizePct: 60 }).bytes;
    expect(h).not.toEqual(plain);
    expect(exportMidi(demoSong(), { humanizePct: 60 }).bytes).toEqual(h);
    const a = parseSmf(plain), b = parseSmf(h);
    expect(b.tracks[0]).toEqual(a.tracks[0]);
    expect(b.tracks.map(t => t.at(-1))).toEqual(a.tracks.map(t => t.at(-1)));
  });
  it("more tracks than channels need ports; the default stays on one port and reports it", () => {
    const s = emptySong(); s.tracks = Array.from({ length: 17 }, (_, i) => newTrack("electric", `T${i}`, 8, "#000"));
    expect(codes(analyzeExport(s))).toContain("midi.tracks.shared");
    expect(analyzeExport(s).materialCount).toBeGreaterThan(0);
    expect(codes(analyzeExport(s, { maxPorts: 2 }))).not.toContain("midi.tracks.shared");
    expect(parseSmf(exportMidi(s, { maxPorts: 2 }).bytes).tracks[17].some(e => e.type === "port")).toBe(true);
  });
});

describe("analyzeExport", () => {
  it("humanization is off unless requested and then reported", () => {
    expect(analyzeExport(demoSong()).items.map(i => i.code)).not.toContain("humanize.included");
    expect(analyzeExport(demoSong(), { humanizePct: 30 }).items.map(i => i.code)).toContain("humanize.included");
    expect(analyzeExport(demoSong(), { humanizePct: 30 }).items.find(i => i.code === "humanize.included")!.text).toContain("30");
  });
  it("reports a range marker end loss and the pickup offset", () => {
    const s = emptySong(); s.bars[0].pickup = true; s.tracks[0].bars[0] = [[quarter()]]; s.bars[1].marker = "Hook"; s.bars[1].markerEnd = 3;
    const r = analyzeExport(s), c = codes(r);
    expect(c).toContain("marker.range.end.lost");
    expect(c).toContain("pickup.offset");
    expect(r.items.find(i => i.code === "marker.range.end.lost")).toMatchObject({ material: true, scope: "bar 2" });
    expect(r.items.find(i => i.code === "marker.range.end.lost")!.text).toContain("Hook");
    expect(r.items.find(i => i.code === "pickup.offset")).toMatchObject({ material: false });
    expect(r.items.find(i => i.code === "pickup.offset")!.text).toContain("3 quarter");
  });
  it("a marker outside the exported range is not reported", () => {
    const s = emptySong(); s.bars[3].marker = "Hook"; s.bars[3].markerEnd = 5;
    expect(codes(analyzeExport(s, { range: { fromBar: 0, toBar: 1 } }))).not.toContain("marker.range.end.lost");
    expect(codes(analyzeExport(s))).toContain("marker.range.end.lost");
  });
  it("an end without a name is not a marker", () => {
    const s = emptySong(); s.bars[1].markerEnd = 3;
    expect(codes(analyzeExport(s))).not.toContain("marker.range.end.lost");
  });
  it("a single point marker loses nothing", () => {
    const s = emptySong(); s.bars[1].marker = "Hook";
    expect(codes(analyzeExport(s))).not.toContain("marker.range.end.lost");
  });
  it("a pickup with no notes adds no silence and reports no offset", () => {
    const s = emptySong(); s.bars[0].pickup = true;
    expect(codes(analyzeExport(s))).not.toContain("pickup.offset");
  });
  it("material losses are counted, repeat expansion is informational", () => {
    const r = analyzeExport(demoSong());
    const item = r.items.find(i => i.code === "repeats.expanded")!;
    expect(item.material).toBe(false);
    expect(item.text).toContain("20 bars play from 16 written");
    expect(r.materialCount).toBe(r.items.filter(i => i.material).length);
  });
  it("a song without repeats has no expansion item", () => expect(codes(analyzeExport(emptySong()))).not.toContain("repeats.expanded"));
  it("reports techniques that sound plain and counts them as material", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0, trill: true }] }]];
    const r = analyzeExport(s);
    expect(codes(r)).toContain("technique.approximated");
    expect(r.materialCount).toBe(1);
  });
  it("reports a channel the expression could not get", () => {
    const s = emptySong(); s.tracks = Array.from({ length: 15 }, (_, i) => newTrack("electric", `T${i}`, 8, "#000"));
    s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 5, bend: 4 }, { s: 1, f: 5 }] }]];
    expect(codes(analyzeExport(s))).toContain("midi.channels.exhausted");
  });
  it("keeps the notes of an overfull bar out and says so without making it material", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[quarter(), quarter(), quarter(), quarter(), quarter()]];
    const r = analyzeExport(s), i = r.items.find(x => x.code === "bar.overfull")!;
    expect(i.material).toBe(false);
    expect(r.materialCount).toBe(0);
  });
  it("the tempo-map report tells about left out experiments too", () => {
    expect(analyzeTempoMap(emptySong(), { excludedExperiments: 2 }).items.map(i => i.code)).toContain("experiments.excluded");
    expect(analyzeTempoMap(emptySong()).items.map(i => i.code)).not.toContain("experiments.excluded");
  });
  it("tells how many active experiments were left out", () => {
    expect(codes(analyzeExport(emptySong()))).not.toContain("experiments.excluded");
    expect(codes(analyzeExport(emptySong(), { excludedExperiments: 0 }))).not.toContain("experiments.excluded");
    const i = analyzeExport(emptySong(), { excludedExperiments: 2 }).items.find(x => x.code === "experiments.excluded")!;
    expect(i).toMatchObject({ material: false });
    expect(i.text).toContain("2 active");
  });
  it("is the report that the export gives", () => {
    const s = demoSong(), opts = { humanizePct: 20, maxPorts: 1 };
    expect(analyzeExport(s, opts)).toEqual(exportMidi(s, opts).report);
  });
  it("items carry code, scope, material and text", () => {
    for (const i of analyzeExport(demoSong(), { humanizePct: 10 }).items) expect(Object.keys(i).sort()).toEqual(["code", "material", "scope", "text"]);
  });
});
