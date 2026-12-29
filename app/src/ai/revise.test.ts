import { describe, expect, it } from "vitest";
import { emptySong, newTrack, Song } from "../model";
import { newConversation } from "./conversation";
import { auditionSource } from "./audition";
import { buildPreview, resultOf } from "./preview";
import { Candidate, NoteSpec, Op } from "./proposal";
import { layerRevision } from "./revise";
import { openComposer, includeFrom } from "./composer";
import { requestProposals } from "./flow";
import { vi } from "vitest";

const song = (): Song => {
  const s = emptySong(); s.tracks = [newTrack("electric", "Chitarra", 8, "#000"), newTrack("drums", "Batteria", 8, "#000")];
  while (s.bars.length < 8) s.bars.push({ ts: [4, 4], key: 0 });
  s.bars.length = 8; return s;
};
const q = (p: number): NoteSpec => ({ d: 4, pitches: [p] });
const four = (p: number) => [q(p), q(p), q(p), q(p)];
const add: Op = { op: "addTrack", id: "b", kind: "bass", name: "Basso" };
const first: Candidate = { name: "Basso", ops: [add, { op: "setBars", track: "b", from: 2, to: 3, bars: [four(40), four(38)] }, { op: "setBars", track: "T1", from: 4, to: 5, bars: [four(64), four(64)] }] };
const refs1 = { T1: 0, T2: 1 };
const preview = () => buildPreview(song(), first, refs1, "Basso");
const pitch = (s: Song, t: number, b: number) => s.tracks[t].bars[b][0][0].notes[0].f;

describe("layerRevision", () => {
  it("a revision of an added track keeps the first proposal and replaces only what it rewrites", () => {
    const p = preview();
    const n: Candidate = { name: "Più semplice", ops: [{ op: "setBars", track: "T3", from: 3, to: 3, bars: [four(36)] }] };
    const l = layerRevision(p, n, { T1: 0, T2: 1, T3: 2 }, song());
    const r = buildPreview(song(), l.candidate, l.refs, "Più semplice", p.id), res = resultOf(r, r.changes.map(c => c.id));
    expect(res.tracks).toHaveLength(3);
    expect(pitch(res, 2, 2)).toBe(pitch(resultOf(p, p.changes.map(c => c.id)), 2, 2)); // la battuta 3 resta quella della prima proposta
    expect(pitch(res, 2, 3)).not.toBe(pitch(resultOf(p, p.changes.map(c => c.id)), 2, 3)); // la battuta 4 è la nuova
    expect(pitch(res, 0, 4)).toBe(pitch(resultOf(p, p.changes.map(c => c.id)), 0, 4)); // la chitarra della prima proposta resta
  });
  it("what the revision rewrites replaces the same bars of the first proposal, in the middle of a range too", () => {
    const p = preview();
    const n: Candidate = { name: "x", ops: [{ op: "setBars", track: "T1", from: 5, to: 5, bars: [four(60)] }] };
    const l = layerRevision(p, n, { T1: 0, T2: 1, T3: 2 }, song());
    const guitar = l.candidate.ops.filter((o): o is Extract<Op, { op: "setBars" }> => o.op === "setBars" && l.refs[o.track] === 0);
    expect(guitar.map(o => [o.from, o.to])).toEqual([[4, 4], [5, 5]]);
    const r = buildPreview(song(), l.candidate, l.refs, "x"), res = resultOf(r, r.changes.map(c => c.id));
    expect(pitch(res, 0, 4)).not.toBe(pitch(res, 0, 5));
  });
  it("a revision written for an original track and an unrelated range just adds to the first proposal", () => {
    const p = preview();
    const n: Candidate = { name: "x", ops: [{ op: "setBars", track: "T2", from: 0, to: 0, bars: [four(36)] }] };
    const l = layerRevision(p, n, { T1: 0, T2: 1, T3: 2 }, song());
    expect(l.candidate.ops).toHaveLength(first.ops.length + 1);
    expect(l.candidate.name).toBe("x");
  });
  it("a track added by the revision does not collide with the one added before", () => {
    const p = preview();
    const n: Candidate = { name: "x", ops: [add, { op: "setBars", track: "b", from: 0, to: 0, bars: [four(30)] }] };
    const l = layerRevision(p, n, { T1: 0, T2: 1, T3: 2 }, song());
    const ids = l.candidate.ops.filter(o => o.op === "addTrack").map(o => (o as Extract<Op, { op: "addTrack" }>).id);
    expect(new Set(ids).size).toBe(2);
    const r = buildPreview(song(), l.candidate, l.refs, "x"), res = resultOf(r, r.changes.map(c => c.id));
    expect(res.tracks).toHaveLength(4);
    expect(pitch(res, 3, 0)).toBeDefined();
    expect(pitch(res, 2, 2)).toBeDefined();
  });
  it("a clear on the same bars removes the first proposal's writes there", () => {
    const p = preview();
    const n: Candidate = { name: "x", ops: [{ op: "clearBars", track: "T3", from: 2, to: 3 }] };
    const l = layerRevision(p, n, { T1: 0, T2: 1, T3: 2 }, song());
    expect(l.candidate.ops.filter(o => o.op === "setBars" && o.track.includes("b"))).toEqual([]);
  });
  it("does not change its inputs", () => {
    const p = preview(), before = JSON.stringify(p), n: Candidate = { name: "x", ops: [{ op: "setBars", track: "T3", from: 2, to: 2, bars: [four(36)] }] }, nb = JSON.stringify(n);
    layerRevision(p, n, { T1: 0, T2: 1, T3: 2 }, song());
    expect(JSON.stringify(p)).toBe(before); expect(JSON.stringify(n)).toBe(nb);
  });
});

describe("includeFrom", () => {
  it("adds the tracks to the scope and the target once, and counts them", () => {
    const st = openComposer(newConversation(song()), song(), { bar: 3, anchor: 2, section: { from: 0, to: 7 } }, []);
    const a = includeFrom(st, 2, 1), b = includeFrom(a, 2, 1);
    expect(a.scope.tracks).toEqual([0, 1, 2]);
    expect(a.target.tracks).toContain(2);
    expect(a.trackCount).toBe(3);
    expect(b).toEqual(a);
  });
});

describe("a revision through the flow", () => {
  const dest = { id: "main", label: "Modello", host: "localhost:1", local: true };
  const config = { id: "main", kind: "local" as const, label: "Modello", baseUrl: "http://localhost:1", model: "m" };
  const pos = { bar: 3, anchor: 2, section: { from: 0, to: 7 } };
  it("T3 exists in the version being revised, and the new proposal sits on the original song", async () => {
    const conv0 = newConversation(song());
    const p = preview();
    const conv = { ...conv0, previews: [p] };
    const seen = auditionSource(song(), p, p.changes.map(c => c.id), "preview");
    let st = openComposer(conv, seen, pos, [dest]);
    st = includeFrom({ ...st, instruction: "più semplice" }, 2, 1);
    expect(st.scope.tracks).toContain(2);
    const send = vi.fn().mockResolvedValue({ candidates: [{ name: "Più semplice", ops: [{ op: "setBars", track: "T3", from: 3, to: 3, bars: [four(36)] }] }] });
    const r = await requestProposals({ conv, state: st, song: song(), contextSong: seen, presets: [], profile: undefined, connector: config, send, reviseOf: p.id });
    expect(r.diagnostics).toEqual([]);
    expect(r.previews).toHaveLength(1);
    expect(r.previews[0].revises).toBe(p.id);
    expect(r.previews[0].base.tracks).toHaveLength(2);
    const res = resultOf(r.previews[0], r.previews[0].changes.map(c => c.id));
    expect(res.tracks).toHaveLength(3);
    expect(pitch(res, 0, 4)).toBe(pitch(resultOf(p, p.changes.map(c => c.id)), 0, 4));
  });
});
