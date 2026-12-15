import { describe, expect, it } from "vitest";
import type { Id } from "./ids";
import { checkNote, concertOf, editPitch, fingerings, retune, writtenOf, type Instrument } from "./pitch";
import type { Note } from "./types";

const guitar: Instrument = { tuning: [64, 59, 55, 50, 45, 40], capo: 0, transpose: -12, fretCount: 24, range: [40, 88] };
const dropD: Instrument = { ...guitar, tuning: [64, 59, 55, 50, 45, 38] };
const note = (string: number, fret: number, i: Instrument = guitar, id = `n${string}-${fret}`): Note => {
  const concert = concertOf(i, string, fret);
  return { id: id as Id, written: writtenOf(i, concert), concert, string, fret };
};

describe("pitch and fingering", () => {
  it("capo 2 raises the sounding open string, fret stays 0", () => expect(concertOf({ ...guitar, capo: 2 }, 0, 0)).toBe(66));
  it("transpose -12 maps written 64 to concert 52", () => expect(writtenOf(guitar, 52)).toBe(64));
  it("concert and written pitch are inverse", () => expect(writtenOf(guitar, 52) + guitar.transpose).toBe(52));
  it("fret 25 on a 24-fret neck is kept and diagnosed", () => {
    const n = note(0, 25);
    expect(checkNote(guitar, n)[0].code).toBe("FINGERING_IMPOSSIBLE");
    expect(n.fret).toBe(25);
  });
  it("a playable note has no diagnostics", () => expect(checkNote(guitar, note(2, 5))).toEqual([]));
  it("fingerings lists every string that reaches the pitch, nearest to the hand first", () => {
    const f = fingerings(guitar, 64, [], 0);
    expect(f[0]).toEqual({ string: 0, fret: 0 });
    expect(f.map(x => x.string)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(fingerings(guitar, 64, [0], 0).map(x => x.string)).toEqual([1, 2, 3, 4, 5]);
    expect(fingerings(guitar, 64, [], 9)[0]).toEqual({ string: 2, fret: 9 });
  });
  it("editPitch returns unplayable and no mutation for a pitch below the range", () => {
    const n = note(2, 5), before = JSON.stringify(n);
    expect(editPitch(guitar, n, 30)).toEqual({ kind: "unplayable" });
    expect(JSON.stringify(n)).toBe(before);
  });
  it("editPitch proposes fingerings and puts the current string first", () => {
    const r = editPitch(guitar, note(2, 5), 64);
    expect(r.kind).toBe("proposals");
    if (r.kind === "proposals") expect(r.options[0]).toEqual({ string: 2, fret: 9 });
  });
});

describe("retune", () => {
  const notes = [note(5, 0), note(0, 3), note(2, 5)];
  it("keep=concert moves notes to the new tuning and never drops one", () => {
    const r = retune(notes, guitar, dropD, "concert");
    expect(r.notes).toHaveLength(3);
    expect(r.notes[0]).toMatchObject({ string: 5, fret: 2, concert: 40 });
    expect(r.preview).toEqual({ changed: 1, moved: 0, unplayable: 0 });
    expect(r.diagnostics).toEqual([]);
  });
  it("keep=concert keeps an unplayable note in place and diagnoses it", () => {
    const capo5: Instrument = { ...guitar, capo: 5 };
    const r = retune(notes, guitar, capo5, "concert");
    expect(r.notes).toHaveLength(3);
    expect(r.preview.unplayable).toBe(1);
    expect(r.diagnostics[0].code).toBe("FINGERING_IMPOSSIBLE");
    expect(r.notes[0]).toMatchObject({ string: 5, fret: 0 });
  });
  it("keep=position changes concert pitch and keeps string and fret", () => {
    const r = retune(notes, guitar, dropD, "position");
    expect(r.notes[0]).toMatchObject({ string: 5, fret: 0, concert: 38 });
    expect(r.notes[1].concert).toBe(notes[1].concert);
    expect(r.preview).toEqual({ changed: 1, moved: 0, unplayable: 0 });
  });
  it("does not mutate its input", () => {
    const before = JSON.stringify(notes);
    retune(notes, guitar, dropD, "concert");
    expect(JSON.stringify(notes)).toBe(before);
  });
});
