import { describe, expect, it } from "vitest";
import type { Song } from "./model";
import { blocks, carve } from "./sections";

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
