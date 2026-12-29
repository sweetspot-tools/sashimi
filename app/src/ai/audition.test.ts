import { describe, expect, it } from "vitest";
import { Song, emptySong, ensureIds, newTrack } from "../model";
import { auditionSource, conflictText, expansionText, occurrencesText, togglePick } from "./audition";
import { buildPreview, resultOf } from "./preview";
import { NoteSpec, Op } from "./proposal";

const q = (...pitches: number[]): NoteSpec => ({ d: 4, pitches });
const bar = (p: number): NoteSpec[] => [q(p), q(p), q(p), q(p)];
const song = (): Song => { const s = emptySong(); s.tracks = [newTrack("electric", "Chitarra", 8, "#000")]; ensureIds(s); return s; };
const BASE = song();
const add: Op = { op: "addTrack", id: "b", kind: "bass", name: "Basso" };
const bass: Op = { op: "setBars", track: "b", from: 2, to: 3, bars: [bar(40), bar(38)] };
const guitar: Op = { op: "setBars", track: "T1", from: 4, to: 4, bars: [bar(64)] };
const preview = () => buildPreview(structuredClone(BASE), { name: "x", ops: [add, bass, guitar] }, { T1: 0 }, "x");

describe("auditionSource", () => {
  it("audition original returns the unchanged base", () => {
    const p = preview(), base = structuredClone(BASE);
    expect(auditionSource(base, p, p.changes.map(c => c.id), "original")).toBe(base);
    expect(base).toEqual(BASE);
  });
  it("audition preview returns resultOf with only picked changes", () => {
    const p = preview(), picked = p.changes.filter(c => /Basso/.test(c.label)).map(c => c.id);
    const out = auditionSource(structuredClone(BASE), p, picked, "preview");
    expect(out).toEqual(resultOf(p, picked));
    expect(out.tracks).toHaveLength(2);
    expect(out.tracks[0]).toEqual(BASE.tracks[0]);
  });
  it("switching back and forth is deterministic", () => {
    const p = preview(), picked = p.changes.map(c => c.id), base = structuredClone(BASE);
    const a = auditionSource(base, p, picked, "preview");
    auditionSource(base, p, picked, "original");
    const b = auditionSource(base, p, picked, "preview");
    expect(b).toEqual(a);
    expect(base).toEqual(BASE);
  });
  it("without a preview the base is heard whichever side is asked for", () => {
    const base = structuredClone(BASE);
    expect(auditionSource(base, null, [], "preview")).toBe(base);
  });
  it("picking nothing sounds like the base", () => {
    const p = preview();
    expect(auditionSource(structuredClone(BASE), p, [], "preview")).toEqual(BASE);
  });
  it("a score that moved on is heard with the proposal laid over today's bars, not the old ones", () => {
    const p = preview(), cur = structuredClone(BASE);
    cur.tracks[0].bars[6] = [[{ d: 1, notes: [{ s: 3, f: 3 }] }]];
    const out = auditionSource(cur, p, p.changes.map(c => c.id), "preview");
    expect(out.tracks[0].bars[6]).toEqual(cur.tracks[0].bars[6]);
    expect(out.tracks[1].bars[2][0]).toHaveLength(4);
  });
  it("a change that now conflicts is left out of what is heard", () => {
    const p = preview(), cur = structuredClone(BASE);
    cur.tracks[0].bars[4] = [[{ d: 1, notes: [{ s: 3, f: 3 }] }]];
    const out = auditionSource(cur, p, p.changes.map(c => c.id), "preview");
    expect(out.tracks[0].bars[4]).toEqual(cur.tracks[0].bars[4]);
    expect(out.tracks[1].bars[2][0]).toHaveLength(4);
  });
});

describe("togglePick", () => {
  const ids = (re: RegExp) => preview().changes.filter(c => re.test(c.label)).map(c => c.id);
  it("choosing the notes of a new track chooses the track with them", () => {
    const p = preview(), [notes] = ids(/Note su «Basso/), [track] = ids(/Nuova traccia/);
    expect(togglePick(p, [], notes)).toEqual([track, notes]);
  });
  it("unchoosing the track unchooses the notes that depend on it", () => {
    const p = preview(), [notes] = ids(/Note su «Basso/), [track] = ids(/Nuova traccia/);
    expect(togglePick(p, [track, notes], track)).toEqual([]);
  });
  it("unchoosing only the notes leaves the track", () => {
    const p = preview(), [notes] = ids(/Note su «Basso/), [track] = ids(/Nuova traccia/);
    expect(togglePick(p, [track, notes], notes)).toEqual([track]);
  });
  it("independent changes do not touch each other and the proposal's order is kept", () => {
    const p = preview(), [g] = ids(/«Chitarra»/), [notes] = ids(/Note su «Basso/), [track] = ids(/Nuova traccia/);
    expect(togglePick(p, [g], notes)).toEqual([track, notes, g]);
    expect(togglePick(p, [track, notes, g], g)).toEqual([track, notes]);
  });
  it("whatever order the picks arrive in, the result follows the proposal", () => {
    const p = preview(), [g] = ids(/«Chitarra»/), [notes] = ids(/Note su «Basso/), [track] = ids(/Nuova traccia/);
    expect(togglePick(p, [notes, g, track], g)).toEqual([track, notes]);
  });
  it("an id that does not exist changes nothing", () => {
    const p = preview(), [g] = ids(/«Chitarra»/);
    expect(togglePick(p, [g], "zz")).toEqual([g]);
  });
});

describe("texts", () => {
  it("a conflict names the track and bar in words", () => {
    expect(conflictText({ track: "T1", bar: 3, kind: "changed-since-base" }, ["Chitarra"], { T1: 0 })).toBe("Chitarra, battuta 4: è cambiata dopo la proposta");
    expect(conflictText({ track: "T1", bar: 3, kind: "removed" }, ["Chitarra"], { T1: 0 })).toBe("Chitarra, battuta 4: non c'è più");
    expect(conflictText({ track: "T1", bar: 0, kind: "track-missing" }, ["Chitarra"], { T1: 0 })).toBe("Chitarra: la traccia non c'è più");
    expect(conflictText({ track: "T1", bar: 3, kind: "frozen" }, ["Chitarra"], { T1: 0 })).toBe("Chitarra, battuta 4: la sezione è bloccata");
    expect(conflictText({ track: "b", bar: 3, kind: "changed-since-base" }, ["Chitarra"], { T1: 0 })).toBe("traccia nuova, battuta 4: è cambiata dopo la proposta");
  });
  it("an expansion says how many occurrences and which section", () => {
    expect(expansionText({ link: "L", name: "Strofa", occurrences: 3 })).toBe("La sezione «Strofa» ha 3 occorrenze collegate: la modifica si riporta su tutte");
    expect(expansionText({ link: "L", name: "", occurrences: 2 })).toBe("Una sezione senza nome ha 2 occorrenze collegate: la modifica si riporta su tutte");
  });
});

describe("occurrencesText", () => {
  it("says where a linked section appears and which one moves", () => {
    expect(occurrencesText([{ link: "L", name: "A", from: 0, to: 1 }, { link: "L", name: "A", from: 4, to: 5 }])).toBe("«A» compare 2 volte (battute 1-2, 5-6): si sposta solo quella indicata");
  });
  it("a single occurrence is just its bars, and a one-bar section is one number", () => {
    expect(occurrencesText([{ name: "B", from: 2, to: 3 }])).toBe("«B», battute 3-4");
    expect(occurrencesText([{ from: 7, to: 7 }])).toBe("la sezione, battute 8");
  });
  it("nothing to say for nothing", () => {
    expect(occurrencesText([])).toBe("");
  });
  it("a conflict about the sections reads as such", () => {
    expect(conflictText({ track: "", bar: 0, kind: "structure" }, [], {})).toBe("Le sezioni del brano sono cambiate dopo la proposta");
  });
});
