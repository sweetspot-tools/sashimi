import { describe, expect, it, vi } from "vitest";
import { emptySong, newTrack, Song } from "../model";
import { Piece, assemble, sections } from "../sections";
import { openComposer, setMode, summary, compose, setTime, toggleTrack, requestNewTrack } from "./composer";
import { newConversation } from "./conversation";
import { Op } from "./proposal";
import { affectedOccurrences, applyStructure, splitUnsupported, structureShape } from "./structure";
import { buildPreview, resultOf } from "./preview";
import { parseResponse, validate } from "./proposal";
import { apply, plan } from "./apply";
import { Position } from "./scope";

/** Tre sezioni: A (0-1, collegata), B (2-3), A di nuovo (4-5, collegata), più una C (6-7) con una nota distinta in ogni battuta. */
const song = (): Song => {
  const s = emptySong(); s.tracks = [newTrack("electric", "Chitarra", 8, "#000"), newTrack("bass", "Basso", 8, "#000")];
  while (s.bars.length < 8) s.bars.push({ ts: [4, 4], key: 0 });
  s.bars.length = 8;
  s.bars[0].section = "A"; s.bars[0].link = "L";
  s.bars[2].section = "B";
  s.bars[4].section = "A"; s.bars[4].link = "L";
  s.bars[6].section = "C";
  for (let i = 0; i < 8; i++) s.tracks[0].bars[i] = [[{ d: 1, notes: [{ s: 0, f: i % 3 === 0 && (i < 2 || (i > 3 && i < 6)) ? 0 : i }] }]];
  s.bars.forEach((b, i) => { b.id = `b${i}`; });
  s.tracks.forEach((t, i) => { t.id = `t${i}`; });
  return s;
};
const move = (from: number, to: number): Extract<Op, { op: "moveSection" }> => ({ op: "moveSection", from, to });
const names = (s: Song) => sections(s).map(x => x.name);
const pos: Position = { bar: 2, anchor: null, section: { from: 2, to: 3 } };
const dest = { id: "main", label: "Modello", host: "localhost", local: true };

describe("affectedOccurrences", () => {
  it("move of a linked section lists every occurrence", () => {
    const s = song();
    expect(affectedOccurrences(s, move(0, 2))).toEqual([{ link: "L", name: "A", from: 0, to: 1 }, { link: "L", name: "A", from: 4, to: 5 }]);
    expect(affectedOccurrences(s, move(2, 0))).toEqual([{ link: "L", name: "A", from: 0, to: 1 }, { link: "L", name: "A", from: 4, to: 5 }]);
  });
  it("a section that is not linked lists only itself", () => {
    expect(affectedOccurrences(song(), move(1, 3))).toEqual([{ name: "B", from: 2, to: 3 }]);
  });
  it("a section that does not exist lists nothing", () => {
    expect(affectedOccurrences(song(), move(9, 0))).toEqual([]);
  });
  it("the occurrence of the section being moved comes first in song order", () => {
    const r = affectedOccurrences(song(), move(2, 0));
    expect(r.map(x => x.from)).toEqual([0, 4]);
  });
});

describe("applyStructure", () => {
  it("applyStructure result equals the editor's moveSection", () => {
    const base = song(), expected = structuredClone(base);
    const list: Piece[] = [...sections(expected)], [x] = list.splice(1, 1); list.splice(3 - 1, 0, x); // sposta B dopo la seconda A, come state.moveSection(1, 3)
    assemble(expected, list);
    const got = applyStructure(base, [move(1, 3)]);
    expect(got).toEqual(expected);
    expect(names(got)).toEqual(["A", "A", "B", "C"]);
  });
  it("does not touch the song it was given", () => {
    const base = song(), before = structuredClone(base);
    applyStructure(base, [move(0, 3)]);
    expect(base).toEqual(before);
  });
  it("later moves see the arrangement the earlier ones made", () => {
    const got = applyStructure(song(), [move(3, 0), move(1, 4)]);
    const step = applyStructure(applyStructure(song(), [move(3, 0)]), [move(1, 4)]);
    expect(got).toEqual(step);
    expect(names(got)[0]).toBe("C");
  });
  it("bars and every track move together", () => {
    const got = applyStructure(song(), [move(3, 0)]);
    expect(got.bars.map(b => b.id)).toEqual(["b6", "b7", "b0", "b1", "b2", "b3", "b4", "b5"]);
    expect(got.tracks[0].bars).toHaveLength(8);
    expect(got.tracks[0].bars[0]).toEqual(song().tracks[0].bars[6]);
  });
  it("operations that are not section moves are ignored", () => {
    const base = song();
    expect(applyStructure(base, [{ op: "clearBars", track: "T1", from: 0, to: 3 }])).toEqual(base);
    expect(applyStructure(base, [])).toEqual(base);
  });
  it("a move that does not exist leaves the song as it is", () => {
    expect(applyStructure(song(), [move(9, 0)])).toEqual(song());
  });
  it("a move to the same place changes nothing", () => {
    expect(applyStructure(song(), [move(1, 1), move(1, 2)])).toEqual(song());
  });
  it("the shape names the sections, their links and lengths", () => {
    expect(structureShape(song())).toBe("A|L|2;B||2;A|L|2;C||2");
  });
});

describe("a section move flows through preview, plan and apply", () => {
  const target = { range: { from: 0, to: -1 }, tracks: [] as number[] };
  const refs = { T1: 0, T2: 1 };
  const preview = () => buildPreview(song(), { name: "Più energia prima", ops: [move(3, 0)] }, refs, "Più energia prima");
  it("the proposal validates only in whole-song mode and no content op passes the empty target", () => {
    const c = parseResponse({ candidates: [{ name: "x", ops: [{ op: "moveSection", from: 3, to: 0 }, { op: "setBars", track: "T1", from: 0, to: 0, bars: [[{ d: 4, pitches: [40] }, { d: 4, pitches: [40] }, { d: 4, pitches: [40] }, { d: 4, pitches: [40] }]] }] }] }).candidates[0];
    const v = validate(c, song(), target, refs, { mode: "wholeSong" });
    expect(v.ok.map(o => o.op)).toEqual(["moveSection"]);
    expect(v.diagnostics.map(d => d.code)).toEqual(["scope"]);
    expect(validate(c, song(), target, refs, { mode: "arrange" }).ok).toEqual([]);
  });
  it("the preview result has the sections in the new order", () => {
    const p = preview();
    expect(p.changes.map(c => c.label)).toEqual(["Sposta «C» (sezione 4) prima della sezione 1"]);
    expect(names(resultOf(p, p.changes.map(c => c.id)))).toEqual(["C", "A", "B", "A"]);
    expect(names(resultOf(p, []))).toEqual(["A", "B", "A", "C"]);
  });
  it("plan reports every linked occurrence of a moved linked section", () => {
    const p = buildPreview(song(), { name: "x", ops: [move(0, 2)] }, refs, "x");
    const pl = plan(p, p.changes.map(c => c.id), song());
    expect(pl.conflicts).toEqual([]);
    expect(names(pl.result)).toEqual(["B", "A", "A", "C"]);
  });
  it("apply moves the sections in one edit and leaves the rest of the song alone", () => {
    const p = preview(), now = song();
    const port = { snapshotNow: () => structuredClone(now), edit: vi.fn((_l: string, fn: (s: Song) => void) => { fn(now); return { ok: true }; }) };
    expect(apply(p, p.changes.map(c => c.id), port, { expansions: false })).toEqual({ applied: true });
    expect(port.edit).toHaveBeenCalledTimes(1);
    expect(names(now)).toEqual(["C", "A", "B", "A"]);
    expect(now.tracks).toHaveLength(2);
  });
  it("a song whose sections changed since the preview is a conflict, not a blind move", () => {
    const p = preview(), now = song();
    now.bars[3].section = "B2"; // una sezione in più
    const port = { snapshotNow: () => structuredClone(now), edit: vi.fn() };
    const out = apply(p, p.changes.map(c => c.id), port, { expansions: false });
    expect(out).toMatchObject({ applied: false, reason: "conflict", conflicts: [{ kind: "structure" }] });
    expect(port.edit).not.toHaveBeenCalled();
  });
  it("moving a linked section is not an expansion: the other occurrences keep their place", () => {
    const p = buildPreview(song(), { name: "x", ops: [move(0, 2)] }, refs, "x"), now = song();
    const port = { snapshotNow: () => structuredClone(now), edit: vi.fn((_l: string, fn: (s: Song) => void) => { fn(now); return { ok: true }; }) };
    expect(apply(p, p.changes.map(c => c.id), port, { expansions: false }).applied).toBe(true);
    expect(sections(now).filter(x => x.name === "A")).toHaveLength(2);
  });
  it("nothing picked applies nothing", () => {
    const p = preview();
    expect(apply(p, [], { snapshotNow: () => song(), edit: vi.fn() }, { expansions: false })).toMatchObject({ applied: false, reason: "rejected" });
  });
});

describe("unsupported structural operations", () => {
  it("unsupported structural op is a discussion item not a proposal", () => {
    const raw = { candidates: [{ name: "Riordina", explanation: "Dividerei il ritornello in due", ops: [{ op: "splitSection", at: 3 }, { op: "moveSection", from: 3, to: 0 }, { op: "renameSection", name: "x" }] }] };
    const before = JSON.stringify(raw);
    const s = splitUnsupported(raw);
    expect(JSON.stringify(raw)).toBe(before);
    expect(s.discussion).toEqual([
      { op: 0, code: "dependency", message: expect.stringContaining("splitSection"), candidate: 0 },
      { op: 2, code: "dependency", message: expect.stringContaining("renameSection"), candidate: 0 },
    ]);
    const parsed = parseResponse(s.raw);
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.candidates[0].ops).toEqual([move(3, 0)]);
    expect(parsed.candidates[0].explanation).toBe("Dividerei il ritornello in due");
  });
  it("a candidate with only unsupported ops keeps its explanation and has nothing to apply", () => {
    const s = splitUnsupported({ candidates: [{ name: "Idea", explanation: "Aggiungerei un ponte", ops: [{ op: "insertSection" }] }] });
    const parsed = parseResponse(s.raw);
    expect(parsed.candidates).toEqual([{ name: "Idea", explanation: "Aggiungerei un ponte", ops: [] }]);
    expect(s.discussion).toHaveLength(1);
  });
  it("supported operations and malformed ones pass through untouched for the strict parser to judge", () => {
    const raw = { candidates: [{ name: "x", ops: [{ op: "setBars" }, "text", null, { nope: 1 }] }, 4] };
    expect(splitUnsupported(raw)).toEqual({ raw, discussion: [] });
    expect(splitUnsupported("junk")).toEqual({ raw: "junk", discussion: [] });
    expect(splitUnsupported({ candidates: "x" })).toEqual({ raw: { candidates: "x" }, discussion: [] });
  });
  it("the names are shown as plain text and cut", () => {
    const s = splitUnsupported({ candidates: [{ name: "x", ops: [{ op: "x".repeat(200) }] }] });
    expect(s.discussion[0].message.length).toBeLessThan(250);
  });
});

describe("whole-song request", () => {
  const open = (opts = {}) => openComposer(newConversation(song()), song(), pos, [dest], opts);
  it("whole song review requests send whole song read scope and an empty edit target for content ops", () => {
    const s = open({ mode: "wholeSong" });
    expect(s.mode).toBe("wholeSong");
    expect(s.scope.time).toBe("song");
    expect(s.scope.read).toEqual({ from: 0, to: 7 });
    expect(s.target.tracks).toEqual([]);
    expect(s.target.range.to).toBeLessThan(s.target.range.from);
    const req = compose(s, song(), [], undefined);
    expect(req.mode).toBe("wholeSong");
    expect(req.context.target.tracks).toEqual([]);
    expect(req.context.target.newTrack).toBeUndefined();
    expect(req.context.bars).toHaveLength(8);
  });
  it("the summary can be sent without choosing tracks and says what may change", () => {
    const sum = summary(open({ mode: "wholeSong" }), song());
    expect(sum.canSend).toBe(true);
    expect(sum.lines.find(l => l.startsWith("Bersaglio:"))).toBe("Bersaglio: solo l'ordine delle sezioni");
    expect(sum.lines.find(l => l.startsWith("Lettura:"))).toMatch(/Intero brano, battute 1-8/);
  });
  it("switching to whole-song and back restores the earlier choices", () => {
    const first = open(), whole = setMode(first, "wholeSong", song());
    expect(whole.target.tracks).toEqual([]);
    expect(whole.scope.read).toEqual({ from: 0, to: 7 });
    const back = setMode(whole, "correct", song());
    expect(back.scope).toEqual(first.scope);
    expect(back.target).toEqual(first.target);
    expect(back.mode).toBe("correct");
    expect(back.before).toBeUndefined();
  });
  it("changing the time choice in whole-song mode still reads and edits only what the mode allows", () => {
    const s = setTime(open({ mode: "wholeSong" }), "section", song(), pos, "read");
    expect(s.target.tracks).toEqual([]);
  });
  it("in whole-song mode the time choice stays the whole song and tracks stay unchangeable", () => {
    const w = open({ mode: "wholeSong" });
    expect(setTime(w, "measure", song(), pos, "read")).toEqual(w);
    expect(setTime(w, "measure", song(), pos, "target")).toEqual(w);
    const t = toggleTrack(toggleTrack(w, 0), 0);
    expect(t.target.tracks).toEqual([]);
    expect(toggleTrack(w, 0).target.tracks).toEqual([]);
    expect(toggleTrack(w, 0).scope.tracks).not.toEqual(w.scope.tracks);
    expect(requestNewTrack(w, "bass", "Basso", { from: 0, to: 1 })).toEqual(w);
  });
  it("going from whole-song to whole-song keeps the saved choices", () => {
    const first = open(), once = setMode(first, "wholeSong", song()), twice = setMode(once, "wholeSong", song());
    expect(setMode(twice, "arrange", song()).target).toEqual(first.target);
  });
  it("a preset cannot be chosen in whole-song mode", () => {
    const s = setMode({ ...open(), preset: "P", presetMode: "arrange" }, "wholeSong", song());
    expect(s.preset).toBeUndefined();
  });
});
