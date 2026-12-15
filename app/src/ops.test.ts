import { describe, expect, it } from "vitest";
import { bt, songOf, ticks } from "./fixtures";
import { Beat } from "./model";
import { Payload, copyPayload } from "./clipboard";
import { clearBeat, clearMeasureContent, clearRange, deleteNote, insertPayload, overflow, payloadSpan, replaceWithPayload, expandConstruct, crossesSection, insertBlock, duplicateBlock } from "./ops";
import { demoSong, newTrack } from "./model";
import { Selection, expandAtomic, selectStructuralMeasure } from "./selection";

const e3 = (notes = ""): Beat => bt(8, notes, { tup: [3, 2] });
const sel = (fromTick: number, toTick: number, bar = 0): Selection => ({ level: "range", from: { bar, tick: fromTick }, to: { bar, tick: toTick }, scope: { kind: "current" } });
const Q4 = 20160;

describe("atomic groups", () => {
  const song = () => songOf([[[[bt(4), e3(), e3(), e3(), bt(2)]]]]);
  it("partial selection of a triplet expands to all three beats", () => {
    const r = expandAtomic(song(), 0, sel(26880, 33600));
    expect(r.expanded).toBe(true);
    expect([r.sel.from.tick, r.sel.to.tick]).toEqual([20160, 40320]);
  });
  it("a selection that ends inside a group extends to its end, one that starts inside extends back", () => {
    const a = expandAtomic(song(), 0, sel(0, 26880));
    expect([a.sel.from.tick, a.sel.to.tick]).toEqual([0, 40320]);
    const b = expandAtomic(song(), 0, sel(33600, 60480));
    expect([b.sel.from.tick, b.sel.to.tick]).toEqual([20160, 60480]);
  });
  it("a selection on whole quarters is not expanded", () => {
    const r = expandAtomic(songOf([[[[bt(4), bt(4), bt(4), bt(4)]]]]), 0, sel(Q4, 3 * Q4));
    expect(r.expanded).toBe(false);
    expect([r.sel.from.tick, r.sel.to.tick]).toEqual([Q4, 3 * Q4]);
  });
  it("six triplet eighths are two groups of three", () => {
    const s = songOf([[[[e3(), e3(), e3(), e3(), e3(), e3(), bt(2)]]]]);
    const r = expandAtomic(s, 0, sel(26880, 33600));
    expect([r.sel.from.tick, r.sel.to.tick]).toEqual([20160, 40320]);
  });
});

describe("clearRange", () => {
  it("a note starting before the range is shortened and no new attack appears after it", () => {
    const s = songOf([[[[bt(2, "6/0"), bt(2)]]]]);
    const r = clearRange(s, [0], { bar: 0, tick: Q4 }, { bar: 0, tick: 2 * Q4 });
    expect(r.ok).toBe(true);
    const v = s.tracks[0].bars[0][0];
    expect(v.map(b => b.d)).toEqual([4, 4, 2]);
    expect(v.map(b => b.notes.length)).toEqual([1, 0, 0]);
    expect(ticks(v)).toBe(4 * Q4);
  });
  it("a beat that starts inside the range and ends after it is emptied whole", () => {
    const s = songOf([[[[bt(4), bt(2, "6/0"), bt(4)]]]]);
    clearRange(s, [0], { bar: 0, tick: Q4 }, { bar: 0, tick: 2 * Q4 });
    const v = s.tracks[0].bars[0][0];
    expect(v.every(b => b.notes.length === 0)).toBe(true);
    expect(ticks(v)).toBe(4 * Q4);
  });
  it("ties: clearing the source removes an orphan tie, even across the barline", () => {
    const s = songOf([[[[bt(4), bt(4), bt(4), bt(4, "6/0")]], [[bt(4, "6/0", {}), bt(4), bt(4), bt(4)]]]]);
    s.tracks[0].bars[1][0][0].notes[0].tie = true;
    clearRange(s, [0], { bar: 0, tick: 3 * Q4 }, { bar: 0, tick: 4 * Q4 });
    expect(s.tracks[0].bars[1][0][0].notes[0].tie).toBeUndefined();
  });
  it("a tie whose source survives is kept", () => {
    const s = songOf([[[[bt(4), bt(4, "6/0"), bt(4), bt(4, "6/0")]], [[bt(4, "6/0"), bt(4), bt(4), bt(4)]]]]);
    s.tracks[0].bars[1][0][0].notes[0].tie = true;
    clearRange(s, [0], { bar: 0, tick: Q4 }, { bar: 0, tick: 2 * Q4 });
    expect(s.tracks[0].bars[1][0][0].notes[0].tie).toBe(true);
  });
  it("a tie inside the range's own bar loses its tie when the source is cleared", () => {
    const s = songOf([[[[bt(4, "6/0"), bt(4, "6/0"), bt(4), bt(4)]]]]);
    s.tracks[0].bars[0][0][1].notes[0].tie = true;
    clearRange(s, [0], { bar: 0, tick: 0 }, { bar: 0, tick: Q4 });
    expect(s.tracks[0].bars[0][0][1].notes[0].tie).toBeUndefined();
  });
  it("clearRange never changes bars.length and works over several bars and tracks", () => {
    const s = songOf([[[[bt(4, "6/0"), bt(4, "6/0"), bt(4, "6/0"), bt(4, "6/0")]], [[bt(1, "6/0")]]], [[[bt(1, "5/0")]], [[bt(1, "5/0")]]]]);
    clearRange(s, [0], { bar: 0, tick: 2 * Q4 }, { bar: 1, tick: 2 * Q4 });
    expect(s.bars).toHaveLength(2);
    expect(s.tracks[0].bars[0][0].map(b => b.notes.length)).toEqual([1, 1, 0, 0]);
    expect(s.tracks[0].bars[1][0].map(b => b.notes.length)).toEqual([0]);
    expect(s.tracks[1].bars[0][0][0].notes).toHaveLength(1);
  });
  it("an unknown track is refused without changing anything", () => {
    const s = songOf([[[[bt(4, "6/0")]]]]), before = structuredClone(s);
    expect(clearRange(s, [3], { bar: 0, tick: 0 }, { bar: 0, tick: Q4 })).toMatchObject({ ok: false });
    expect(s).toEqual(before);
  });
});

describe("deletion hierarchy", () => {
  it("deleteNote keeps the other chord notes", () => {
    const s = songOf([[[[bt(4, "6/0 5/2"), bt(4)]]]]);
    expect(deleteNote(s, 0, { bar: 0, voice: 0, beat: 0 }, 5).ok).toBe(true);
    const v = s.tracks[0].bars[0][0];
    expect(v[0].notes).toEqual([{ s: 4, f: 2 }]);
    expect(v).toHaveLength(2);
  });
  it("deleteNote on an absent string changes nothing and is not a clear", () => {
    const s = songOf([[[[bt(4, "6/0 5/2")]]]]), before = structuredClone(s);
    expect(deleteNote(s, 0, { bar: 0, voice: 0, beat: 0 }, 1)).toMatchObject({ ok: false });
    expect(s).toEqual(before);
  });
  it("deleteNote drops the tie of a note that continued the deleted one", () => {
    const s = songOf([[[[bt(4, "6/0"), bt(4, "6/0")]]]]);
    s.tracks[0].bars[0][0][1].notes[0].tie = true;
    deleteNote(s, 0, { bar: 0, voice: 0, beat: 0 }, 5);
    expect(s.tracks[0].bars[0][0][1].notes[0].tie).toBeUndefined();
  });
  it("clearBeat keeps the duration", () => {
    const s = songOf([[[[bt(4, "6/0"), bt(4, "6/0"), bt(4, "6/0"), bt(4, "6/0")]]]]);
    clearBeat(s, 0, { bar: 0, voice: 0, beat: 1 });
    const v = s.tracks[0].bars[0][0];
    expect(v).toHaveLength(4);
    expect(ticks(v)).toBe(80640);
    expect(v[1].notes).toEqual([]);
    expect(v[1].rest).toBeUndefined();
  });
  it("clearMeasureContent only in selected tracks", () => {
    const full = () => [[bt(4, "6/0"), bt(4, "6/0"), bt(4, "6/0"), bt(4, "6/0")]];
    const s = songOf([[full(), full(), full(), full()], [full(), full(), full(), full()]]);
    clearMeasureContent(s, [0], 2);
    expect(s.tracks[0].bars[2]).toEqual([[]]);
    expect(s.tracks[1].bars[2][0]).toHaveLength(4);
    expect(s.bars).toHaveLength(4);
  });
  it("clear never changes the number of bars, delete structural measure is not reachable from it", () => {
    const s = songOf([[[[bt(1, "6/0")]], [[bt(1, "6/0")]]]]);
    clearMeasureContent(s, [0], 0);
    clearBeat(s, 0, { bar: 1, voice: 0, beat: 0 });
    expect(s.bars).toHaveLength(2);
    expect(s.tracks[0].bars).toHaveLength(2);
  });
  it("clearRange can be limited to one voice", () => {
    const s = songOf([[[[bt(1, "6/0")], [bt(1, "5/0")]]]]);
    clearRange(s, [0], { bar: 0, tick: 0 }, { bar: 0, tick: 80640 }, 1);
    expect(s.tracks[0].bars[0][0][0].notes).toHaveLength(1);
    expect(s.tracks[0].bars[0][1][0].notes).toHaveLength(0);
  });
});

describe("insert paste in one measure", () => {
  const P = (...beats: Beat[]): Payload => {
    let at = 0;
    const placed = beats.map(b => { const x = { at, beat: b }; at += ticks([b]); return x; });
    return { kind: "fragment", span: at, parts: [{ track: { ...newTrack("electric", "x", 1, "#000"), bars: [] }, voices: [placed] }] };
  };
  const four = () => [bt(4, "6/0"), bt(4, "5/0"), bt(4, "4/0"), bt(4, "3/0")];
  const base = () => songOf([[[four()], [four()]]]);
  it("insert after the caret pushes later content forward", () => {
    const s = base(), before1 = JSON.stringify(s.tracks[0].bars[1]);
    const r = insertPayload(s, P(bt(4, "1/5")), { bar: 0, voice: 0, beat: 1 }, [0]);
    expect(r.ok).toBe(true);
    const v = s.tracks[0].bars[0][0];
    expect(v).toHaveLength(5);
    expect(v[2].notes[0]).toMatchObject({ s: 0, f: 5 });
    expect(v[3].notes[0].s).toBe(3);
    expect(s.bars).toHaveLength(2);
    expect(JSON.stringify(s.tracks[0].bars[1])).toBe(before1);
  });
  it("overflow stays in the measure and is diagnosed", () => {
    const s = base();
    const r = insertPayload(s, P(bt(4)), { bar: 0, voice: 0, beat: 1 }, [0]);
    expect(r.ok && r.diagnostics).toContainEqual(expect.objectContaining({ code: "overflow", bar: 0, track: 0 }));
    expect(ticks(s.tracks[0].bars[1][0])).toBe(80640);
    expect(ticks(s.tracks[0].bars[0][0])).toBe(5 * Q4);
  });
  it("no structural measure and no other track shifted", () => {
    const s = songOf([[[four()]], [[four()]]]), other = JSON.stringify(s.tracks[1]);
    insertPayload(s, P(bt(4)), { bar: 0, voice: 0, beat: 0 }, [0]);
    expect(s.bars).toHaveLength(1);
    expect(JSON.stringify(s.tracks[1])).toBe(other);
  });
  it("caret lands immediately after the payload", () => {
    const r = insertPayload(base(), P(bt(4), bt(4)), { bar: 0, voice: 0, beat: 0 }, [0]);
    expect(r.ok && r.caret).toEqual({ bar: 0, voice: 0, beat: 3 });
    const r1 = insertPayload(base(), P(bt(4)), { bar: 0, voice: 0, beat: 1 }, [0]);
    expect(r1.ok && r1.caret?.beat).toBe(3);
  });
  it("a payload that fits leaves no diagnostic", () => {
    const s = songOf([[[[bt(4), bt(4), bt(4)]]]]);
    const r = insertPayload(s, P(bt(4)), { bar: 0, voice: 0, beat: 0 }, [0]);
    expect(r.ok).toBe(true);
    expect(r.diagnostics.filter(d => d.code === "overflow")).toEqual([]);
    expect(overflow(s)).toEqual([]);
  });
  it("overflow() reports each track and bar that holds more than its time signature", () => {
    const s = songOf([[[[...four(), bt(4)]], [four()]]]);
    expect(overflow(s)).toEqual([expect.objectContaining({ code: "overflow", bar: 0, track: 0 })]);
  });
  it("a kind that is not content fails and leaves the song untouched", () => {
    const s = base(), before = JSON.stringify(s);
    const r = insertPayload(s, { kind: "section-ref", snapshot: true }, { bar: 0, voice: 0, beat: 0 }, [0]);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe("one common insertion span", () => {
  const part = (...voices: Beat[][]) => {
    const toPlaced = (v: Beat[]) => { let at = 0; return v.map(b => { const x = { at, beat: b }; at += ticks([b]); return x; }); };
    return { track: { ...newTrack("electric", "x", 1, "#000"), bars: [] }, voices: voices.map(toPlaced) };
  };
  const payload = (...parts: ReturnType<typeof part>[]): Payload => ({ kind: "fragment", span: 0, parts });
  const four = () => [bt(4, "6/0"), bt(4, "5/0"), bt(4, "4/0"), bt(4, "3/0")];
  const startOf = (v: Beat[], i: number) => ticks(v.slice(0, i));
  it("payloadSpan is the maximum extent over parts and voices", () => {
    expect(payloadSpan(payload(part([bt(2)], [bt(4)])))).toBe(40320);
    expect(payloadSpan(payload(part([bt(4)]), part([bt(2), bt(4)])))).toBe(60480);
  });
  it("all voices of the scoped track shift by the span, the shorter one holds empty time", () => {
    const s = songOf([[[four(), four()]]]);
    const r = insertPayload(s, payload(part([bt(2, "1/7")], [bt(4, "2/7")])), { bar: 0, voice: 0, beat: 0 }, [0]);
    expect(r.ok).toBe(true);
    const [v0, v1] = s.tracks[0].bars[0];
    expect(startOf(v0, 2)).toBe(60480);
    expect(v0[2].notes[0].s).toBe(4);
    expect(startOf(v1, v1.findIndex(b => b.notes[0]?.s === 4))).toBe(60480);
    expect(v1[1].notes[0].f).toBe(7);
    expect(v1.slice(2, 3).every(b => b.notes.length === 0 && !b.rest)).toBe(true);
    expect(ticks(v1.slice(1, 3))).toBe(40320);
  });
  it("a destination voice the payload does not have shifts too", () => {
    const s = songOf([[[four(), four()]]]);
    insertPayload(s, payload(part([bt(2, "1/7")])), { bar: 0, voice: 0, beat: 0 }, [0]);
    const v1 = s.tracks[0].bars[0][1];
    expect(startOf(v1, v1.findIndex(b => b.notes[0]?.s === 4))).toBe(60480);
  });
  it("two tracks shift together", () => {
    const s = songOf([[[four()]], [[four()]]]);
    insertPayload(s, payload(part([bt(2, "1/7")]), part([bt(4, "1/7")])), { bar: 0, voice: 0, beat: 0 }, [0, 1]);
    for (const t of [0, 1]) { const v = s.tracks[t].bars[0][0]; expect(startOf(v, v.findIndex(b => b.notes[0]?.s === 4))).toBe(60480); }
  });
  it("a track outside the scope does not move", () => {
    const s = songOf([[[four()]], [[four()]]]), other = JSON.stringify(s.tracks[1]);
    insertPayload(s, payload(part([bt(2, "1/7")])), { bar: 0, voice: 0, beat: 0 }, [0]);
    expect(JSON.stringify(s.tracks[1])).toBe(other);
  });
  it("no trailing padding where nothing follows the payload", () => {
    const s = songOf([[[[bt(4)], [bt(4)]]]]);
    insertPayload(s, payload(part([bt(2, "1/7")], [bt(4, "2/7")])), { bar: 0, voice: 0, beat: 0 }, [0]);
    expect(s.tracks[0].bars[0][1]).toHaveLength(2);
    expect(s.tracks[0].bars[0][0]).toHaveLength(2);
  });
  it("a destination voice shorter than the insertion tick is padded up to it", () => {
    const s = songOf([[[[bt(4)], []]]]);
    insertPayload(s, payload(part([bt(2, "1/7")], [bt(4, "2/7")])), { bar: 0, voice: 0, beat: 0 }, [0]);
    const v1 = s.tracks[0].bars[0][1];
    expect(v1).toHaveLength(2);
    expect(v1[0].notes).toEqual([]);
    expect(v1[1].notes[0].f).toBe(7);
  });
  it("gaps inside a payload voice are kept as empty time", () => {
    const s = songOf([[[four()]]]);
    const pl = payload({ ...part([]), voices: [[{ at: 20160, beat: bt(4, "1/7") }]] });
    insertPayload(s, pl, { bar: 0, voice: 0, beat: 0 }, [0]);
    const v = s.tracks[0].bars[0][0];
    expect(v[1].notes).toEqual([]);
    expect(v[2].notes[0].f).toBe(7);
  });
});

describe("multi-measure insert paste", () => {
  const four = (n: string) => [bt(4, n), bt(4), bt(4), bt(4)];
  const src = () => songOf([[[four("1/7")], [four("2/8")]]]);
  const payload = (): Payload => copyPayload(src(), { level: "track-measure", from: { bar: 0, tick: 0 }, to: { bar: 1, tick: 0 }, scope: { kind: "current" } }, [0]);
  const dest = () => songOf([[[four("6/0")], [four("6/1")], [four("6/2")], [four("6/3")]]]);
  it("slices map to the next existing measures, each bar shifting only its own later content", () => {
    const s = dest(), before = [0, 1, 2, 3].map(i => JSON.stringify(s.tracks[0].bars[i]));
    const r = insertPayload(s, payload(), { bar: 1, voice: 0, beat: 0 }, [0]);
    expect(r.ok).toBe(true);
    const b = s.tracks[0].bars;
    expect(b[1][0].map(x => x.notes[0]?.f)).toEqual([1, 7, ...Array(6).fill(undefined)]);
    expect(b[2][0].map(x => x.notes[0]?.f)).toEqual([8, undefined, undefined, undefined, 2, undefined, undefined, undefined]);
    expect(JSON.stringify(b[0])).toBe(before[0]);
    expect(JSON.stringify(b[3])).toBe(before[3]);
    expect(s.bars).toHaveLength(4);
    expect(r.ok && r.caret).toEqual({ bar: 2, voice: 0, beat: 4 });
  });
  it("excess stays in its own bar and is diagnosed against it", () => {
    const s = dest();
    const r = insertPayload(s, payload(), { bar: 1, voice: 0, beat: 0 }, [0]);
    const over = r.diagnostics.filter(d => d.code === "overflow").map(d => d.bar);
    expect(over).toEqual([1, 2]);
    expect(s.tracks[0].bars[3][0]).toHaveLength(4);
  });
  it("too few destination measures fail the whole operation without a mutation", () => {
    const s = dest(), before = JSON.stringify(s);
    const r = insertPayload(s, payload(), { bar: 3, voice: 0, beat: 0 }, [0]);
    expect(r.ok).toBe(false);
    expect(r.diagnostics[0].code).toBe("too-few-measures");
    expect(JSON.stringify(s)).toBe(before);
    expect(s.bars).toHaveLength(4);
  });
  it("the last measure that fits is enough", () => {
    const s = dest();
    expect(insertPayload(s, payload(), { bar: 2, voice: 0, beat: 0 }, [0]).ok).toBe(true);
    expect(s.bars).toHaveLength(4);
  });
  it("a fragment taken across a barline keeps that barline", () => {
    const p = copyPayload(src(), { level: "range", from: { bar: 0, tick: 40320 }, to: { bar: 1, tick: 40320 }, scope: { kind: "current" } }, [0]);
    const s = dest();
    insertPayload(s, p, { bar: 0, voice: 0, beat: 0 }, [0]);
    expect(s.tracks[0].bars[0][0]).toHaveLength(6);
    expect(s.tracks[0].bars[1][0]).toHaveLength(6);
    expect(s.tracks[0].bars[1][0][0].notes[0]?.f).toBe(8);
  });
});

describe("replace paste into a content selection", () => {
  const four = () => [bt(4, "6/0"), bt(4, "5/0"), bt(4, "4/0"), bt(4, "3/0")];
  const pl = (...beats: Beat[]): Payload => {
    let at = 0;
    const placed = beats.map(b => { const x = { at, beat: b }; at += ticks([b]); return x; });
    return { kind: "fragment", span: at, parts: [{ track: { ...newTrack("electric", "x", 1, "#000"), bars: [] }, voices: [placed] }] };
  };
  const sel = (from: number, to: number, bar = 0, toBar = bar): Selection => ({ level: "range", from: { bar, tick: from }, to: { bar: toBar, tick: to }, scope: { kind: "current" } });
  const starts = (v: Beat[]) => { let t = 0; return v.map(b => { const x = t; t += ticks([b]); return x; }); };
  it("a shorter payload leaves empty time, not rests", () => {
    const s = songOf([[[four()]]]);
    const r = replaceWithPayload(s, pl(bt(8, "1/9")), sel(20160, 60480));
    expect(r.ok).toBe(true);
    const v = s.tracks[0].bars[0][0];
    expect(v[0].notes[0].s).toBe(5);
    expect(v[1].notes[0]).toMatchObject({ s: 0, f: 9 });
    expect(v[1].d).toBe(8);
    expect(ticks(v.slice(2, -1))).toBe(30240);
    expect(v.slice(2, -1).every(b => b.notes.length === 0 && b.rest === undefined)).toBe(true);
    expect(starts(v)[v.length - 1]).toBe(60480);
    expect(ticks(v)).toBe(80640);
    expect(r.ok && r.diagnostics).toEqual([]);
  });
  it("a longer payload keeps the excess in the bar and diagnoses it", () => {
    const s = songOf([[[four()], [four()]]]);
    const r = replaceWithPayload(s, pl(bt(4, "1/1"), bt(4, "1/2"), bt(4, "1/3")), sel(20160, 60480));
    const v = s.tracks[0].bars[0][0];
    expect(v.map(b => b.notes[0]?.f)).toEqual([0, 1, 2, 3, 0]);
    expect(v).toHaveLength(5);
    expect(v[4].notes[0].s).toBe(2);
    expect(r.ok && r.diagnostics).toContainEqual(expect.objectContaining({ code: "overflow", bar: 0, track: 0 }));
    expect(s.bars).toHaveLength(2);
    expect(ticks(s.tracks[0].bars[1][0])).toBe(80640);
  });
  it("unselected content keeps its order and position", () => {
    const s = songOf([[[four()]]]);
    replaceWithPayload(s, pl(bt(4, "1/1")), sel(20160, 40320));
    const v = s.tracks[0].bars[0][0];
    expect(v.map(b => b.notes[0]?.s)).toEqual([5, 0, 3, 2]);
  });
  it("never deletes bars or section markers", () => {
    const s = songOf([[[four()], [four()]]]);
    s.bars[1].section = "B";
    const bars = JSON.stringify(s.bars);
    replaceWithPayload(s, pl(bt(4)), sel(0, 80640, 0, 1));
    expect(JSON.stringify(s.bars)).toBe(bars);
    expect(s.tracks[0].bars).toHaveLength(2);
  });
  it("a block payload into a content selection fails and changes nothing", () => {
    const s = songOf([[[four()], [four()]]]), before = JSON.stringify(s);
    const r = replaceWithPayload(s, { kind: "block", bars: [{ ts: [4, 4], key: 0 }], parts: [] }, sel(0, 20160));
    expect(r.ok).toBe(false);
    expect(r.diagnostics[0].code).toBe("incompatible");
    expect(JSON.stringify(s)).toBe(before);
  });
  it("a failing mapping or too few measures changes nothing", () => {
    const s = songOf([[[four()], [four()]]]), before = JSON.stringify(s);
    const p = { ...pl(bt(4)), bounds: [20160, 40320] } as Payload;
    const r = replaceWithPayload(s, p, sel(0, 20160, 1));
    expect(r.ok).toBe(false);
    expect(JSON.stringify(s)).toBe(before);
  });
  it("the caret lands after the pasted payload", () => {
    const s = songOf([[[four()]]]);
    const r = replaceWithPayload(s, pl(bt(4, "1/1"), bt(4, "1/2")), sel(20160, 40320));
    expect(r.ok && r.caret).toEqual({ bar: 0, voice: 0, beat: 3 });
  });
  it("a selection that starts inside a beat splits it and keeps the part before", () => {
    const s = songOf([[[four()]]]);
    replaceWithPayload(s, pl(bt(8, "1/9")), sel(30240, 60480));
    const v = s.tracks[0].bars[0][0];
    expect(starts(v).includes(30240)).toBe(true);
    expect(ticks(v)).toBe(80640);
  });
  it("only the selected voice is replaced when a voice is given", () => {
    const s = songOf([[[four(), four()]]]);
    const p = pl(bt(4, "1/9"));
    if (p.kind === "fragment") p.parts[0].voices = [[], p.parts[0].voices[0]];
    replaceWithPayload(s, p, sel(0, 20160), { voice: 1 });
    expect(s.tracks[0].bars[0][0].map(b => b.notes[0]?.s)).toEqual([5, 4, 3, 2]);
    expect(s.tracks[0].bars[0][1][0].notes[0]).toMatchObject({ s: 0, f: 9 });
    expect(s.tracks[0].bars[0][1]).toHaveLength(4);
  });
});

describe("flow constructs and section boundaries", () => {
  it("selecting bars inside a repeat expands to the whole repeat", () => {
    expect(expandConstruct(demoSong(), 5, 6)).toEqual({ from: 4, to: 7, expanded: true });
    expect(expandConstruct(demoSong(), 7, 7)).toEqual({ from: 4, to: 7, expanded: true });
  });
  it("a selection already covering the construct is unchanged", () => {
    expect(expandConstruct(demoSong(), 4, 7)).toEqual({ from: 4, to: 7, expanded: false });
  });
  it("a selection away from any construct is unchanged", () => {
    expect(expandConstruct(demoSong(), 0, 2)).toEqual({ from: 0, to: 2, expanded: false });
    expect(expandConstruct(demoSong(), 9, 10)).toEqual({ from: 9, to: 10, expanded: false });
  });
  it("alternate endings that follow the repeat are part of it", () => {
    const s = demoSong();
    s.bars[8].ending = [1]; s.bars[9].ending = [2];
    expect(expandConstruct(s, 6, 7)).toEqual({ from: 4, to: 9, expanded: true });
    expect(expandConstruct(s, 9, 9)).toEqual({ from: 4, to: 9, expanded: true });
  });
  it("a repeat without an explicit start begins at its section start", () => {
    const s = demoSong();
    delete s.bars[4].repeatStart;
    expect(expandConstruct(s, 6, 6)).toEqual({ from: 4, to: 7, expanded: true });
  });
  it("a selection that touches the construct from outside grows to include it and anything it then meets", () => {
    const s = demoSong();
    s.bars[2].repeatStart = true; s.bars[3].repeatEnd = 2;
    expect(expandConstruct(s, 3, 5)).toEqual({ from: 2, to: 7, expanded: true });
  });
  it("crossesSection is true when a section begins after the first selected bar", () => {
    expect(crossesSection(demoSong(), 2, 5)).toBe(true);
    expect(crossesSection(demoSong(), 4, 7)).toBe(false);
    expect(crossesSection(demoSong(), 0, 3)).toBe(false);
    expect(crossesSection(demoSong(), 4, 8)).toBe(true);
  });
});

describe("structural measure blocks", () => {
  const bars = (base: number) => [0, 1, 2, 3].map(i => [[bt(4, `6/${base + i}`), bt(4), bt(4), bt(4)]]);
  const two = () => songOf([bars(0), bars(10)]);
  const block = (song = two(), a = 1, z = 1) => copyPayload(song, selectStructuralMeasure(a, z, { kind: "all" }), [0, 1]);
  const f = (s: ReturnType<typeof two>, t: number, bar: number) => s.tracks[t].bars[bar][0][0]?.notes[0]?.f;
  it("a block inserts after the target and shifts later measures in every track", () => {
    const s = two();
    const r = insertBlock(s, block(), 2);
    expect(r.ok).toBe(true);
    expect(s.bars).toHaveLength(5);
    expect(s.tracks.every(t => t.bars.length === 5)).toBe(true);
    expect([f(s, 0, 2), f(s, 0, 3), f(s, 0, 4)]).toEqual([2, 1, 3]);
  });
  it("copied content appears in every track of the group", () => {
    const s = two();
    insertBlock(s, block(), 2);
    expect([f(s, 0, 3), f(s, 1, 3)]).toEqual([1, 11]);
  });
  it("a block never crosses a section boundary and a failed duplicate changes nothing", () => {
    const s = two();
    s.bars[0].section = "Intro"; s.bars[2].section = "Strofa";
    const before = JSON.stringify(s);
    const r = duplicateBlock(s, 1, 3);
    expect(r.ok).toBe(false);
    expect(r.diagnostics[0].code).toBe("crosses-section");
    expect(JSON.stringify(s)).toBe(before);
  });
  it("copied bars get new identities: no link, no section name", () => {
    const s = two();
    s.bars[1].section = "B"; s.bars[1].link = "L1"; s.bars[3].section = "C"; s.bars[3].link = "L1";
    const r = duplicateBlock(s, 1, 2);
    expect(r.ok).toBe(true);
    const copy = s.bars[3];
    expect(copy.section).toBeUndefined();
    expect(copy.link).toBeUndefined();
    expect(s.bars[1].link).toBe("L1");
  });
  it("a link to an external entity is omitted and diagnosed", () => {
    const s = two();
    s.bars[1].section = "B"; s.bars[1].link = "L1"; s.bars[3].section = "C"; s.bars[3].link = "L1";
    const r = duplicateBlock(s, 1, 2);
    expect(r.ok && r.diagnostics).toContainEqual(expect.objectContaining({ code: "link-omitted" }));
  });
  it("the entry tempo of a section is not copied into the middle", () => {
    const s = two();
    s.bars[1].section = "B"; s.bars[1].tempo = 90; s.bars[2].tempo = 100;
    duplicateBlock(s, 1, 2);
    expect(s.bars[3].tempo).toBeUndefined();
    expect(s.bars[4].tempo).toBe(100);
    expect(s.bars[2].tempo).toBe(100);
  });
  it("a tempo change inside the block is ordinary content and is copied", () => {
    const s = two();
    s.bars[2].tempo = 100;
    duplicateBlock(s, 1, 2);
    expect(s.bars[4].tempo).toBe(100);
  });
  it("duplicating inside a repeat expands to the whole construct", () => {
    const s = two();
    s.bars[0].repeatStart = true; s.bars[2].repeatEnd = 2;
    const r = duplicateBlock(s, 1, 1);
    expect(r.ok).toBe(true);
    expect(s.bars).toHaveLength(7);
    expect(r.ok && r.diagnostics.map(d => d.code)).toContain("construct-expanded");
    expect(s.bars[3].repeatStart).toBe(true);
    expect(s.bars[5].repeatEnd).toBe(2);
    expect(s.bars[2].repeatEnd).toBe(2);
  });
  it("one structural block carries one track when the destination has several: the other tracks get empty measures", () => {
    const s = two(), p = copyPayload(s, selectStructuralMeasure(1, 1, { kind: "current" }), [0]);
    const r = insertBlock(s, p, 2, { current: 1 });
    expect(r.ok).toBe(true);
    expect(f(s, 1, 3)).toBe(1);
    expect(f(s, 0, 3)).toBeUndefined();
    expect(s.tracks[0].bars[3]).toEqual([[]]);
  });
  it("a payload of several parts that does not match the track count fails without a mutation", () => {
    const s = two(), p = block();
    s.tracks.pop();
    const before = JSON.stringify(s);
    const r = insertBlock(s, p, 1);
    expect(r.ok).toBe(false);
    expect(r.diagnostics[0].code).toBe("track-count-mismatch");
    expect(JSON.stringify(s)).toBe(before);
  });
  it("copying every note of a complete measure does not produce a block", () => {
    const s = two();
    const p = copyPayload(s, { level: "range", from: { bar: 1, tick: 0 }, to: { bar: 1, tick: 80640 }, scope: { kind: "all" } }, [0, 1]);
    expect(p.kind).toBe("fragment");
    const r = insertBlock(s, p, 2);
    expect(r.ok).toBe(false);
    expect(s.bars).toHaveLength(4);
  });
  it("after must be a measure of the song", () => {
    const s = two();
    expect(insertBlock(s, block(), -1).ok).toBe(false);
    expect(insertBlock(s, block(), 4).ok).toBe(false);
    expect(s.bars).toHaveLength(4);
  });
});
