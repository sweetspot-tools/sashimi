import { describe, expect, it } from "vitest";
import { ensureIds, type Song } from "./model";
import { snapshot } from "./snapshot";
import { bt, songOf } from "./fixtures";
import { blocks, carve, frozenViolation, isFrozen, linkedImpact, propagate, sections, tidyLinks } from "./sections";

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

describe("apart tracks", () => {
  const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
  /** Tre occorrenze collegate di due battute, due tracce; la traccia 1 della seconda occorrenza è a parte. */
  const three = () => {
    const bar = (n: number) => [[bt(4, `1/${n}`), bt(4), bt(4), bt(4)]];
    const s = songOf([[0, 1, 2, 3, 4, 5].map(i => bar(i % 2)), [0, 1, 2, 3, 4, 5].map(i => bar(10 + (i % 2)))]);
    [0, 2, 4].forEach(i => { s.bars[i].section = "A"; s.bars[i].link = "L"; });
    s.bars[2].apart = [s.tracks[1].id];
    return s;
  };
  const fretOf = (s: Song, t: number, bar: number) => s.tracks[t].bars[bar][0][0].notes[0].f;
  it("an edit to a shared track reaches every occurrence, apart ones included for the tracks they share", () => {
    const before = three(), after = clone(before);
    after.tracks[0].bars[0][0][0].notes[0].f = 9;
    propagate(after, before, clone(after), [{ bar: 0 }]);
    expect([fretOf(after, 0, 0), fretOf(after, 0, 2), fretOf(after, 0, 4)]).toEqual([9, 9, 9]);
  });
  it("propagate leaves an apart track alone and still updates the other occurrences", () => {
    const before = three(), after = clone(before);
    after.tracks[1].bars[0][0][0].notes[0].f = 7;
    const snapAfter = clone(after);
    propagate(after, before, snapAfter, [{ bar: 0 }]);
    expect(fretOf(after, 1, 0)).toBe(7);
    expect(fretOf(after, 1, 2)).toBe(10);
    expect(fretOf(after, 1, 4)).toBe(7);
  });
  it("an edit made in the apart track of its own occurrence does not propagate", () => {
    const before = three(), after = clone(before);
    after.tracks[1].bars[2][0][0].notes[0].f = 3;
    propagate(after, before, clone(after), [{ bar: 2 }]);
    expect(fretOf(after, 1, 0)).toBe(10);
    expect(fretOf(after, 1, 4)).toBe(10);
    expect(fretOf(after, 1, 2)).toBe(3);
  });
  it("the apart marks of an occurrence are not part of its content", () => {
    const a = three(), b = three();
    delete b.bars[2].apart;
    const x = sections(a), y = sections(b);
    expect(x.map(o => o.twin)).toEqual(y.map(o => o.twin));
  });
  it("apart is dropped from a bar when its section is no longer linked", () => {
    const s = three();
    delete s.bars[0].link; delete s.bars[4].link;
    tidyLinks(s);
    expect(s.bars[2].apart).toBeUndefined();
  });
});

describe("bar identities and linked sections", () => {
  const linkedTwo = () => {
    const bars = () => [[bt(4, "1/0"), bt(4), bt(4), bt(4)]];
    const s = songOf([[bars(), bars(), bars(), bars()]]);
    s.bars[0].section = "A"; s.bars[0].link = "k"; s.bars[2].section = "A"; s.bars[2].link = "k";
    ensureIds(s);
    return s;
  };
  it("identities do not make two equal occurrences differ, so nothing propagates", () => {
    const s = linkedTwo(), snap = snapshot(s, null);
    expect(propagate(s, snap, snapshot(s, snap), [{ bar: 0 }])).toBeNull();
  });
  it("propagating a bar-level change keeps the identities of the occurrence it rewrites", () => {
    const s = linkedTwo(), before = snapshot(s, null), ids = s.bars.map(b => b.id);
    s.bars[1].key = 2; // seconda battuta della prima occorrenza: cambia la struttura
    const after = snapshot(s, before);
    expect(propagate(s, before, after, [{ bar: 1 }])).not.toBeNull();
    expect(s.bars[3].key).toBe(2);
    expect(s.bars.map(b => b.id)).toEqual(ids);
  });
  const beatIds = (s: Song, bar: number) => s.tracks[0].bars[bar][0].map(b => b.id);
  const noteIds = (s: Song, bar: number) => s.tracks[0].bars[bar][0].map(b => b.notes.map(n => n.id));
  it("a beat inserted in one occurrence is new in the other, and the beats that were there keep their identities", () => {
    const s = linkedTwo();
    s.tracks[0].bars[0][0][0].notes[0].f = 3; s.tracks[0].bars[2][0][0].notes[0].f = 3; // the two occurrences were equal
    ensureIds(s);
    const before = snapshot(s, null), old = beatIds(s, 2), oldNotes = noteIds(s, 2);
    s.tracks[0].bars[0][0].unshift(bt(4, "1/5"));
    ensureIds(s);
    const after = snapshot(s, before);
    expect(propagate(s, before, after, [{ bar: 0 }])).not.toBeNull();
    const now = beatIds(s, 2);
    expect(now).toHaveLength(5);
    expect(now.slice(1)).toEqual(old);
    expect(old).not.toContain(now[0]);
    expect(noteIds(s, 2).slice(1)).toEqual(oldNotes);
    // the copy is not the original: once the missing identities are made, none is shared by two places in the song
    ensureIds(s);
    const all = s.tracks[0].bars.flatMap(b => b.flat().flatMap(x => [x.id, ...x.notes.map(n => n.id)]));
    expect(new Set(all).size).toBe(all.length);
  });
  it("an occurrence that joins the link in the same edit is rewritten without failing, with identities that stay unique", () => {
    const bars = () => [[bt(4, "1/0"), bt(4), bt(4), bt(4)]];
    const s = songOf([[bars(), bars(), bars(), bars(), bars(), bars()]]);
    s.bars[0].section = "A"; s.bars[0].link = "k"; s.bars[2].section = "A"; s.bars[2].link = "k"; s.bars[4].section = "B";
    ensureIds(s);
    const before = snapshot(s, null);
    s.bars[4].section = "A"; s.bars[4].link = "k";
    s.tracks[0].bars[0][0][0].notes[0].f = 5;
    const after = snapshot(s, before);
    expect(() => propagate(s, before, after, [{ bar: 0 }])).not.toThrow();
    const all = s.tracks[0].bars.flatMap(b => b.flat().flatMap(x => [x.id, ...x.notes.map(n => n.id)])).filter(Boolean);
    expect(new Set(all).size).toBe(all.length);
  });
  it("a beat removed from one occurrence takes its own counterpart away, not the identity of the next one", () => {
    const s = linkedTwo();
    ensureIds(s);
    const before = snapshot(s, null), old = beatIds(s, 2);
    s.tracks[0].bars[0][0].shift();
    const after = snapshot(s, before);
    propagate(s, before, after, [{ bar: 0 }]);
    expect(beatIds(s, 2)).toEqual(old.slice(1));
  });
  it("a bar inserted in one occurrence is new in the other and the bars that were there keep their identities", () => {
    const s = linkedTwo();
    ensureIds(s);
    const before = snapshot(s, null), old = [s.bars[2].id, s.bars[3].id];
    s.bars.splice(0, 0, { ts: [4, 4], key: 0, section: "A", link: "k" });
    delete s.bars[1].section; delete s.bars[1].link;
    s.tracks[0].bars.splice(0, 0, [[bt(4, "1/0"), bt(4), bt(4), bt(4)]]);
    ensureIds(s);
    const after = snapshot(s, before);
    propagate(s, before, after, [{ bar: 0 }]);
    const at = s.bars.findIndex((b, i) => i > 2 && b.link === "k");
    expect(s.bars.slice(at + 1, at + 3).map(b => b.id)).toEqual(old);
  });
});
