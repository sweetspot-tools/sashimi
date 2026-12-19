import { describe, expect, it } from "vitest";
import { OutputState, outputLabel, statusKinds, statusParts, statusPass, statusVoice } from "./status";

const base = { track: "Chitarra", section: "", bar: 3, bars: 16, beat: 2, beats: 4, voice: 1, selection: 0 };
const out = (o: Partial<OutputState> = {}): OutputState => ({ audio: "ready", midi: "none", external: "off", ...o });

describe("statusParts", () => {
  it("reports beat after measure and drops empty parts", () => {
    expect(statusParts(base)).toEqual(["Chitarra", "Bar 3 of 16", "Beat 2 of 4", "Voice 1"]);
  });
  it("keeps the order track, section, measure, beat, voice, string, note, selection", () => {
    expect(statusParts({ ...base, section: "Intro", string: 6, stringName: "Mi", fret: 0, noteName: "Mi2", selection: 3 }))
      .toEqual(["Chitarra", "Intro", "Bar 3 of 16", "Beat 2 of 4", "Voice 1", "String 6 (Mi)", "Fret 0, Mi2", "3 beats selected"]);
  });
  it("a note without a fret shows only its name", () => {
    expect(statusParts({ ...base, noteName: "Do3" })).toContain("Do3");
  });
  it("an empty bar has no beat part", () => {
    expect(statusParts({ ...base, beat: 1, beats: 0 })).toEqual(["Chitarra", "Bar 3 of 16", "Voice 1"]);
  });
  it("a cursor before the first beat has no beat part", () => {
    expect(statusParts({ ...base, beat: 0, beats: 4 })).not.toContain("Beat 0 of 4");
    expect(statusParts({ ...base, beat: 0, beats: 4 }).some(p => p.startsWith("Beat"))).toBe(false);
  });
  it("a cursor past the last beat still reads as a beat of the bar", () => {
    expect(statusParts({ ...base, beat: 5, beats: 4 })).toContain("Beat 5 of 5");
  });
  it("statusPass names the pass and the count", () => expect(statusPass(2, 3)).toBe("Pass 2 of 3"));
  it("statusVoice names the voice part", () => {
    expect(statusParts(base)).toContain(statusVoice(1));
  });
  it("kinds say which part is the voice, even when a track is named like it", () => {
    const k = statusKinds({ ...base, track: statusVoice(1) });
    expect(k.map(p => p.kind)).toEqual(["track", "bar", "beat", "voice"]);
    expect(k[0].text).toBe(k[3].text);
  });
});

describe("outputLabel", () => {
  it("names the failing path first", () => {
    expect(outputLabel(out({ audio: "error", midi: "ready" }))).toMatch(/^Audio/);
    expect(outputLabel(out({ midi: "error" }))).toMatch(/^MIDI error/);
    expect(outputLabel(out({ midi: "error", external: "lost" }))).toBe("MIDI error · External timeline lost · Audio ready");
  });
  it("lists a working output plainly", () => {
    expect(outputLabel(out())).toBe("Audio ready");
    expect(outputLabel(out({ audio: "starting" }))).toBe("Audio starting");
  });
  it("hides MIDI when there is none and the external timeline while it is off", () => {
    expect(outputLabel(out())).not.toMatch(/MIDI|External/);
    expect(outputLabel(out({ midi: "ready", external: "connected" }))).toBe("Audio ready · MIDI ready · External timeline connected");
  });
});
