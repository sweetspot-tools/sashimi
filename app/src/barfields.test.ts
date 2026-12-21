import { describe, expect, it } from "vitest";
import { MAX_BPM, MIN_BPM } from "./automation";
import { UNITS, setMarker, setPickup, setTempoRamp, setTempoUnit, unitFromId, unitGlyph, unitId } from "./barfields";
import { bt, songOf } from "./fixtures";
import type { Song } from "./model";
import { timeline } from "./perfplan";

const song = (n = 8): Song => songOf([Array.from({ length: n }, () => [[bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0"), bt(4, "1/0")]])]);
const bpms = (s: Song) => timeline(s).occurrences.map(o => [o.bpm, o.rampTo]);

describe("setTempoRamp", () => {
  it("writes the target on one bar and the player samples it", () => {
    const s = song(); s.bars[0].tempo = 100;
    expect(setTempoRamp(s, 1, 1, 140)).toBeNull();
    expect(s.bars[1].tempoRamp).toBe(140);
    expect(bpms(s)[1]).toEqual([100, 140]);
    expect(bpms(s)[2]).toEqual([140, undefined]);
  });
  it("a ramp over several bars is split in even steps that end exactly on the target", () => {
    const s = song(); s.bars[0].tempo = 100;
    expect(setTempoRamp(s, 1, 4, 140)).toBeNull();
    expect(s.bars.slice(1, 5).map(b => b.tempoRamp)).toEqual([110, 120, 130, 140]);
    expect(bpms(s).slice(1, 5)).toEqual([[100, 110], [110, 120], [120, 130], [130, 140]]);
  });
  it("a slowing ramp goes down", () => {
    const s = song(); s.bars[0].tempo = 120;
    setTempoRamp(s, 1, 2, 80);
    expect(s.bars.slice(1, 3).map(b => b.tempoRamp)).toEqual([100, 80]);
  });
  it("steps that are not whole are rounded, the last one is never off", () => {
    const s = song(); s.bars[0].tempo = 100;
    setTempoRamp(s, 1, 3, 111);
    expect(s.bars.slice(1, 4).map(b => b.tempoRamp)).toEqual([104, 107, 111]);
  });
  it("the start is the tempo in force, even when it was written bars before", () => {
    const s = song(); s.bars[0].tempo = 90;
    setTempoRamp(s, 3, 3, 120);
    expect(bpms(s)[3]).toEqual([90, 120]);
  });
  it("the first bar can carry its own tempo", () => {
    const s = song(); s.bars[2].tempo = 80;
    setTempoRamp(s, 2, 3, 100);
    expect(bpms(s).slice(2, 4)).toEqual([[80, 90], [90, 100]]);
  });
  it("the target outside the limits is refused and nothing is written", () => {
    const s = song();
    for (const bad of [MIN_BPM - 1, MAX_BPM + 1, NaN, Infinity]) expect(setTempoRamp(s, 1, 1, bad)).toBe("barfield.bpmRange");
    expect(s.bars.some(b => b.tempoRamp !== undefined)).toBe(false);
  });
  it("the limits themselves are fine", () => {
    const s = song();
    expect(setTempoRamp(s, 1, 1, MIN_BPM)).toBeNull();
    expect(setTempoRamp(s, 2, 2, MAX_BPM)).toBeNull();
  });
  it("bars out of range or in the wrong order are refused", () => {
    const s = song(4);
    expect(setTempoRamp(s, -1, 1, 100)).toBe("barfield.bars");
    expect(setTempoRamp(s, 1, 4, 100)).toBe("barfield.bars");
    expect(setTempoRamp(s, 2, 1, 100)).toBe("barfield.bars");
    expect(setTempoRamp(s, 0.5, 1, 100)).toBe("barfield.bars");
    expect(s.bars.some(b => b.tempoRamp !== undefined)).toBe(false);
  });
  it("a bar inside the ramp with a tempo of its own would break it: refused, nothing written", () => {
    const s = song(); s.bars[3].tempo = 90;
    expect(setTempoRamp(s, 1, 4, 140)).toBe("barfield.rampTempo");
    expect(s.bars.some(b => b.tempoRamp !== undefined)).toBe(false);
  });
  it("the last bar of the ramp with a tempo of its own would break it too", () => {
    const s = song(); s.bars[2].tempo = 90;
    expect(setTempoRamp(s, 1, 2, 140)).toBe("barfield.rampTempo");
  });
  it("a ramp to the tempo already in force removes the ramps of those bars", () => {
    const s = song(); s.bars[0].tempo = 100;
    setTempoRamp(s, 1, 2, 140);
    expect(setTempoRamp(s, 1, 2, 100)).toBeNull();
    expect(s.bars.some(b => b.tempoRamp !== undefined)).toBe(false);
  });
  it("a shorter ramp replaces the older one: its leftover bars lose their ramps", () => {
    const s = song(); s.bars[0].tempo = 100;
    setTempoRamp(s, 1, 4, 140);
    setTempoRamp(s, 1, 2, 120);
    expect(s.bars.slice(1, 5).map(b => b.tempoRamp)).toEqual([110, 120, undefined, undefined]);
    expect(bpms(s)[3]).toEqual([120, undefined]);
  });
  it("only the run of ramps that begins on the same bar is replaced, not a later separate ramp", () => {
    const s = song(); s.bars[0].tempo = 100; s.bars[6].tempoRamp = 130;
    setTempoRamp(s, 1, 2, 120);
    expect(s.bars[6].tempoRamp).toBe(130);
    const t = song(); t.bars[0].tempo = 100;
    setTempoRamp(t, 1, 1, 120); setTempoRamp(t, 3, 3, 150);
    setTempoRamp(t, 1, 1, 110);
    expect(t.bars[3].tempoRamp).toBe(150);
  });
  it("a new ramp right before an older one leaves the older one alone", () => {
    const s = song(); s.bars[0].tempo = 100; s.bars[2].tempoRamp = 120; s.bars[3].tempoRamp = 140;
    setTempoRamp(s, 1, 1, 110);
    expect([s.bars[2].tempoRamp, s.bars[3].tempoRamp]).toEqual([120, 140]);
  });
  it("a bar with its own tempo ends the old run", () => {
    const s = song(); s.bars[0].tempo = 100; s.bars[1].tempoRamp = 110; s.bars[2].tempoRamp = 120; s.bars[3].tempo = 90; s.bars[3].tempoRamp = 95;
    setTempoRamp(s, 1, 1, 105);
    expect(s.bars[2].tempoRamp).toBeUndefined();
    expect(s.bars[3]).toMatchObject({ tempo: 90, tempoRamp: 95 });
  });
  it("the leftover bars lose a stale unit with their ramp", () => {
    const s = song(); s.bars[0].tempo = 60; s.bars[0].tempoUnit = { d: 8 };
    setTempoRamp(s, 1, 3, 90); setTempoRamp(s, 1, 1, 70);
    expect(s.bars[3]).not.toHaveProperty("tempoUnit");
    expect(s.bars[3]).not.toHaveProperty("tempoRamp");
  });
  it("the unit in force is carried on every bar of the ramp, or the player would read quarters", () => {
    const s = song(); s.bars[0].tempo = 60; s.bars[0].tempoUnit = { d: 8 };
    setTempoRamp(s, 1, 2, 90);
    expect(s.bars.slice(1, 3).map(b => b.tempoUnit)).toEqual([{ d: 8 }, { d: 8 }]);
    expect(bpms(s)[1]).toEqual([30, 37.5]); // 60, 75, 90 croma al minuto sono 30, 37,5, 45 semiminime
    expect(bpms(s)[2]).toEqual([37.5, 45]);
  });
  it("a quarter ramp leaves no unit behind", () => {
    const s = song(); s.bars[1].tempoUnit = { d: 4, dots: 1 };
    s.bars[0].tempo = 100;
    setTempoRamp(s, 1, 1, 120);
    expect(s.bars[1]).not.toHaveProperty("tempoUnit");
  });
  it("does not touch the bars outside the range or their other fields", () => {
    const s = song(); s.bars[0].tempo = 100; s.bars[2].section = "A"; s.bars[2].repeatStart = true;
    setTempoRamp(s, 1, 2, 120);
    expect(s.bars[0]).toEqual({ ts: [4, 4], key: 0, tempo: 100 });
    expect(s.bars[2].section).toBe("A");
    expect(s.bars[2].repeatStart).toBe(true);
    expect(s.bars[3].tempoRamp).toBeUndefined();
  });
});

describe("setTempoUnit", () => {
  it("writes the unit on a bar that has a tempo", () => {
    const s = song(); s.bars[0].tempo = 90;
    expect(setTempoUnit(s, 0, { d: 8 })).toBeNull();
    expect(s.bars[0].tempoUnit).toEqual({ d: 8 });
  });
  it("a bar with a ramp can carry it too", () => {
    const s = song(); s.bars[1].tempoRamp = 120;
    expect(setTempoUnit(s, 1, { d: 4, dots: 1 })).toBeNull();
    expect(s.bars[1].tempoUnit).toEqual({ d: 4, dots: 1 });
  });
  it("a bar that neither has a tempo nor a ramp would carry dead data: refused", () => {
    const s = song();
    expect(setTempoUnit(s, 2, { d: 8 })).toBe("barfield.unitNeedsTempo");
    expect(s.bars[2]).not.toHaveProperty("tempoUnit");
  });
  it("the quarter is no unit at all", () => {
    const s = song(); s.bars[0].tempo = 90; s.bars[0].tempoUnit = { d: 8 };
    expect(setTempoUnit(s, 0, { d: 4 })).toBeNull();
    expect(s.bars[0]).not.toHaveProperty("tempoUnit");
    s.bars[0].tempoUnit = { d: 8 };
    expect(setTempoUnit(s, 0, undefined)).toBeNull();
    expect(s.bars[0]).not.toHaveProperty("tempoUnit");
  });
  it("a plain quarter with dots stays", () => {
    const s = song(); s.bars[0].tempo = 90;
    setTempoUnit(s, 0, { d: 4, dots: 1 });
    expect(s.bars[0].tempoUnit).toEqual({ d: 4, dots: 1 });
    setTempoUnit(s, 0, { d: 4, dots: 0 });
    expect(s.bars[0]).not.toHaveProperty("tempoUnit");
  });
  it("clearing works even on a bar without tempo, and says nothing", () => {
    const s = song(); s.bars[2].tempoUnit = { d: 8 };
    expect(setTempoUnit(s, 2, undefined)).toBeNull();
    expect(s.bars[2]).not.toHaveProperty("tempoUnit");
  });
  it("durations the player cannot read as a beat are refused", () => {
    const s = song(); s.bars[0].tempo = 90;
    for (const bad of [{ d: 3 }, { d: 128 }, { d: 0 }, { d: 8, dots: 2 }, { d: 8, dots: -1 }, { d: NaN }] as never[]) expect(setTempoUnit(s, 0, bad)).toBe("barfield.unitInvalid");
    expect(s.bars[0]).not.toHaveProperty("tempoUnit");
  });
  it("a bar that is not there is refused", () => {
    const s = song(2);
    expect(setTempoUnit(s, 5, { d: 8 })).toBe("barfield.bars");
    expect(setTempoUnit(s, -1, { d: 8 })).toBe("barfield.bars");
  });
  it("the player reads the unit: the same number is half as fast in eighths", () => {
    const s = song(); s.bars[0].tempo = 90; s.bars[1].tempo = 90;
    setTempoUnit(s, 1, { d: 8 });
    expect(bpms(s)[0][0]).toBe(90); expect(bpms(s)[1][0]).toBe(45);
  });
});

describe("units catalog", () => {
  it("every unit round trips through its id", () => {
    for (const u of UNITS) expect(unitFromId(unitId(u.unit))).toEqual(u.unit.d === 4 && !u.unit.dots ? undefined : u.unit);
  });
  it("the quarter is the default and has the first place", () => { expect(unitId(undefined)).toBe("4"); expect(UNITS[0].id).toBe("4"); });
  it("an id nobody knows reads as no unit", () => expect(unitFromId("zz")).toBeUndefined());
  it("glyphs", () => {
    expect([undefined, { d: 4 }, { d: 4, dots: 1 }, { d: 8 }, { d: 2 }, { d: 2, dots: 1 }, { d: 16 }, { d: 1 }].map(u => unitGlyph(u as never))).toEqual(["♩", "♩", "♩.", "♪", "𝅗𝅥", "𝅗𝅥.", "𝅘𝅥𝅯", "𝅝"]);
  });
});

describe("setPickup", () => {
  it("the first bar can be a pickup", () => {
    const s = song();
    expect(setPickup(s, 0, true)).toBeNull();
    expect(s.bars[0].pickup).toBe(true);
  });
  it("the first bar of a section can be a pickup", () => {
    const s = song(); s.bars[4].section = "B";
    expect(setPickup(s, 4, true)).toBeNull();
    expect(s.bars[4].pickup).toBe(true);
  });
  it("a bar in the middle of a section cannot", () => {
    const s = song();
    expect(setPickup(s, 3, true)).toBe("barfield.pickupPlace");
    expect(s.bars[3]).not.toHaveProperty("pickup");
  });
  it("a bar inside a repeat cannot, even when it starts a section", () => {
    const s = song(); s.bars[1].repeatStart = true; s.bars[4].repeatEnd = 2; s.bars[3].section = "B";
    expect(setPickup(s, 3, true)).toBe("barfield.pickupRepeat");
    expect(setPickup(s, 4, true)).toBe("barfield.pickupPlace");
  });
  it("the bar that closes a repeat is inside it", () => {
    const s = song(); s.bars[1].repeatStart = true; s.bars[4].repeatEnd = 2; s.bars[4].section = "B";
    expect(setPickup(s, 4, true)).toBe("barfield.pickupRepeat");
  });
  it("the bar that opens a repeat can, and so can the first bar of the song inside one", () => {
    const s = song(); s.bars[2].repeatStart = true; s.bars[2].section = "B"; s.bars[4].repeatEnd = 2;
    expect(setPickup(s, 2, true)).toBeNull();
    const t = song(); t.bars[2].repeatEnd = 2;
    expect(setPickup(t, 0, true)).toBeNull();
  });
  it("a bar after the repeat is outside it", () => {
    const s = song(); s.bars[1].repeatStart = true; s.bars[2].repeatEnd = 2; s.bars[3].section = "C";
    expect(setPickup(s, 3, true)).toBeNull();
  });
  it("a repeat that never closes does not forbid anything after it", () => {
    const s = song(); s.bars[1].repeatStart = true; s.bars[5].section = "C";
    expect(setPickup(s, 5, true)).toBeNull();
  });
  it("turning it off always works, wherever the bar is", () => {
    const s = song(); s.bars[3].pickup = true;
    expect(setPickup(s, 3, false)).toBeNull();
    expect(s.bars[3]).not.toHaveProperty("pickup");
  });
  it("a bar that is not there is refused", () => {
    const s = song(2);
    expect(setPickup(s, 2, true)).toBe("barfield.bars");
    expect(setPickup(s, -1, false)).toBe("barfield.bars");
  });
  it("the player counts the pickup once at the start", () => {
    const s = song(); setPickup(s, 0, true);
    s.tracks[0].bars[0] = [[bt(4, "1/0")]];
    expect(timeline(s).occurrences[0].len).toBe(timeline(song()).occurrences[0].len / 4);
  });
});

describe("setMarker", () => {
  it("names a bar", () => {
    const s = song();
    expect(setMarker(s, 2, "Chorus")).toBeNull();
    expect(s.bars[2].marker).toBe("Chorus");
    expect(s.bars[2]).not.toHaveProperty("markerEnd");
  });
  it("trims and squeezes the white space of a name", () => {
    const s = song(); setMarker(s, 0, "  big \n  solo ");
    expect(s.bars[0].marker).toBe("big solo");
  });
  it("an empty name clears the marker and its range", () => {
    const s = song(); s.bars[1].marker = "x"; s.bars[1].markerEnd = 3;
    expect(setMarker(s, 1, "   ")).toBeNull();
    expect(s.bars[1]).not.toHaveProperty("marker");
    expect(s.bars[1]).not.toHaveProperty("markerEnd");
  });
  it("a range ends at or after its start and inside the song", () => {
    const s = song(4);
    expect(setMarker(s, 1, "A", 3)).toBeNull();
    expect(s.bars[1].markerEnd).toBe(3);
    expect(setMarker(s, 1, "A", 0)).toBe("barfield.markerEnd");
    expect(setMarker(s, 1, "A", 4)).toBe("barfield.markerEnd");
    expect(setMarker(s, 1, "A", 1.5)).toBe("barfield.markerEnd");
    expect(setMarker(s, 1, "A", NaN)).toBe("barfield.markerEnd");
    expect(s.bars[1].markerEnd).toBe(3);
  });
  it("an end on the bar itself is a single bar marker", () => {
    const s = song(); s.bars[1].markerEnd = 4;
    expect(setMarker(s, 1, "A", 1)).toBeNull();
    expect(s.bars[1]).not.toHaveProperty("markerEnd");
  });
  it("no end given removes an old range", () => {
    const s = song(); s.bars[1].markerEnd = 4; s.bars[1].marker = "A";
    setMarker(s, 1, "B");
    expect(s.bars[1]).toEqual(expect.not.objectContaining({ markerEnd: 4 }));
    expect(s.bars[1].marker).toBe("B");
  });
  it("a name that is too long is refused", () => {
    const s = song();
    expect(setMarker(s, 0, "x".repeat(81))).toBe("barfield.markerLong");
    expect(setMarker(s, 0, "x".repeat(80))).toBeNull();
  });
  it("a bar that is not there is refused, and nothing is written", () => {
    const s = song(2);
    expect(setMarker(s, 2, "A")).toBe("barfield.bars");
    expect(setMarker(s, -1, "A")).toBe("barfield.bars");
    expect(s.bars.some(b => b.marker !== undefined)).toBe(false);
  });
  it("an invalid end keeps the old name", () => {
    const s = song(4); s.bars[1].marker = "old";
    setMarker(s, 1, "new", 0);
    expect(s.bars[1].marker).toBe("old");
  });
  it("the player sees the marker", () => {
    const s = song(); setMarker(s, 2, "Chorus");
    expect(timeline(s).marks.some(m => m.name === "Chorus" && m.kind === "marker")).toBe(true);
  });
});
