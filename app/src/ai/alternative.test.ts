import { describe, expect, it } from "vitest";
import { Song, emptySong, ensureIds, newTrack } from "../model";
import { ExperimentsPort, Parent, acceptedLabels, missingDependencies, savedBase, saveAsAlternative, movedSince, scopeOf, unavailablePort } from "./alternative";
import { buildPreview, Preview } from "./preview";
import { Candidate, NoteSpec, Op } from "./proposal";

const q = (...pitches: number[]): NoteSpec => ({ d: 4, pitches });
const bar = (p: number): NoteSpec[] => [q(p), q(p), q(p), q(p)];
const song = (): Song => { const s = emptySong(); s.tracks = [newTrack("electric", "Chitarra", 8, "#000"), newTrack("drums", "Batteria", 8, "#000")]; ensureIds(s); return s; };
const BASE = song();
const refs = { T1: 0, T2: 1 };
const add: Op = { op: "addTrack", id: "bass1", kind: "bass", name: "Basso" };
const bass: Op = { op: "setBars", track: "bass1", from: 2, to: 3, bars: [bar(40), bar(38)] };
const chords: Op = { op: "setBars", track: "T1", from: 4, to: 5, bars: [bar(64), bar(67)] };
const make = (name: string, ops: Op[], revises?: string): Preview => buildPreview(structuredClone(BASE), { name, ops } as Candidate, refs, name, revises);
const complete = () => make("Arrangiamento completo", [add, bass, chords]);
const ids = (p: Preview, re: RegExp) => p.changes.filter(c => re.test(c.label)).map(c => c.id);

function port() {
  const calls: { g: string | null; scope: unknown; name: string; base?: string; result: Song; previewBase?: Song }[] = [];
  const groups: ReturnType<ExperimentsPort["groups"]> = [];
  let n = 0;
  const o: ExperimentsPort & { calls: typeof calls; groups_: typeof groups } = {
    calls, groups_: groups,
    groups: () => groups,
    save(g, scope, result, name, base, previewBase) {
      calls.push({ g, scope, name, base, result, previewBase });
      const label = String.fromCharCode(65 + n++);
      if (g === null) groups.push({ id: `g${groups.length + 1}`, scope: (scope as { range: { from: number; to: number } }).range, tracks: (scope as { tracks: number[] }).tracks, alternatives: [{ label, name }] });
      else groups.find(x => x.id === g)!.alternatives.push({ label, name });
      return { label };
    },
  };
  return o;
}

describe("save as alternative", () => {
  it("two saved previews become two named alternatives", () => {
    const pt = port(), a = make("Basso essenziale", [add, bass]), b = make("Basso più semplice", [add, bass]);
    const r1 = saveAsAlternative(a, a.changes.map(c => c.id), pt, null, []), r2 = saveAsAlternative(b, b.changes.map(c => c.id), pt, null, []);
    expect(r1).toMatchObject({ label: "A" });
    expect(r2).toMatchObject({ label: "B" });
    expect(pt.calls.map(c => c.name)).toEqual(["Basso essenziale", "Basso più semplice"]);
  });
  it("original based proposal is not saved as consolidation: it opens a new group over a confirmed scope", () => {
    const pt = port(), p = complete();
    saveAsAlternative(p, p.changes.map(c => c.id), pt, null, []);
    expect(pt.calls).toHaveLength(1);
    expect(pt.calls[0].g).toBeNull();
    expect(pt.calls[0].base).toBeUndefined();
    expect(pt.calls[0].scope).toEqual({ range: { from: 2, to: 5 }, tracks: [0, 2] });
  });
  it("saves the result of the picked changes only", () => {
    const pt = port(), p = complete();
    saveAsAlternative(p, ids(p, /Note su «Basso/), pt, null, []);
    expect(pt.calls[0].result.tracks).toHaveLength(3);
    expect(pt.calls[0].result.tracks[0]).toEqual(p.base.tracks[0]);
  });
  it("scope covers exactly the picked changes", () => {
    const p = complete();
    expect(scopeOf(p, ids(p, /Note su «Basso/))).toEqual({ range: { from: 2, to: 3 }, tracks: [2] });
    expect(scopeOf(p, ids(p, /«Chitarra»/))).toEqual({ range: { from: 4, to: 5 }, tracks: [0] });
  });
  it("a section move or nothing at all has no scope", () => {
    expect(() => scopeOf(make("x", [{ op: "moveSection", from: 0, to: 2 }]), ["c1"])).toThrow(/sezioni/);
    expect(() => scopeOf(complete(), [])).toThrow(/Nessun/);
  });
  it("the proposal name is the alternative name", () => {
    const pt = port(), p = make("Basso essenziale", [add, bass]);
    saveAsAlternative(p, ["c2"], pt, null, []);
    expect(pt.groups_[0].alternatives[0].name).toBe("Basso essenziale");
  });
});

describe("lineage and dependencies", () => {
  it("bass only save then revision uses only accepted changes as base", () => {
    const a = complete(), picked = ids(a, /Note su «Basso/);
    const base = savedBase(a, picked);
    expect(base.tracks[0]).toEqual(a.base.tracks[0]);
    expect(base.tracks).toHaveLength(3);
    expect(acceptedLabels(a, picked)).toEqual(["Nuova traccia «Basso»", "Note su «Basso», battute 3-4"]);
  });
  it("revising the complete preview against the bass-only parent reports the omitted chords", () => {
    const a = complete(), parent = acceptedLabels(a, ids(a, /Note su «Basso/));
    const b = make("Più semplice", [add, bass, chords], a.id);
    const miss = missingDependencies(b, parent, [a, b]);
    expect(miss.map(c => c.label)).toEqual(["Note su «Chitarra», battute 5-6"]);
    const pt = port();
    pt.groups_.push({ id: "g1", scope: { from: 2, to: 5 }, tracks: [0, 2], alternatives: [{ label: "A" }] });
    const par: Parent = { group: "g1", alt: "A", accepted: parent, previews: [a, b] };
    const r = saveAsAlternative(b, b.changes.map(c => c.id), pt, par, []);
    expect(r).toEqual({ needs: miss });
    expect(pt.calls).toEqual([]);
  });
  it("approved dependencies are saved", () => {
    const a = complete(), parent = acceptedLabels(a, ids(a, /Note su «Basso/)), b = make("Più semplice", [add, bass, chords], a.id);
    const pt = port();
    pt.groups_.push({ id: "g1", scope: { from: 2, to: 5 }, tracks: [0, 2], alternatives: [{ label: "A" }] });
    const par: Parent = { group: "g1", alt: "A", accepted: parent, previews: [a, b] };
    const need = missingDependencies(b, parent, [a, b]).map(c => c.id);
    const r = saveAsAlternative(b, b.changes.map(c => c.id), pt, par, need);
    expect(r).toMatchObject({ label: "A" });
    expect(pt.calls[0]).toMatchObject({ g: "g1", base: "A", name: "Più semplice" });
    expect((r as { accepted: string[] }).accepted).toContain("Note su «Chitarra», battute 5-6");
  });
  it("a dependency the musician left out of the picked changes is not asked about", () => {
    const a = complete(), parent = acceptedLabels(a, ids(a, /Note su «Basso/)), b = make("Più semplice", [add, bass, chords], a.id);
    const pt = port();
    pt.groups_.push({ id: "g1", scope: { from: 2, to: 5 }, tracks: [0, 2], alternatives: [{ label: "A" }] });
    expect(saveAsAlternative(b, ids(b, /Basso/), pt, { group: "g1", alt: "A", accepted: parent, previews: [a, b] }, [])).toMatchObject({ label: "A" });
  });
  it("changes the revision introduces itself are not dependencies", () => {
    const a = make("A", [add, bass]), b = make("B", [add, bass, chords], a.id);
    expect(missingDependencies(b, acceptedLabels(a, a.changes.map(c => c.id)), [a, b])).toEqual([]);
  });
  it("a preview without lineage has no dependencies, and neither does one whose ancestors are unknown", () => {
    const a = complete();
    expect(missingDependencies(a, [])).toEqual([]);
    expect(missingDependencies(make("x", [add, bass], "gone"), [], [])).toEqual([]);
  });
  it("lineage reaches grandparents and survives a cycle", () => {
    const a = complete(), b = make("B", [chords], a.id), c = make("C", [chords], b.id);
    expect(missingDependencies(c, [], [a, b, c]).map(x => x.label)).toEqual(["Note su «Chitarra», battute 5-6"]);
    const x = { ...a, revises: c.id };
    expect(() => missingDependencies(c, [], [x, b, c])).not.toThrow();
  });
  it("a revision in the same group saves with the earlier alternative as its base", () => {
    const a = make("A", [add, bass]), pt = port();
    const r1 = saveAsAlternative(a, a.changes.map(c => c.id), pt, null, []) as { label: string; accepted: string[] };
    const b = make("A semplificata", [add, bass], a.id);
    const r2 = saveAsAlternative(b, b.changes.map(c => c.id), pt, { group: "g1", alt: r1.label, accepted: r1.accepted, previews: [a, b] }, []);
    expect(r2).toMatchObject({ label: "B" });
    expect(pt.calls[1]).toMatchObject({ g: "g1", base: "A" });
    expect(pt.groups_).toHaveLength(1);
  });
  it("a revision that needs a wider scope asks for the expansion first", () => {
    const a = make("A", [add, bass]), pt = port();
    saveAsAlternative(a, a.changes.map(c => c.id), pt, null, []);
    const b = make("B", [add, bass, chords], a.id), par: Parent = { group: "g1", alt: "A", accepted: acceptedLabels(a, a.changes.map(c => c.id)), previews: [a, b] };
    const need = missingDependencies(b, par.accepted, [a, b]).map(c => c.id);
    const r = saveAsAlternative(b, b.changes.map(c => c.id), pt, par, need);
    expect(r).toEqual({ expand: { range: { from: 2, to: 5 }, tracks: [0, 2] } });
    expect(pt.calls).toHaveLength(1);
    expect(saveAsAlternative(b, b.changes.map(c => c.id), pt, par, need, true)).toMatchObject({ label: "B" });
  });
  it("expansion is asked for bars past the group end and for tracks it does not have, separately", () => {
    const pt = port(), group = { id: "g1", scope: { from: 2, to: 5 }, tracks: [0, 2], alternatives: [{ label: "A" }] };
    pt.groups_.push(group);
    const par = (p: Preview): Parent => ({ group: "g1", alt: "A", accepted: [], previews: [p] });
    const later: Op = { op: "setBars", track: "T1", from: 5, to: 6, bars: [bar(64), bar(64)] };
    const a = make("A", [later]);
    expect(saveAsAlternative(a, a.changes.map(c => c.id), pt, par(a), [])).toEqual({ expand: { range: { from: 2, to: 6 }, tracks: [0, 2] } });
    const early: Op = { op: "setBars", track: "T1", from: 1, to: 2, bars: [bar(64), bar(64)] };
    const e = make("E", [early]);
    expect(saveAsAlternative(e, e.changes.map(x => x.id), pt, par(e), [])).toEqual({ expand: { range: { from: 1, to: 5 }, tracks: [0, 2] } });
    const other: Op = { op: "setBars", track: "T2", from: 3, to: 4, bars: [bar(38), bar(38)] };
    const b = make("B", [other]);
    expect(saveAsAlternative(b, b.changes.map(c => c.id), pt, par(b), [])).toEqual({ expand: { range: { from: 2, to: 5 }, tracks: [0, 1, 2] } });
    const inside: Op = { op: "setBars", track: "T1", from: 3, to: 4, bars: [bar(64), bar(64)] };
    const c = make("C", [inside]);
    expect(saveAsAlternative(c, c.changes.map(x => x.id), pt, par(c), [])).toMatchObject({ label: "A" });
  });
  it("a group that no longer exists is an error, not a silent new group", () => {
    const a = make("A", [add, bass]);
    expect(() => saveAsAlternative(a, a.changes.map(c => c.id), port(), { group: "gone", alt: "A", accepted: [], previews: [a] }, [])).toThrow(/non esiste/);
  });
  it("without experiments the port refuses to save", () => {
    expect(unavailablePort.groups()).toEqual([]);
    const a = make("A", [add, bass]);
    expect(() => saveAsAlternative(a, a.changes.map(c => c.id), unavailablePort, null, [])).toThrow("Esperimenti non ancora disponibili");
  });
});

describe("the scope still points at what the proposal was made on", () => {
  const scope = { range: { from: 2, to: 3 }, tracks: [0] };
  it("the same song is fine", () => { expect(movedSince(BASE, structuredClone(BASE), scope)).toBeNull(); });
  it("a bar inserted before the range moves what the range points at", () => {
    const now = structuredClone(BASE); now.bars.splice(0, 0, { ts: [4, 4], key: 0, id: "new" });
    expect(movedSince(BASE, now, scope)).toBe("la battuta 3 non è più quella della proposta");
  });
  it("a bar after the range does not matter", () => {
    const now = structuredClone(BASE); now.bars.push({ ts: [4, 4], key: 0, id: "tail" });
    expect(movedSince(BASE, now, scope)).toBeNull();
  });
  it("a track that was moved is caught, one that was not touched is not", () => {
    const now = structuredClone(BASE); now.tracks.reverse();
    expect(movedSince(BASE, now, scope)).toBe("la traccia 1 non è più quella della proposta");
    expect(movedSince(BASE, now, { ...scope, tracks: [] })).toBeNull();
  });
  it("saving hands the preview's own base to the port", () => {
    const p = port(), pr = complete();
    saveAsAlternative(pr, ids(pr, /Note su «Chitarra»/), p, null, []);
    expect(p.calls).toHaveLength(1);
    expect(p.calls[0].previewBase).toEqual(pr.base);
  });
});
