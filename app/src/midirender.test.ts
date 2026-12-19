import { describe, expect, it } from "vitest";
import { GM_PROGRAM, renderTracks } from "./midirender";
import { allocate } from "./midialloc";
import { humanize } from "./humanize";
import { PPQ, boundPlan, compilePlay } from "./perfplan";
import { type MidiEvent } from "./smf";
import { type Beat, Q, type Song, demoSong, emptySong, newTrack } from "./model";

const run = (s: Song, maxPorts = 1) => { const alloc = allocate(s.tracks, { maxPorts }); return { alloc, ...renderTracks(compilePlay(s), s, alloc) }; };
type Ev<T extends MidiEvent["type"]> = Extract<MidiEvent, { type: T }>;
const of = <T extends MidiEvent["type"]>(events: MidiEvent[], type: T) => events.filter((e): e is Ev<T> => e.type === type);
const one = (notes: Beat["notes"], extra: Partial<Beat> = {}): Song => { const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes, ...extra }]]; return s; };

describe("renderTracks", () => {
  it("emits one midi track per sashimi track with program, volume and pan", () => {
    const song = demoSong(), { tracks } = run(song);
    expect(tracks).toHaveLength(song.tracks.length);
    expect(tracks[0].find(e => e.type === "program")).toBeDefined();
    expect(tracks[0].find(e => e.type === "cc" && e.cc === 7)).toBeDefined();
  });
  it("notes on and off pair up and the drum track uses channel 10", () => {
    const song = demoSong(), { tracks } = run(song);
    const drums = tracks[4].filter(e => e.type === "on");
    expect(drums.length).toBeGreaterThan(0);
    expect(drums.every(e => e.type === "on" && e.ch === 9)).toBe(true);
    for (const t of tracks) expect(t.filter(e => e.type === "on").length).toBe(t.filter(e => e.type === "off").length);
  });
  it("a bend on one string of a chord goes to a borrowed channel, not to the chord", () => {
    const s = one([{ s: 0, f: 5, bend: 4 }, { s: 1, f: 5 }]);
    const { tracks, alloc } = run(s);
    const on = tracks[0].filter(e => e.type === "on") as { ch: number; key: number }[];
    expect(new Set(on.map(e => e.ch)).size).toBe(2);
    const plain = on.find(e => e.key === s.tracks[0].strings[1] + 5)!, bent = on.find(e => e.key === s.tracks[0].strings[0] + 5)!;
    expect(plain.ch).toBe(alloc.primary[0].ch);
    expect(bent.ch).not.toBe(alloc.primary[0].ch);
    expect(of(tracks[0], "bend").every(e => e.ch === bent.ch)).toBe(true);
  });
  it("a trill is reported as approximated", () => {
    const s = one([{ s: 0, f: 5, trill: true }]);
    const d = run(s).diagnostics.filter(x => x.code === "technique.approximated");
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ scope: "track 1", material: true });
    expect(d[0].text).toContain("trill");
  });
  it("every note off precedes the end of the track", () => {
    const song = demoSong(), plan = compilePlay(song), { tracks } = run(song);
    const end = Math.round(((plan.leadTicks + plan.durationTicks) * PPQ) / Q);
    for (const t of tracks) expect(Math.max(...t.map(e => e.at))).toBeLessThanOrEqual(end);
  });
});

describe("notes", () => {
  it("writes pitch, position and length in ticks of 960 per quarter", () => {
    const s = one([{ s: 0, f: 5 }]);
    const { tracks } = run(s);
    expect(of(tracks[0], "on")).toEqual([{ at: 0, type: "on", ch: 0, key: s.tracks[0].strings[0] + 5, vel: 72 }]);
    expect(of(tracks[0], "off")).toEqual([{ at: PPQ, type: "off", ch: 0, key: s.tracks[0].strings[0] + 5 }]);
  });
  it("a tied note is one note for its whole length", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 2, notes: [{ s: 0, f: 5 }] }, { d: 2, notes: [{ s: 0, f: 5, tie: true }] }]];
    const { tracks } = run(s);
    expect(of(tracks[0], "on")).toHaveLength(1);
    expect(of(tracks[0], "off")[0].at).toBe(4 * PPQ);
  });
  it("velocity follows dynamic, accent and ghost, kept between 1 and 127", () => {
    const vel = (notes: Beat["notes"], extra: Partial<Beat> = {}) => of(run(one(notes, extra)).tracks[0], "on")[0].vel;
    expect(vel([{ s: 0, f: 0, accent: "accent" }])).toBe(90);
    expect(vel([{ s: 0, f: 0, ghost: true }])).toBe(36);
    expect(vel([{ s: 0, f: 0 }], { dyn: "fff" })).toBe(122);
    expect(vel([{ s: 0, f: 0, accent: "accent" }], { dyn: "fff" })).toBe(127);
    expect(vel([{ s: 0, f: 0 }], { dyn: "ppp" })).toBe(23);
  });
  it("staccato and palm mute halve the length, a dead note is short and softer", () => {
    const len = (n: Beat["notes"][number]) => { const t = run(one([n])).tracks[0]; return [of(t, "off")[0].at, of(t, "on")[0].vel]; };
    expect(len({ s: 0, f: 0, staccato: true })[0]).toBe(PPQ / 2);
    expect(len({ s: 0, f: 0, palmMute: true })[0]).toBe(PPQ / 2);
    expect(len({ s: 0, f: 0, dead: true })).toEqual([PPQ / 8, 43]);
  });
  it("a dead note never outlasts its beat", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 64, notes: [{ s: 0, f: 0, dead: true }] }, { d: 4, notes: [] }]];
    expect(of(run(s).tracks[0], "off")[0].at).toBe(Math.round(PPQ / 16));
  });
  it("a pitch outside the keyboard is kept inside 0 to 127", () => {
    const s = one([{ s: 0, f: 100 }]);
    expect(of(run(s).tracks[0], "on")[0].key).toBe(127);
  });
  it("percussion hits are short, on channel 10, with the piece number as key", () => {
    const s = emptySong(); s.tracks[0] = newTrack("drums", "D", 8, "#000"); s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 38 }] }]];
    const t = run(s).tracks[0];
    expect(of(t, "on")).toEqual([{ at: 0, type: "on", ch: 9, key: 38, vel: 72 }]);
    expect(of(t, "off")[0].at).toBe(PPQ / 8);
    expect(of(t, "program")).toEqual([]);
  });
  it("a pickup moves every event by the missing silence", () => {
    const s = emptySong(); s.bars[0].pickup = true; s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0 }] }]];
    const t = run(s).tracks[0];
    expect(of(t, "on")[0].at).toBe(3 * PPQ);
    expect(of(t, "off")[0].at).toBe(4 * PPQ);
    expect(of(t, "program")[0].at).toBe(0);
  });
  it("a range plan keeps the reattacked note from the first tick", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 0 }] }]];
    const alloc = allocate(s.tracks, { maxPorts: 1 }), t = renderTracks(boundPlan(compilePlay(s), Q, 3 * Q), s, alloc).tracks[0];
    expect(of(t, "on")[0].at).toBe(0);
    expect(of(t, "off")[0].at).toBe(2 * PPQ);
  });
  it("two exports of the same song are identical", () => {
    const a = run(demoSong()).tracks, b = run(demoSong()).tracks;
    expect(a).toEqual(b);
  });
});

describe("track setup", () => {
  it("names the track and sets program, volume and pan on its channel at the start", () => {
    const s = emptySong(); s.tracks[0].name = "Chitarra"; s.tracks[0].volume = 80; s.tracks[0].pan = 0;
    const t = run(s).tracks[0];
    expect(t.filter(e => e.at === 0).map(e => e.type)).toEqual(["trackName", "program", "cc", "cc"]);
    expect(of(t, "trackName")[0].text).toBe("Chitarra");
    expect(of(t, "program")[0]).toEqual({ at: 0, type: "program", ch: 0, value: 27 });
    expect(of(t, "cc").map(e => [e.cc, e.value])).toEqual([[7, 102], [10, 64]]);
  });
  it("maps volume and pan to the controller range", () => {
    const cc = (volume: number, pan: number, n: number) => { const s = emptySong(); s.tracks[0].volume = volume; s.tracks[0].pan = pan; return of(run(s).tracks[0], "cc").find(e => e.cc === n)!.value; };
    expect([cc(0, 0, 7), cc(100, 0, 7), cc(50, 0, 7)]).toEqual([0, 127, 64]);
    expect([cc(80, -100, 10), cc(80, 100, 10), cc(80, 50, 10), cc(80, -50, 10)]).toEqual([1, 127, 96, 33]);
  });
  it("a muted track is still written, its notes are content", () => {
    const s = one([{ s: 0, f: 0 }]); s.tracks[0].mute = true;
    expect(of(run(s).tracks[0], "on")).toHaveLength(1);
  });
  it("chooses the General MIDI program from the instrument, then from the kind", () => {
    const prog = (kind: "electric" | "acoustic" | "bass" | "keys", instrument?: string) => { const s = emptySong(); s.tracks[0] = newTrack(kind, "x", 8, "#000"); if (instrument) s.tracks[0].instrument = instrument; return of(run(s).tracks[0], "program")[0].value; };
    expect([prog("electric"), prog("acoustic"), prog("bass"), prog("keys")]).toEqual([27, 25, 33, 0]);
    expect([prog("acoustic", "classical"), prog("acoustic", "ukulele"), prog("acoustic", "banjo"), prog("acoustic", "unknown")]).toEqual([24, 24, 105, 25]);
    expect(GM_PROGRAM.electric).toBe(27);
  });
  it("a track on a further port says so first", () => {
    const s = emptySong(); s.tracks = Array.from({ length: 17 }, (_, i) => newTrack("electric", `T${i}`, 8, "#000"));
    const { tracks, alloc } = run(s, 2);
    expect(alloc.primary[16].port).toBe(1);
    expect(of(tracks[16], "port")).toEqual([{ at: 0, type: "port", value: 1 }]);
    expect(tracks[16].find(e => e.at === 0)!.type === "trackName" || tracks[16].find(e => e.at === 0)!.type === "port").toBe(true);
    expect(of(tracks[0], "port")).toEqual([]);
  });
});

describe("expression", () => {
  const bendsOf = (s: Song) => { const t = run(s).tracks[0]; return { t, bends: of(t, "bend"), on: of(t, "on")[0], off: of(t, "off")[0] }; };
  it("a bend rises from the centre to the target, then returns to the centre after the note", () => {
    const { bends, off } = bendsOf(one([{ s: 0, f: 0, bend: 2 }]));
    expect(bends[0]).toMatchObject({ at: 0, value: 8192 });
    expect(bends.at(-2)).toMatchObject({ at: 384, value: 12288 });
    expect(bends.at(-1)).toMatchObject({ at: off.at, value: 8192 });
    expect(bends.slice(0, -1).map(b => b.value)).toEqual([...bends.slice(0, -1).map(b => b.value)].sort((a, b) => a - b));
  });
  it("the rise is in four even steps and never longer than half a quarter", () => {
    expect(bendsOf(one([{ s: 0, f: 0, bend: 2 }])).bends.map(b => [b.at, b.value])).toEqual([[0, 8192], [96, 9216], [192, 10240], [288, 11264], [384, 12288], [960, 8192]]);
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 0, bend: 2 }] }]];
    expect(bendsOf(s).bends.map(b => b.at)).toEqual([0, 120, 240, 360, 480, 4 * PPQ]);
  });
  it("a bend together with a slide keeps only the bend", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 3, bend: 2, slide: "shift" }] }, { d: 4, notes: [{ s: 0, f: 4 }] }]];
    expect(bendsOf(s).bends.map(b => b.at)).toEqual([0, 96, 192, 288, 384, 960]);
  });
  it("a legato slide glides like a shift slide", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 3, slide: "legato" }] }, { d: 4, notes: [{ s: 0, f: 4 }] }]];
    expect(of(run(s).tracks[0], "bend").at(-2)).toMatchObject({ at: PPQ, value: 12288 });
  });
  it("a slide of exactly two semitones is not clamped nor reported", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0, slide: "shift" }] }, { d: 4, notes: [{ s: 0, f: 2 }] }]];
    const r = run(s);
    expect(of(r.tracks[0], "bend").at(-2)!.value).toBe(16383);
    expect(r.diagnostics).toEqual([]);
  });
  it("a slide down glides below the centre", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 3, slide: "shift" }] }, { d: 4, notes: [{ s: 0, f: 2 }] }]];
    expect(of(run(s).tracks[0], "bend").at(-2)!.value).toBe(4096);
  });
  it("a bend on a lone note stays on the track channel", () => {
    const { t, bends } = bendsOf(one([{ s: 0, f: 0, bend: 2 }]));
    expect(bends.every(b => b.ch === of(t, "on")[0].ch)).toBe(true);
  });
  it("a bend wider than two semitones is clamped and reported", () => {
    const wide = run(one([{ s: 0, f: 0, bend: 5 }]));
    expect(Math.max(...of(wide.tracks[0], "bend").map(b => b.value))).toBe(16383);
    expect(wide.diagnostics.filter(d => d.code === "technique.approximated")).toHaveLength(1);
    expect(run(one([{ s: 0, f: 0, bend: 4 }])).diagnostics).toEqual([]);
  });
  it("vibrato uses the modulation wheel for the length of the note", () => {
    const wide = run(one([{ s: 0, f: 0, vibrato: "wide" }])).tracks[0], slight = run(one([{ s: 0, f: 0, vibrato: "slight" }])).tracks[0];
    expect(of(wide, "cc").filter(e => e.cc === 1).map(e => [e.at, e.value])).toEqual([[0, 64], [PPQ, 0]]);
    expect(of(slight, "cc").filter(e => e.cc === 1).map(e => e.value)).toEqual([32, 0]);
  });
  it("a slide glides over the last part of the note towards the next note", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 3, slide: "shift" }] }, { d: 4, notes: [{ s: 0, f: 4 }] }]];
    const b = of(run(s).tracks[0], "bend");
    expect(b[0]).toMatchObject({ at: Math.round(PPQ * 0.6), value: 8192 });
    expect(b.at(-2)).toMatchObject({ at: PPQ, value: 12288 });
    expect(b.at(-1)).toMatchObject({ at: PPQ, value: 8192 });
  });
  it("a slide with no next note on the string does nothing", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 3, slide: "legato" }] }, { d: 4, notes: [{ s: 1, f: 4 }] }]];
    expect(of(run(s).tracks[0], "bend")).toEqual([]);
  });
  it("a slide of more than two semitones is clamped and reported", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0, slide: "shift" }] }, { d: 4, notes: [{ s: 0, f: 7 }] }]];
    const r = run(s);
    expect(Math.max(...of(r.tracks[0], "bend").map(b => b.value))).toBe(16383);
    expect(r.diagnostics.map(d => d.code)).toEqual(["technique.approximated"]);
  });
  it("a borrowed channel gets the program, volume and pan of its track, then is cleaned", () => {
    const s = one([{ s: 0, f: 5, bend: 2, }, { s: 1, f: 5 }]);
    const { tracks, alloc } = run(s), on = of(tracks[0], "on"), bent = on.find(e => e.ch !== alloc.primary[0].ch)!;
    const at = (type: MidiEvent["type"]) => tracks[0].filter(e => e.type === type && (e as { ch?: number }).ch === bent.ch);
    expect(at("program")).toEqual([{ at: 0, type: "program", ch: bent.ch, value: 27 }]);
    expect(of(tracks[0], "cc").filter(e => e.ch === bent.ch).map(e => [e.cc, e.value, e.at])).toEqual([[7, 102, 0], [10, 64, 0], [11, 127, 0]]);
    expect(of(tracks[0], "bend").filter(e => e.ch === bent.ch).at(-1)).toMatchObject({ at: PPQ, value: 8192 });
  });
  it("a borrowed channel is free again once the note is over", () => {
    const chord = { d: 4 as const, notes: [{ s: 0, f: 5, bend: 2 }, { s: 1, f: 5 }] };
    const s = emptySong(); s.tracks[0].bars[0] = [[chord, { d: 4, notes: [] }, chord]];
    const on = of(run(s).tracks[0], "on");
    expect(on).toHaveLength(4);
    expect(new Set(on.map(e => e.ch)).size).toBe(2);
  });
  it("a borrowed channel is not handed out again on the tick its cleanup is sent", () => {
    const chord = { d: 4 as const, notes: [{ s: 0, f: 5, bend: 2 }, { s: 1, f: 5 }] };
    const s = emptySong(); s.tracks[0].bars[0] = [[chord, chord]];
    const on = of(run(s).tracks[0], "on").filter(e => e.at === PPQ);
    expect(new Set(on.map(e => e.ch)).size).toBe(2);
    expect(new Set(of(run(s).tracks[0], "on").map(e => e.ch)).size).toBe(3);
  });
  it("notes from two voices that sound together make the bent one borrow", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 5, bend: 2 }] }], [{ d: 4, notes: [{ s: 3, f: 5 }] }]];
    expect(new Set(of(run(s).tracks[0], "on").map(e => e.ch)).size).toBe(2);
  });
  it("two bent notes in a row share the track channel and the second bend is not wiped", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 5, bend: 2 }] }, { d: 4, notes: [{ s: 0, f: 7, bend: 2 }] }]];
    const t = run(s).tracks[0], at = t.map(e => `${e.at}:${e.type}`);
    expect(new Set(of(t, "on").map(e => e.ch)).size).toBe(1);
    const i = at.indexOf(`${PPQ}:off`);
    expect(at.slice(i, i + 4)).toEqual([`${PPQ}:off`, `${PPQ}:bend`, `${PPQ}:bend`, `${PPQ}:on`]);
    expect(of(t, "bend").filter(b => b.at === PPQ).map(b => b.value)).toEqual([8192, 8192]);
  });
  it("exhausted pool reports a loss instead of bending the shared channel", () => {
    const s = emptySong(); s.tracks = Array.from({ length: 15 }, (_, i) => newTrack("electric", `T${i}`, 8, "#000"));
    s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 5, bend: 4 }, { s: 1, f: 5 }] }]];
    const { tracks, alloc } = run(s);
    expect(of(tracks[0], "bend")).toEqual([]);
    expect(new Set(of(tracks[0], "on").map(e => e.ch)).size).toBe(1);
    expect(alloc.losses.some(l => l.code === "midi.channels.exhausted" && l.material)).toBe(true);
  });
  it("a lone bend on a channel that other tracks share is not written there", () => {
    const s = emptySong(); s.tracks = Array.from({ length: 16 }, (_, i) => newTrack("electric", `T${i}`, 8, "#000"));
    s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 1, f: 5 }] }]];
    s.tracks[15].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 5, bend: 4 }] }]];
    const { tracks, alloc } = run(s);
    expect(alloc.primary[0]).toEqual(alloc.primary[15]);
    expect(of(tracks[15], "bend")).toEqual([]);
    expect(alloc.losses.some(l => l.code === "midi.channels.exhausted" && l.scope === "track 16")).toBe(true);
  });
  it("another track on the same port but another channel does not make the channel shared", () => {
    const s = emptySong(); s.tracks = [newTrack("electric", "A", 8, "#000"), newTrack("electric", "B", 8, "#000")];
    s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 5, bend: 4 }] }]];
    const { tracks, alloc } = run(s);
    expect(alloc.primary[0].ch).not.toBe(alloc.primary[1].ch);
    expect(of(tracks[0], "bend").length).toBeGreaterThan(0);
    expect(of(tracks[0], "bend").every(e => e.ch === alloc.primary[0].ch)).toBe(true);
  });
  it("a lone bend on a channel nobody else uses is still written on it", () => {
    const { tracks, alloc } = run(one([{ s: 0, f: 5, bend: 4 }]));
    expect(of(tracks[0], "bend").length).toBeGreaterThan(0);
    expect(of(tracks[0], "bend").every(e => e.ch === alloc.primary[0].ch)).toBe(true);
  });
  it("a vibrato without a channel to borrow is dropped whole, with no cleanup either", () => {
    const s = emptySong(); s.tracks = Array.from({ length: 15 }, (_, i) => newTrack("electric", `T${i}`, 8, "#000"));
    s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 5, vibrato: "wide" }, { s: 1, f: 5 }] }]];
    expect(of(run(s).tracks[0], "cc").filter(e => e.cc === 1)).toEqual([]);
  });
  it("a vibrato on a chord note is borrowed the same way", () => {
    const s = one([{ s: 0, f: 5, vibrato: "wide" }, { s: 1, f: 5 }]);
    const { tracks, alloc } = run(s);
    expect(of(tracks[0], "cc").filter(e => e.cc === 1).every(e => e.ch !== alloc.primary[0].ch)).toBe(true);
  });
});

describe("hairpins", () => {
  const swell = (kind: "cresc" | "dim") => { const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0 }], hairpin: kind }, { d: 4, notes: [{ s: 0, f: 0 }], hairpin: kind }, { d: 4, notes: [{ s: 0, f: 0 }] }, { d: 4, notes: [{ s: 0, f: 0 }] }]]; return s; };
  const expr = (s: Song) => of(run(s).tracks[0], "cc").filter(e => e.cc === 11);
  it("a crescendo ramps expression up over the beats it covers", () => {
    const e = expr(swell("cresc"));
    expect(e[0]).toMatchObject({ at: 0, value: 90 });
    expect(e.at(-1)).toMatchObject({ at: 2 * PPQ, value: 127 });
    expect(e.map(x => x.value)).toEqual([...e.map(x => x.value)].sort((a, b) => a - b));
    expect(e.length).toBeGreaterThan(4);
  });
  it("a diminuendo ramps down and then returns to full", () => {
    const e = expr(swell("dim"));
    expect(e[0]).toMatchObject({ at: 0, value: 127 });
    expect(e.at(-2)).toMatchObject({ at: 2 * PPQ, value: 90 });
    expect(e.at(-1)).toMatchObject({ at: 2 * PPQ, value: 127 });
  });
  it("a crescendo ends once at full, with no extra reset", () => {
    expect(expr(swell("cresc")).filter(e => e.at === 2 * PPQ)).toHaveLength(1);
  });
  it("a crescendo followed by a diminuendo is two hairpins", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [], hairpin: "cresc" }, { d: 4, notes: [], hairpin: "dim" }, { d: 4, notes: [] }, { d: 4, notes: [] }]];
    const e = expr(s);
    expect(e[0]).toMatchObject({ at: 0, value: 90 });
    expect(e.find(x => x.at === PPQ && x.value === 127)).toBeDefined();
    expect(e.filter(x => x.at > PPQ).map(x => x.value).slice(0, 2)).toEqual([e.filter(x => x.at > PPQ)[0].value, e.filter(x => x.at > PPQ)[1].value]);
    expect(Math.max(...e.filter(x => x.at > 0 && x.at < PPQ).map(x => x.value))).toBeLessThan(127);
    expect(e.filter(x => x.at > PPQ && x.at < 2 * PPQ).every(x => x.value < 127)).toBe(true);
    expect(e.at(-2)).toMatchObject({ at: 2 * PPQ, value: 90 });
  });
  it("a hairpin wholly before the range leaves nothing", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [], hairpin: "cresc" }, { d: 4, notes: [], hairpin: "cresc" }, { d: 4, notes: [] }, { d: 4, notes: [] }]];
    const alloc = allocate(s.tracks, { maxPorts: 1 });
    expect(of(renderTracks(boundPlan(compilePlay(s), 2 * Q, 4 * Q), s, alloc).tracks[0], "cc").filter(x => x.cc === 11)).toEqual([]);
  });
  it("a borrowed note after the hairpin starts at full expression", () => {
    const s = swell("dim"); s.tracks[0].bars[0][0][3].notes = [{ s: 0, f: 0, bend: 2 }, { s: 1, f: 0 }];
    const { tracks, alloc } = run(s), bent = of(tracks[0], "on").find(e => e.ch !== alloc.primary[0].ch)!;
    expect(of(tracks[0], "cc").filter(e => e.cc === 11 && e.ch === bent.ch).map(e => e.value)).toEqual([127]);
  });
  it("a bar without a hairpin has no expression events", () => expect(expr(one([{ s: 0, f: 0 }]))).toEqual([]));
  it("a hairpin cut by the start of a range starts part way", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [], hairpin: "cresc" }, { d: 4, notes: [], hairpin: "cresc" }, { d: 4, notes: [], hairpin: "cresc" }, { d: 4, notes: [], hairpin: "cresc" }]];
    const alloc = allocate(s.tracks, { maxPorts: 1 }), t = renderTracks(boundPlan(compilePlay(s), Q, 4 * Q), s, alloc).tracks[0];
    const e = of(t, "cc").filter(x => x.cc === 11);
    expect(e[0]).toMatchObject({ at: 0, value: 99 });
    expect(e.at(-1)).toMatchObject({ at: 3 * PPQ, value: 127 });
  });
  it("a borrowed note inside a hairpin starts from the current expression", () => {
    const s = swell("cresc"); s.tracks[0].bars[0][0][1].notes = [{ s: 0, f: 0, bend: 2 }, { s: 1, f: 0 }];
    const { tracks, alloc } = run(s), bent = of(tracks[0], "on").find(e => e.ch !== alloc.primary[0].ch && e.at === PPQ)!;
    const v = of(tracks[0], "cc").filter(e => e.cc === 11 && e.ch === bent.ch && e.at === PPQ)[0].value;
    expect(v).toBeGreaterThan(90);
    expect(v).toBeLessThan(127);
  });
});

describe("techniques that sound the same", () => {
  it("tremolo, grace notes, hand techniques and tapped harmonics are reported once per track and technique", () => {
    const s = emptySong();
    s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0 }], tremolo: 2 }, { d: 4, notes: [{ s: 0, f: 0 }], tremolo: 2 }, { d: 4, notes: [{ s: 0, f: 0 }], hand: "slap" }, { d: 4, notes: [{ s: 0, f: 0, harmonic: "tap" }] }]];
    const d = run(s).diagnostics.filter(x => x.code === "technique.approximated");
    expect(d.map(x => x.scope)).toEqual(["track 1", "track 1", "track 1"]);
    expect(d.map(x => ["tremolo", "slap", "tapped harmonic"].some(w => x.text.includes(w)))).toEqual([true, true, true]);
    expect(d.every(x => x.material)).toBe(true);
  });
  it("a grace note on fret zero is reported too, a slide in or out as well", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0 }], grace: 0 }, { d: 4, notes: [{ s: 0, f: 0, slide: "out" }] }, { d: 4, notes: [{ s: 0, f: 0, slide: "in" }] }]];
    const d = run(s).diagnostics;
    expect(d).toHaveLength(2);
    expect(d[1].text).toContain("2 slide");
  });
  it("a harmonic that is an octave shift or a node sounds at its pitch and is not reported", () => {
    const key = (n: Beat["notes"][number]) => { const s = one([n]), r = run(s); expect(r.diagnostics).toEqual([]); return of(r.tracks[0], "on")[0].key - s.tracks[0].strings[0]; };
    expect(key({ s: 0, f: 12, harmonic: "natural" })).toBe(12);
    expect(key({ s: 0, f: 7, harmonic: "natural" })).toBe(19);
    expect(key({ s: 0, f: 5, harmonic: "artificial" })).toBe(17);
  });
  it("a technique on a note that is not in the plan is not reported", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0 }] }]]; s.tracks[0].bars[1] = [[{ d: 4, notes: [{ s: 0, f: 0, trill: true }] }]];
    const alloc = allocate(s.tracks, { maxPorts: 1 });
    expect(renderTracks(boundPlan(compilePlay(s), 0, 4 * Q), s, alloc).diagnostics).toEqual([]);
  });
});

describe("repeated notes", () => {
  const eighths = () => { const s = emptySong(); s.tracks[0].bars[0] = [Array.from({ length: 8 }, () => ({ d: 8 as const, notes: [{ s: 0, f: 5 }] }))]; return s; };
  const render = (s: Song, pct: number) => { const alloc = allocate(s.tracks, { maxPorts: 1 }); return renderTracks(humanize(compilePlay(s), pct), s, alloc).tracks[0].filter(e => e.type === "on" || e.type === "off"); };
  it("on and off alternate on every key, also when humanization moves an attack before the previous release", () => {
    for (const pct of [0, 50, 100]) {
      const open = new Map<string, number>();
      for (const e of render(eighths(), pct)) {
        const k = `${(e as { ch: number }).ch}.${(e as { key: number }).key}`, n = (open.get(k) ?? 0) + (e.type === "on" ? 1 : -1);
        expect(n, `${pct}% at ${e.at}`).toBeGreaterThanOrEqual(0);
        expect(n).toBeLessThanOrEqual(1);
        open.set(k, n);
      }
      expect([...open.values()].every(v => v === 0)).toBe(true);
    }
  });
  it("a note is cut at the next attack of the same pitch, never to nothing", () => {
    const ev = render(eighths(), 100), ons = ev.filter(e => e.type === "on"), offs = ev.filter(e => e.type === "off");
    ons.forEach((o, i) => { expect(offs[i].at).toBeGreaterThan(o.at); if (ons[i + 1]) expect(offs[i].at).toBeLessThanOrEqual(ons[i + 1].at); });
  });
  it("two strings sounding the same pitch together both keep their length", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 1, f: 5 }, { s: 0, f: 0 }] }]];
    const ev = render(s, 0);
    expect(ev.filter(e => e.type === "off").every(e => e.at > 0)).toBe(true);
  });
  it("without humanization nothing is cut", () => {
    const a = render(eighths(), 0);
    expect(a.filter(e => e.type === "off").map(e => e.at)).toEqual([480, 960, 1440, 1920, 2400, 2880, 3360, 3840].slice(0, 8).map(x => x));
  });
});
