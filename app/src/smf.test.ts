import { describe, expect, it } from "vitest";
import { type MidiEvent, encodeSmf, maxTimingError, parseSmf, sampleRamp, tempoMapEvents } from "./smf";
import { PPQ, compilePlay, secondsAt } from "./perfplan";
import { Q, emptySong, setRepeat } from "./model";

const tempoEvent = (bpm: number) => ({ at: 0, type: "tempo" as const, usPerQuarter: Math.round(60e6 / bpm) });
const round = (events: MidiEvent[]) => parseSmf(encodeSmf([events])).tracks[0];
const end = (at: number): MidiEvent => ({ at, type: "end" });

describe("encodeSmf", () => {
  it("writes MThd format 1 with 960 ppq", () => {
    const b = encodeSmf([[{ at: 0, type: "end" }]]);
    expect(Array.from(b.slice(0, 14))).toEqual([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 1, 0x03, 0xc0]);
  });
  it("counts the tracks in the header and writes each chunk with its exact length", () => {
    const b = encodeSmf([[tempoEvent(120), end(0)], [{ at: 0, type: "on", ch: 0, key: 60, vel: 90 }, end(10)]]);
    expect(b[11]).toBe(2);
    let pos = 14, chunks = 0;
    while (pos < b.length) {
      expect(String.fromCharCode(...b.slice(pos, pos + 4))).toBe("MTrk");
      pos += 8 + new DataView(b.buffer, b.byteOffset + pos + 4, 4).getUint32(0);
      chunks++;
    }
    expect([pos, chunks]).toEqual([b.length, 2]);
  });
  it("takes another resolution", () => expect(parseSmf(encodeSmf([[end(0)]], 480)).ppq).toBe(480));
  it("encodes variable-length delta times", () => {
    const p = parseSmf(encodeSmf([[{ at: 0, type: "on", ch: 0, key: 60, vel: 90 }, { at: 200, type: "off", ch: 0, key: 60 }, { at: 200, type: "end" }]]));
    expect(p.tracks[0].map(e => e.at)).toEqual([0, 200, 200]);
  });
  it("round-trips deltas at every length boundary", () => {
    for (const at of [0, 1, 127, 128, 16383, 16384, 2097151, 2097152, 0x0fffffff]) expect(round([{ at, type: "marker", text: "x" }, end(at)]).map(e => e.at)).toEqual([at, at]);
  });
  it("a tempo of 120 bpm is 500000 us per quarter", () => expect(tempoEvent(120).usPerQuarter).toBe(500000));
  it("round-trips every event kind", () => {
    const events: MidiEvent[] = [
      { at: 0, type: "trackName", text: "Chitarra" }, { at: 0, type: "tempo", usPerQuarter: 555556 }, { at: 0, type: "meter", num: 7, den: 8 },
      { at: 0, type: "key", sf: -3 }, { at: 0, type: "key", sf: 5 }, { at: 0, type: "program", ch: 3, value: 29 }, { at: 0, type: "cc", ch: 3, cc: 7, value: 100 },
      { at: 0, type: "port", value: 2 }, { at: 5, type: "bend", ch: 3, value: 12345 }, { at: 10, type: "on", ch: 15, key: 127, vel: 1 }, { at: 20, type: "off", ch: 15, key: 127 }, { at: 30, type: "marker", text: "Strofa" }, end(30),
    ];
    expect(round(events)).toEqual(events);
  });
  it("marker text is preserved byte for byte", () => expect(parseSmf(encodeSmf([[{ at: 0, type: "marker", text: "Ritornello" }, { at: 0, type: "end" }]])).tracks[0][0]).toMatchObject({ text: "Ritornello" }));
  it("marker text keeps accents and symbols as UTF-8", () => {
    expect(round([{ at: 0, type: "marker", text: "Città ♯ 日本" }, end(0)])[0]).toMatchObject({ text: "Città ♯ 日本" });
  });
  it("a long marker uses a multi-byte length", () => {
    const text = "x".repeat(300);
    expect(round([{ at: 0, type: "marker", text }, end(0)])[0]).toMatchObject({ text });
  });
  it("events are sorted by time and stay in order within a tick", () => {
    const e = round([{ at: 20, type: "marker", text: "b" }, { at: 10, type: "marker", text: "a1" }, { at: 10, type: "marker", text: "a2" }, end(20)]);
    expect(e.map(x => (x as { text?: string }).text ?? "end")).toEqual(["a1", "a2", "b", "end"]);
  });
  it("end comes last, even when written first or before later events", () => {
    const e = round([end(5), { at: 9, type: "marker", text: "late" }]);
    expect(e.map(x => x.type)).toEqual(["marker", "end"]);
    expect(e.at(-1)!.at).toBe(9);
  });
  it("a track without an end gets one at its last event", () => {
    const e = round([{ at: 3, type: "marker", text: "m" }]);
    expect(e.at(-1)).toEqual({ at: 3, type: "end" });
  });
  it("an empty track is just an end at zero", () => expect(round([])).toEqual([end(0)]));
  it("keeps only one end", () => expect(round([end(1), end(4), end(2)]).filter(e => e.type === "end")).toEqual([end(4)]));
  it("a note off at a tick comes before a note on of the same key at that tick", () => {
    const e = round([{ at: 10, type: "on", ch: 0, key: 60, vel: 90 }, { at: 10, type: "off", ch: 0, key: 60 }, end(10)]);
    expect(e.map(x => x.type)).toEqual(["off", "on", "end"]);
  });
  it("program and controller changes come before a note at the same tick", () => {
    const e = round([{ at: 0, type: "on", ch: 0, key: 60, vel: 90 }, { at: 0, type: "program", ch: 0, value: 5 }, { at: 0, type: "bend", ch: 0, value: 8192 }, end(0)]);
    expect(e.map(x => x.type)).toEqual(["program", "bend", "on", "end"]);
  });
  it("refuses values a file cannot hold", () => {
    expect(() => encodeSmf([[{ at: 0, type: "tempo", usPerQuarter: 0 }]])).toThrow(RangeError);
    expect(() => encodeSmf([[{ at: 0, type: "tempo", usPerQuarter: 0x1000000 }]])).toThrow(RangeError);
    expect(() => encodeSmf([[{ at: 0, type: "on", ch: 16, key: 60, vel: 1 }]])).toThrow(RangeError);
    expect(() => encodeSmf([[{ at: 0, type: "on", ch: 0, key: 128, vel: 1 }]])).toThrow(RangeError);
    expect(() => encodeSmf([[{ at: 0, type: "on", ch: 0, key: 60, vel: 128 }]])).toThrow(RangeError);
    expect(() => encodeSmf([[{ at: 0, type: "bend", ch: 0, value: 16384 }]])).toThrow(RangeError);
    expect(() => encodeSmf([[{ at: -1, type: "end" }]])).toThrow(RangeError);
    expect(() => encodeSmf([[{ at: 0, type: "meter", num: 4, den: 3 }]])).toThrow(RangeError);
    expect(() => encodeSmf([[{ at: 0, type: "key", sf: 8 }]])).toThrow(RangeError);
  });
  it("holds the extremes of the allowed ranges", () => {
    for (const den of [1, 2, 4, 128]) expect(round([{ at: 0, type: "meter", num: 3, den }, end(0)])[0]).toMatchObject({ den });
    expect(round([{ at: 0, type: "on", ch: 0, key: 0, vel: 1 }, end(0)])[0]).toMatchObject({ key: 0, vel: 1 });
    expect(round([{ at: 0, type: "bend", ch: 0, value: 16383 }, end(0)])[0]).toMatchObject({ value: 16383 });
    expect(round([{ at: 0, type: "key", sf: -7 }, { at: 0, type: "key", sf: 7 }, end(0)]).map(e => (e as { sf: number }).sf).slice(0, 2)).toEqual([-7, 7]);
    expect(round([{ at: 0, type: "tempo", usPerQuarter: 0xffffff }, end(0)])[0]).toMatchObject({ usPerQuarter: 0xffffff });
  });
  it("a note on with velocity zero is refused, it would read as a note off", () => {
    expect(() => encodeSmf([[{ at: 0, type: "on", ch: 0, key: 60, vel: 0 }]])).toThrow(RangeError);
  });
  it("refuses a time or resolution a file cannot hold", () => {
    expect(() => encodeSmf([[{ at: 0x10000000, type: "end" }]])).toThrow(RangeError);
    expect(() => encodeSmf([[end(0)]], 0x8000)).toThrow(RangeError);
    expect(() => encodeSmf([[end(0)]], 0)).toThrow(RangeError);
    expect(() => encodeSmf([[{ at: 0, type: "meter", num: 0, den: 4 }]])).toThrow(RangeError);
  });
  it("a port number outside 0..127 is refused", () => {
    expect(() => encodeSmf([[{ at: 0, type: "port", value: 128 }]])).toThrow(RangeError);
    expect(() => encodeSmf([[{ at: 0, type: "port", value: -1 }]])).toThrow(RangeError);
    expect(round([{ at: 0, type: "port", value: 127 }, end(0)])[0]).toMatchObject({ value: 127 });
  });
  it("a port event stays ahead of the notes of its tick", () => {
    expect(round([{ at: 0, type: "on", ch: 0, key: 60, vel: 90 }, { at: 0, type: "port", value: 1 }, end(0)]).map(e => e.type)).toEqual(["port", "on", "end"]);
  });
  it("is deterministic", () => {
    const e: MidiEvent[] = [{ at: 0, type: "program", ch: 0, value: 1 }, { at: 0, type: "on", ch: 0, key: 60, vel: 90 }, end(100)];
    expect(encodeSmf([e])).toEqual(encodeSmf([e]));
  });
});

describe("parseSmf", () => {
  it("refuses a file that is not a standard midi file", () => {
    expect(() => parseSmf(new Uint8Array([1, 2, 3]))).toThrow();
    expect(() => parseSmf(new Uint8Array(20))).toThrow();
  });
  it("reads running status and note on with velocity zero", () => {
    const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x03, 0xc0];
    const body = [0, 0x90, 60, 90, 10, 62, 80, 10, 60, 0, 0, 0xff, 0x2f, 0];
    const p = parseSmf(new Uint8Array([...head, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, body.length, ...body]));
    expect(p.format).toBe(0);
    expect(p.tracks[0]).toEqual([
      { at: 0, type: "on", ch: 0, key: 60, vel: 90 }, { at: 10, type: "on", ch: 0, key: 62, vel: 80 }, { at: 20, type: "off", ch: 0, key: 60 }, { at: 20, type: "end" },
    ]);
  });
  it("skips events it does not model", () => {
    const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 1, 0x01, 0xe0];
    const body = [0, 0xff, 0x01, 2, 0x68, 0x69, 0, 0xa0, 60, 40, 0, 0xd0, 7, 0, 0xf0, 2, 1, 0xf7, 0, 0xff, 0x2f, 0];
    expect(parseSmf(new Uint8Array([...head, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, body.length, ...body]))).toEqual({ format: 1, ppq: 480, tracks: [[{ at: 0, type: "end" }]] });
  });
});

describe("sampleRamp", () => {
  const ramp = (bpm: number, rampTo: number, len = 4 * Q, at = 0) => ({ at, len, bpm, rampTo, unit: { d: 4 } });
  it("keeps exact endpoints", () => {
    const pts = sampleRamp(ramp(100, 140), 0.002);
    expect(pts[0]).toEqual({ at: 0, usPerQuarter: 600000 });
    expect(pts.at(-1)!.usPerQuarter).toBe(Math.round(60e6 / 140));
    expect(pts.at(-1)!.at).toBe(4 * PPQ);
  });
  it("stays within the stated timing error against the continuous ramp", () => {
    const seg = ramp(60, 180, 8 * Q);
    expect(maxTimingError(seg, sampleRamp(seg, 0.002))).toBeLessThanOrEqual(0.002);
  });
  it("a tighter bound gives more events and a smaller error", () => {
    const seg = ramp(60, 180, 8 * Q), loose = sampleRamp(seg, 0.01), tight = sampleRamp(seg, 0.0005);
    expect(tight.length).toBeGreaterThan(loose.length);
    expect(maxTimingError(seg, tight)).toBeLessThanOrEqual(0.0005);
    expect(maxTimingError(seg, loose)).toBeLessThanOrEqual(0.01);
  });
  it("handles a slowing ramp, a long ramp and a ramp that starts late", () => {
    for (const seg of [ramp(180, 60, 8 * Q), ramp(40, 240, 32 * Q), ramp(90, 100, 2 * Q, 7 * Q)]) {
      const pts = sampleRamp(seg, 0.002);
      expect(maxTimingError(seg, pts)).toBeLessThanOrEqual(0.002);
      expect(pts[0].at).toBe(Math.round((seg.at * PPQ) / Q));
      expect(pts.at(-1)!.at).toBe(Math.round(((seg.at + seg.len) * PPQ) / Q));
    }
  });
  it("positions are whole ticks, strictly increasing", () => {
    const pts = sampleRamp(ramp(60, 200, 3 * Q), 0.0005);
    for (const p of pts) expect(Number.isInteger(p.at)).toBe(true);
    for (let i = 1; i < pts.length; i++) expect(pts[i].at).toBeGreaterThan(pts[i - 1].at);
  });
  it("a very short ramp cannot have more events than ticks", () => {
    const pts = sampleRamp(ramp(60, 240, Q / 8), 0.000001);
    expect(pts.length).toBeLessThanOrEqual(PPQ / 8 + 1);
    expect(pts[0].usPerQuarter).toBe(1000000);
    expect(pts.at(-1)!.usPerQuarter).toBe(250000);
  });
  it("uses the tempo that keeps the time of each step, so a loose bound needs few events", () => {
    expect(sampleRamp(ramp(60, 180, 8 * Q), 0.002).length).toBeLessThan(100);
  });
  it("a ramp to the same tempo is one event", () => {
    expect(sampleRamp(ramp(120, 120), 0.002)).toEqual([{ at: 0, usPerQuarter: 500000 }]);
  });
  it("a ramp shorter than two ticks is one event", () => {
    expect(sampleRamp(ramp(60, 240, Q / 960), 0.002)).toEqual([{ at: 0, usPerQuarter: 1000000 }]);
  });
  it("a constant tempo is one event", () => {
    expect(sampleRamp({ at: Q, len: Q, bpm: 90, unit: { d: 4 } }, 0.002)).toEqual([{ at: PPQ, usPerQuarter: 666667 }]);
  });
  it("the error measure sees an approximation that runs too fast as well", () => {
    const seg = ramp(60, 180, 8 * Q);
    expect(maxTimingError(seg, [{ at: 0, usPerQuarter: 333333 }, { at: 8 * PPQ, usPerQuarter: 333333 }])).toBeGreaterThan(0.5);
  });
  it("the error measure sees an approximation that is wrong only between two points", () => {
    const seg = ramp(60, 180, 8 * Q);
    const good = sampleRamp(seg, 0.002);
    expect(maxTimingError(seg, good)).toBeGreaterThan(0);
    expect(maxTimingError(seg, [good[0], { at: 4 * PPQ, usPerQuarter: 900000 }, good.at(-1)!])).toBeGreaterThan(0.01);
  });
  it("the error measure sees a coarse approximation", () => {
    const seg = ramp(60, 180, 8 * Q);
    expect(maxTimingError(seg, [{ at: 0, usPerQuarter: 1000000 }, { at: 8 * PPQ, usPerQuarter: 333333 }])).toBeGreaterThan(0.5);
  });
});

describe("tempoMapEvents", () => {
  it("ramp inside a repeated bar is sampled on both passes", () => {
    const s = emptySong(); s.bars[0].tempo = 100; s.bars[0].tempoRamp = 140; setRepeat(s.bars, 0, 0, 2);
    const ev = tempoMapEvents(compilePlay(s));
    expect(ev.filter(e => e.at === 0 || e.at === PPQ * 4).map(e => e.usPerQuarter)).toEqual([600000, 600000]);
    const first = ev.filter(e => e.at < PPQ * 4), second = ev.filter(e => e.at > PPQ * 4);
    expect(first.length).toBeGreaterThan(2);
    expect(second.at(-1)).toEqual({ at: 8 * PPQ, type: "tempo", usPerQuarter: 428571 });
    expect(second.slice(0, -1).map(e => e.usPerQuarter)).toEqual(first.slice(1).map(e => e.usPerQuarter));
    expect(second.slice(0, -1).map(e => e.at - 4 * PPQ)).toEqual(first.slice(1).map(e => e.at));
  });
  it("the arrival tempo of the last ramp is kept at the end of the file", () => {
    const s = emptySong(); s.bars[0].tempo = 100; s.bars[0].tempoRamp = 140;
    const ev = tempoMapEvents(compilePlay(s));
    expect(ev.at(-1)).toEqual({ at: 4 * PPQ, type: "tempo", usPerQuarter: Math.round(60e6 / 140) });
  });
  it("each pass of the bar stays within the timing bound of the closed form", () => {
    const s = emptySong(); s.bars[0].tempo = 60; s.bars[0].tempoRamp = 180; setRepeat(s.bars, 0, 0, 2);
    const plan = compilePlay(s), ev = tempoMapEvents(plan);
    let sec = 0, err = 0;
    for (let tick = 0; tick <= 8 * PPQ; tick += 7) {
      let t = 0, prev = { at: 0, us: ev[0].usPerQuarter };
      for (const e of ev) { if (e.at > tick) break; t += ((e.at - prev.at) / PPQ) * (prev.us / 1e6); prev = { at: e.at, us: e.usPerQuarter }; }
      sec = t + ((tick - prev.at) / PPQ) * (prev.us / 1e6);
      err = Math.max(err, Math.abs(sec - secondsAt(plan, Math.round((tick * Q) / PPQ))));
    }
    expect(err).toBeLessThanOrEqual(0.004);
  });
  it("a plain song has one event per change, without repeats of the same value", () => {
    const s = emptySong(); s.bars[0].tempo = 90; s.bars[2].tempo = 90; s.bars[3].tempo = 150;
    const ev = tempoMapEvents(compilePlay(s));
    expect(ev.map(e => [e.at, e.usPerQuarter])).toEqual([[0, 666667], [12 * PPQ, 400000]]);
  });
  it("a pickup moves the tempo changes by the missing silence, but the first tempo starts at zero", () => {
    const s = emptySong(); s.bars[0].pickup = true; s.bars[0].tempo = 90; s.bars[1].tempo = 150;
    s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0 }] }]];
    const ev = tempoMapEvents(compilePlay(s));
    expect(ev.map(e => [e.at, e.usPerQuarter])).toEqual([[0, 666667], [4 * PPQ, 400000]]);
  });
  it("a ramp in a pickup bar starts after the silence", () => {
    const s = emptySong(); s.bars[0].pickup = true; s.bars[0].tempo = 100; s.bars[0].tempoRamp = 140;
    s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0 }] }, { d: 4, notes: [{ s: 0, f: 0 }] }]];
    const ev = tempoMapEvents(compilePlay(s));
    expect(ev[0]).toEqual({ at: 0, type: "tempo", usPerQuarter: 600000 });
    expect(ev[1].at).toBeGreaterThan(2 * PPQ);
    expect(ev[1].usPerQuarter).toBeLessThan(600000);
    expect(ev.at(-1)).toMatchObject({ at: 4 * PPQ, usPerQuarter: Math.round(60e6 / 140) });
  });
});
