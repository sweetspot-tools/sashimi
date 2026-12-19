import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song } from "../model";
import { ensureIds } from "./ids";
import { labelAt, nextLabel, parseExperiments } from "./parse";
import type { Alternative, Group, Op } from "./types";

const cell = (): Beat[][] => [[bt(4, "1/0"), bt(4), bt(4), bt(4)]];
const mk = (): Song => { const s = songOf([[cell(), cell(), cell()], [cell(), cell(), cell()]]); ensureIds(s); return s; };
const song = mk();
const baseOf = (s: Song) => ({
  revision: "r1", bars: JSON.parse(JSON.stringify(s.bars)), trackOrder: s.tracks.map(t => t.id),
  cells: Object.fromEntries(s.bars.map((b, i) => [b.id!, Object.fromEntries(s.tracks.map(t => [t.id, t.bars[i]]))])),
});
const alt = (id: string, label: string, over: Partial<Alternative> = {}): Alternative =>
  ({ id, label, source: "original", baseRevision: "r1", changes: [], frozen: { bars: [], sections: [] }, ...over });
const group = (over: Partial<Group> = {}): Group => ({
  id: "g1", name: "Prova", scope: { kind: "range", fromBar: song.bars[0].id!, toBar: song.bars[1].id!, tracks: "all" },
  base: baseOf(song), alternatives: [alt("a1", "A")], active: "original", ...over,
});
const doc = (...g: Group[]) => ({ groups: g });
const withOps = (...changes: Op[]) => doc(group({ alternatives: [alt("a1", "A", { changes })] }));
const bad = (raw: unknown) => { const r = parseExperiments(raw, song); expect(r.ok).toBe(false); return r.ok ? "" : r.error; };

describe("labels", () => {
  it("count in bijective base 26", () => expect([0, 25, 26, 27, 51, 52, 701, 702].map(labelAt)).toEqual(["A", "Z", "AA", "AB", "AZ", "BA", "ZZ", "AAA"]));
  it("nextLabel follows the highest label ever used, not the live count", () => {
    const g = group({ alternatives: [alt("a1", "A"), alt("a3", "C")] });
    expect(nextLabel(g)).toBe("D");
    expect(nextLabel(group({ alternatives: [] }))).toBe("A");
  });
});

describe("parseExperiments", () => {
  it("accepts a well formed document and returns a copy", () => {
    const raw = doc(group());
    const r = parseExperiments(raw, song);
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.value).toEqual(raw); expect(r.value).not.toBe(raw); expect(r.value.groups[0].base.bars[0]).not.toBe(raw.groups[0].base.bars[0]); }
  });
  it("rejects what is not an object with groups", () => { bad(null); bad(5); bad({}); bad({ groups: "x" }); });
  it("rejects a cyclic source chain", () => {
    const g = group({ alternatives: [alt("a", "A", { source: "b" }), alt("b", "B", { source: "a" })] });
    expect(bad(doc(g))).toMatch(/g1.*cicl|cycl/i);
  });
  it("rejects an alternative derived from itself", () => bad(doc(group({ alternatives: [alt("a", "A", { source: "a" })] }))));
  it("keeps a source that names a removed alternative as provenance text", () => {
    expect(parseExperiments(doc(group({ alternatives: [alt("b", "B", { source: "gone" })] })), song).ok).toBe(true);
  });
  it("checks the optional label counter and track heads", () => {
    expect(parseExperiments(doc(group({ issued: 3 })), song).ok).toBe(true);
    bad(doc(group({ issued: -1 }))); bad(doc(group({ issued: 1.5 }))); bad(doc(group({ issued: "x" as never })));
    const heads = Object.fromEntries(song.tracks.map(t => [t.id, { name: t.name }]));
    const g = group(); g.base.heads = heads;
    expect(parseExperiments(doc(g), song).ok).toBe(true);
    const h = group(); h.base.heads = { ...heads, zz: { name: "x" } }; bad(doc(h));
    const i = group(); i.base.heads = { [song.tracks[0].id]: "x" as never }; bad(doc(i));
    const j = group(); j.base.heads = JSON.parse(`{"__proto__":{"x":1}}`); bad(doc(j));
  });
  it("rejects scope bars missing from the base", () => {
    bad(doc(group({ scope: { kind: "range", fromBar: "nope", toBar: song.bars[1].id!, tracks: "all" } })));
    bad(doc(group({ scope: { kind: "range", fromBar: song.bars[0].id!, toBar: "nope", tracks: "all" } })));
  });
  it("rejects toBar before fromBar", () => {
    bad(doc(group({ scope: { kind: "range", fromBar: song.bars[2].id!, toBar: song.bars[0].id!, tracks: "all" } })));
    bad(doc(group({ scope: { kind: "range", fromBar: song.bars[1].id!, toBar: song.bars[1].id!, fromTick: 400, toTick: 100, tracks: "all" } })));
  });
  it("rejects ticks that are not finite or fall outside the bar", () => {
    const s = (fromTick: number, toTick: number) => doc(group({ scope: { kind: "range", fromBar: song.bars[0].id!, toBar: song.bars[1].id!, fromTick, toTick, tracks: "all" } }));
    bad(s(NaN, 10)); bad(s(0, Infinity)); bad(s(-1, 10)); bad(s(0, 99999999)); bad(s(1.5, 10));
    expect(parseExperiments(s(0, 100), song).ok).toBe(true);
  });
  it("rejects scope tracks that the base does not have, and duplicates", () => {
    const t = song.tracks[0].id;
    bad(doc(group({ scope: { kind: "tracks-range", fromBar: song.bars[0].id!, toBar: song.bars[1].id!, tracks: ["zz"] } })));
    bad(doc(group({ scope: { kind: "tracks-range", fromBar: song.bars[0].id!, toBar: song.bars[1].id!, tracks: [t, t] } })));
  });
  it("rejects unknown scope kinds and unknown op names", () => {
    bad(doc(group({ scope: { kind: "everything" as never, fromBar: song.bars[0].id!, toBar: song.bars[1].id!, tracks: "all" } })));
    bad(withOps({ op: "explode", bar: song.bars[0].id! } as never));
  });
  it("rejects ops that name a bar or track the base does not have", () => {
    bad(withOps({ op: "cell", bar: "nope", track: song.tracks[0].id, cell: cell() }));
    bad(withOps({ op: "cell", bar: song.bars[0].id!, track: "nope", cell: cell() }));
    bad(withOps({ op: "barProps", bar: "nope", patch: {} }));
    bad(withOps({ op: "trackProps", track: "nope", patch: {} }));
    bad(withOps({ op: "deleteBar", bar: "nope" }));
  });
  it("accepts an op on a bar created by an earlier insertBar, rejects one before it and one after a delete", () => {
    const nb = { ts: [4, 4] as [number, number], key: 0, id: "new1" };
    const cells = Object.fromEntries(song.tracks.map(t => [t.id, cell()]));
    const ins: Op = { op: "insertBar", after: song.bars[0].id!, bar: nb, cells };
    const use: Op = { op: "cell", bar: "new1", track: song.tracks[0].id, cell: cell() };
    expect(parseExperiments(withOps(ins, use), song).ok).toBe(true);
    bad(withOps(use, ins));
    bad(withOps(ins, { op: "deleteBar", bar: "new1" }, use));
  });
  it("rejects an insertBar whose cells omit a track of the base", () => {
    const nb = { ts: [4, 4] as [number, number], key: 0, id: "new1" };
    bad(withOps({ op: "insertBar", after: null, bar: nb, cells: { [song.tracks[0].id]: cell() } }));
  });
  it("rejects an insertBar whose cells name a track the base lacks, or reuse a bar id", () => {
    const cells = Object.fromEntries(song.tracks.map(t => [t.id, cell()]));
    bad(withOps({ op: "insertBar", after: null, bar: { ts: [4, 4], key: 0, id: "n" }, cells: { ...cells, zz: cell() } }));
    bad(withOps({ op: "insertBar", after: null, bar: { ts: [4, 4], key: 0, id: song.bars[0].id! }, cells }));
    bad(withOps({ op: "insertBar", after: "nope", bar: { ts: [4, 4], key: 0, id: "n" }, cells }));
  });
  it("rejects malformed cells and meters", () => {
    bad(withOps({ op: "cell", bar: song.bars[0].id!, track: song.tracks[0].id, cell: "x" as never }));
    bad(withOps({ op: "cell", bar: song.bars[0].id!, track: song.tracks[0].id, cell: [[{ d: 3, notes: [] }]] as never }));
    bad(withOps({ op: "cell", bar: song.bars[0].id!, track: song.tracks[0].id, cell: [[{ d: 4, notes: [{ s: NaN, f: 0 }] }]] as never }));
    bad(withOps({ op: "barProps", bar: song.bars[0].id!, patch: { ts: [0, 4] } }));
  });
  it("rejects patches that touch identity or carry prototype keys", () => {
    bad(withOps({ op: "barProps", bar: song.bars[0].id!, patch: { id: "x" } }));
    bad(withOps({ op: "trackProps", track: song.tracks[0].id, patch: { id: "x" } }));
    bad(withOps({ op: "trackProps", track: song.tracks[0].id, patch: { bars: [] } }));
    bad(withOps({ op: "barProps", bar: song.bars[0].id!, patch: JSON.parse('{"__proto__":{"x":1}}') }));
  });
  it("rejects bar patch values of the wrong type", () => {
    const id = song.bars[0].id!, p = (patch: Record<string, unknown>) => bad(withOps({ op: "barProps", bar: id, patch }));
    p({ repeatEnd: "lots" }); p({ repeatEnd: 0 }); p({ ending: { a: 1 } }); p({ ending: ["1"] }); p({ tempo: "fast" }); p({ tempo: 0 });
    p({ repeatStart: 1 }); p({ double: "yes" }); p({ sign: "fine" }); p({ key: 99 }); p({ section: 5 }); p({ frozen: false }); p({ key: null });
    p({ apart: [1] }); p({ mystery: 1 });
  });
  it("accepts well typed bar patches, null deleting an optional field", () => {
    const id = song.bars[0].id!;
    const ok = (patch: Record<string, unknown>) => expect(parseExperiments(withOps({ op: "barProps", bar: id, patch }), song).ok).toBe(true);
    ok({ repeatEnd: 2, ending: [1, 2], tempo: 90.5, repeatStart: true, sign: "coda", key: -3, section: "Strofa", frozen: true }); ok({ repeatEnd: null, section: null, ts: [3, 4] });
  });
  it("validates the tempo unit, ramp, pickup and marker fields", () => {
    const id = song.bars[0].id!, run = (patch: Record<string, unknown>) => parseExperiments(withOps({ op: "barProps", bar: id, patch }), song).ok;
    expect(run({ tempoUnit: { d: 4, dots: 1 }, tempoRamp: 140, pickup: true, marker: "Chorus", markerEnd: 3 })).toBe(true);
    expect(run({ tempoUnit: null, tempoRamp: null, pickup: null, marker: null, markerEnd: null })).toBe(true);
    for (const patch of [{ tempoUnit: { d: 3 } }, { tempoUnit: { d: 4, dots: 2 } }, { tempoUnit: { d: 4, x: 1 } }, { tempoUnit: 4 }, { tempoRamp: 0 }, { tempoRamp: 1001 }, { tempoRamp: "up" },
      { pickup: false }, { marker: "" }, { marker: 5 }, { markerEnd: -1 }, { markerEnd: 1.5 }]) expect(run(patch), JSON.stringify(patch)).toBe(false);
  });
  it("rejects track patch values of the wrong type", () => {
    const track = song.tracks[0].id, p = (patch: Record<string, unknown>) => bad(withOps({ op: "trackProps", track, patch }));
    p({ strings: "bad" }); p({ strings: null }); p({ strings: [1, "x"] }); p({ volume: "loud" }); p({ mute: 0 }); p({ clef: "Z" }); p({ show: "x" });
    p({ kind: "piano" }); p({ capo: 1.5 }); p({ name: null }); p({ mystery: 1 });
  });
  it("accepts well typed track patches", () => {
    const track = song.tracks[0].id;
    expect(parseExperiments(withOps({ op: "trackProps", track, patch: { strings: [64, 59], volume: 0.5, mute: true, clef: "F", instrument: null } }), song).ok).toBe(true);
  });
  it("rejects track heads with fields of the wrong type", () => {
    const t = song.tracks[0], head = (h: Record<string, unknown>) => { const j = group(); (j.base as { heads?: unknown }).heads = { [t.id]: h }; return doc(j); };
    const { bars: _b, ...good } = t;
    expect(parseExperiments(head(good), song).ok).toBe(true);
    bad(head({ ...good, strings: null })); bad(head({ ...good, volume: "x" })); bad(head({ ...good, clef: "Z" })); bad(head({ ...good, mystery: 1 }));
  });
  it("rejects duplicate labels, duplicate ids and labels that are not capital letters", () => {
    bad(doc(group({ alternatives: [alt("a", "A"), alt("b", "A")] })));
    bad(doc(group({ alternatives: [alt("a", "A"), alt("a", "B")] })));
    bad(doc(group({ alternatives: [alt("a", "a1")] })));
    bad(doc(group({ alternatives: [alt("a", "")] })));
    bad(doc(group(), group()));
  });
  it("rejects an active alternative that is not in the group", () => {
    bad(doc(group({ active: "zz" })));
    expect(parseExperiments(doc(group({ active: "a1" })), song).ok).toBe(true);
  });
  it("rejects frozen bars missing from the base", () => {
    bad(doc(group({ alternatives: [alt("a1", "A", { frozen: { bars: ["nope"], sections: [] } })] })));
  });
  it("rejects a base that is not synchronized", () => {
    const g = group(); delete g.base.cells[song.bars[0].id!][song.tracks[0].id];
    bad(doc(g));
    const h = group(); h.base.bars[1].id = h.base.bars[0].id;
    bad(doc(h));
  });
  it("accepts 5000 alternatives without a cap", () => {
    const alternatives = Array.from({ length: 5000 }, (_, i) => alt("a" + i, labelAt(i), { source: i ? "a" + (i - 1) : "original" }));
    expect(parseExperiments(doc(group({ alternatives })), song).ok).toBe(true);
  });
  it("rejects a hostile 100000 alternatives as a whole", () => {
    const alternatives = Array.from({ length: 100000 }, (_, i) => alt("a" + i, labelAt(i)));
    expect(bad(doc(group({ alternatives })))).toMatch(/100000/);
  });
  it("names group, alternative and op index in the error", () => {
    const e = bad(withOps({ op: "deleteBar", bar: song.bars[0].id! }, { op: "deleteBar", bar: "nope" }));
    expect(e).toContain("g1"); expect(e).toContain("A"); expect(e).toContain("1");
  });
  it("a rejected parse leaves the document object untouched", () => {
    const raw = doc(group({ alternatives: [alt("a", "A"), alt("b", "A")] }));
    const before = JSON.stringify(raw);
    parseExperiments(raw, song);
    expect(JSON.stringify(raw)).toBe(before);
  });
});
