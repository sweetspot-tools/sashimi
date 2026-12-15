import { describe, expect, it } from "vitest";
import type { Song } from "./model";
import { blocks, carve, frozenViolation, isFrozen, linkedImpact, sections } from "./sections";

const song = (names: (string | 0)[]): Song => ({ title: "", artist: "", tracks: [], bars: names.map(n => (n ? { ts: [4, 4], key: 0, section: n } : { ts: [4, 4], key: 0 })) });
const sum = (s: Song) => blocks(s).map(b => `${b.name ?? "-"}:${b.from}-${b.to}`).join(" ");

describe("carve", () => {
  it("splits a section and names the rest with a number", () => {
    const s = song(["Strofa", 0, 0, 0, 0, 0, 0, 0]);
    carve(s, 2, 3, "Ponte");
    expect(sum(s)).toBe("Strofa:0-1 Ponte:2-3 Strofa 2:4-7");
  });
  it("needs no name for the rest when the selection reaches the end", () => {
    const s = song(["Strofa", 0, 0, 0]);
    carve(s, 2, 3, "Coda");
    expect(sum(s)).toBe("Strofa:0-1 Coda:2-3");
  });
  it("merges a selection that crosses sections into one", () => {
    const s = song(["Strofa", 0, 0, 0, "Rit", 0]);
    carve(s, 1, 4, "Unica");
    expect(sum(s)).toBe("Strofa:0-0 Unica:1-4 Rit 2:5-5");
  });
  it("names the rest Inizio 2 when the first block had no name", () => {
    const s = song([0, 0, 0, 0]);
    carve(s, 0, 1, "Intro");
    expect(sum(s)).toBe("Intro:0-1 Inizio 2:2-3");
  });
  it("renames a selection that is already a whole section", () => {
    const s = song(["Strofa", 0, 0, 0]);
    carve(s, 0, 3, "Verso");
    expect(sum(s)).toBe("Verso:0-3");
  });
});

describe("frozen definitions", () => {
  const frozenSong = (): Song => {
    const s = song(["A", 0, "B", 0, "B", 0]);
    s.bars[2].link = "L"; s.bars[4].link = "L";
    return s;
  };
  it("isFrozen finds the block through its own first bar", () => {
    const s = frozenSong(); s.bars[0].frozen = true;
    expect(isFrozen(s, 1)).toMatchObject({ from: 0, to: 1 });
    expect(isFrozen(s, 3)).toBeNull();
  });
  it("isFrozen finds a linked occurrence through any frozen sibling", () => {
    const s = frozenSong(); s.bars[2].frozen = true;
    expect(isFrozen(s, 5)).toMatchObject({ from: 4, to: 5 });
    expect(isFrozen(s, 3)).toMatchObject({ from: 2, to: 3 });
    expect(isFrozen(s, 0)).toBeNull();
  });
  it("freezing is not a content change", () => {
    const a = frozenSong(), b = frozenSong();
    b.bars[2].frozen = true; b.bars[4].frozen = true;
    expect(frozenViolation(a, b)).toBeNull();
    expect(frozenViolation(b, a)).toBeNull();
    const c = song(["X", 0, "X", 0]), d = song(["X", 0, "X", 0]);
    d.bars[0].frozen = true;
    expect(sections(c).map(x => x.twin)).toEqual(sections(d).map(x => x.twin));
  });
  it("a change to a frozen definition is a violation, naming it", () => {
    const a = frozenSong(); a.bars[2].frozen = true; a.bars[4].frozen = true;
    const b = frozenSong(); b.bars[2].frozen = true; b.bars[4].frozen = true; b.bars[3].double = true;
    expect(frozenViolation(a, b)).toMatchObject({ name: "B" });
  });
  it("an unfrozen definition may change", () => {
    const a = frozenSong(), b = frozenSong(); b.bars[1].double = true;
    expect(frozenViolation(a, b)).toBeNull();
  });
  it("occurrence count and position may change, content may not", () => {
    const a = frozenSong(); a.bars[2].frozen = true; a.bars[4].frozen = true;
    const gone = song(["A", 0, "B", 0]); gone.bars[2].link = "L"; gone.bars[2].frozen = true;
    expect(frozenViolation(a, gone)).toBeNull();
  });
});

describe("linkedImpact", () => {
  const two = (): Song => {
    const s = song(["A", 0, "A", 0, "A", 0, "C", 0]);
    s.bars[0].link = s.bars[2].link = s.bars[4].link = "L";
    s.tracks = [0, 1].map(i => ({ name: `T${i}`, bars: [] }) as unknown as Song["tracks"][0]);
    return s;
  };
  it("reports the other occurrences and every track before the edit", () => {
    expect(linkedImpact(two(), 3)).toEqual({ occurrences: 2, tracks: [0, 1], name: "A" });
    expect(linkedImpact(two(), 0)).toEqual({ occurrences: 2, tracks: [0, 1], name: "A" });
  });
  it("is null for a section that is not linked, and outside any section", () => {
    expect(linkedImpact(two(), 6)).toBeNull();
    expect(linkedImpact(two(), 99)).toBeNull();
  });
});
