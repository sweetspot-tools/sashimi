import { describe, expect, it } from "vitest";
import { demoSong } from "../model";
import { fromSong } from "./fromSong";
import { ZERO, add, lengthOf, rat, type Rat } from "./rational";

const s = fromSong(demoSong());
const defOf = (name: string) => s.sections.find(d => d.name === name)!;

describe("fromSong", () => {
  it("one group holds all five tracks", () => {
    expect(s.groups).toHaveLength(1);
    expect(s.groups[0].trackIds).toHaveLength(5);
    expect(s.tracks).toHaveLength(5);
  });
  it("sections follow Bar.section blocks", () =>
    expect(s.arrangement.map(i => s.sections.find(d => d.id === i.defId)!.name)).toEqual(["Intro", "Strofa", "Ritornello", "Solo"]));
  it("linked bars become two instances of one definition", () => {
    const song = demoSong();
    song.bars[4].link = "x"; song.bars[8].link = "x";
    const t = fromSong(song);
    expect(t.sections).toHaveLength(3);
    expect(t.arrangement).toHaveLength(4);
    expect(t.arrangement[1].defId).toBe(t.arrangement[2].defId);
  });
  it("measure content length is exact", () => {
    const d = defOf("Intro"), g = s.groups[0], m = d.segments[g.id].measures[0];
    const v = d.content[g.trackIds[0]][m.id][0];
    expect(v.beats.reduce<Rat>((a, b) => add(a, lengthOf(b.len)), ZERO)).toEqual(rat(1));
  });
  it("repeatEnd and tempo carry over", () => {
    const g = s.groups[0];
    expect(defOf("Strofa").segments[g.id].measures[3].repeatEnd).toBe(2);
    expect(defOf("Strofa").segments[g.id].measures[0].repeatStart).toBe(true);
    const first = s.tempo.find(t => t.segment === 0)!;
    expect(first.bpm).toBe(108);
    expect(first.offset).toEqual(ZERO);
    expect(s.tempo.find(t => t.segment === 2)!.bpm).toBe(116);
  });
  it("note pitch includes the capo and equals concert pitch", () => {
    const song = demoSong();
    song.tracks[0].capo = 2;
    const t = fromSong(song), g = t.groups[0], d = t.sections[0];
    const n = d.content[g.trackIds[0]][d.segments[g.id].measures[0].id][0].beats[0].notes[0];
    expect(n.written).toBe(song.tracks[0].strings[5] + 2);
    expect(n.concert).toBe(n.written);
  });
  it("an acciaccatura keeps its fret", () => {
    const song = demoSong(), beat = song.tracks[0].bars[0][0][0];
    beat.grace = 3;
    const sc = fromSong(song), first = Object.values(sc.sections[0].content[sc.tracks[0].id])[0][0].beats[0];
    expect(first.grace).toMatchObject({ fret: 3 });
  });
});
