import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song } from "../model";
import { diff } from "./changes";
import { ensureIds } from "./ids";
import { LifecycleError, baseSong, createAlternative, createGroup, extendGroup, removeAlternative, removeAlternativeWithRecord, renameAlternative, renameGroup, resultOf, setActive } from "./lifecycle";
import { parseExperiments } from "./parse";
import type { Experiments, Op, Scope } from "./types";

const cell = (f = 0): Beat[][] => [[bt(4, `1/${f}`), bt(4), bt(4), bt(4)]];
const make = (): Song => {
  const s = songOf(Array.from({ length: 2 }, () => Array.from({ length: 12 }, () => cell())));
  s.tracks[0].name = "Chitarra solista"; s.bars[8].section = "Ritornello"; ensureIds(s);
  return s;
};
const rng = (s: Song, a: number, b: number, tracks: Scope["tracks"] = "all"): Scope => ({ kind: "measures", fromBar: s.bars[a].id!, toBar: s.bars[b].id!, tracks });
const setCell = (s: Song, bar: number, f: number, track = 0): Op => ({ op: "cell", bar: s.bars[bar].id!, track: s.tracks[track].id, cell: cell(f) });
/** gruppo con una sola alternativa A già modificata */
function withA(s: Song, scope = rng(s, 8, 11)) {
  let exp: Experiments = createGroup({ groups: [] }, s, scope);
  const gid = exp.groups[0].id;
  const r = createAlternative(exp, s, gid);
  exp = r.exp;
  exp.groups[0].alternatives[0].changes = [setCell(s, 9, 7)];
  return { exp, gid, a: r.id };
}
const fretOf = (s: Song, bar: string) => s.tracks[0].bars[s.bars.findIndex(b => b.id === bar)][0][0].notes[0].f;

describe("createGroup", () => {
  it("retains the scoped bars and cells of every track, track heads and a revision", () => {
    const s = make(), exp = createGroup({ groups: [] }, s, rng(s, 8, 11));
    const g = exp.groups[0];
    expect(g.base.bars.map(b => b.id)).toEqual([8, 9, 10, 11].map(i => s.bars[i].id));
    expect(g.base.trackOrder).toEqual(s.tracks.map(t => t.id));
    expect(Object.keys(g.base.cells)).toHaveLength(4);
    expect(g.base.cells[s.bars[9].id!][s.tracks[1].id]).toEqual(s.tracks[1].bars[9]);
    expect(g.base.heads![s.tracks[0].id]).toMatchObject({ name: "Chitarra solista" });
    expect(g.base.heads![s.tracks[0].id]).not.toHaveProperty("bars");
    expect(g).toMatchObject({ active: "original", alternatives: [] });
    expect(g.base.revision).toBe("r1");
  });
  it("the retained base does not follow later edits of the live song", () => {
    const s = make(), exp = createGroup({ groups: [] }, s, rng(s, 8, 11));
    s.tracks[0].bars[9][0][0].notes[0].f = 12; s.bars[9].tempo = 33;
    expect(fretOf(baseSong(s, exp.groups[0]), s.bars[9].id!)).toBe(0);
    expect(exp.groups[0].base.bars[1].tempo).toBeUndefined();
  });
  it("the default name comes from suggestName and an explicit name wins", () => {
    const s = make();
    const g = createGroup({ groups: [] }, s, rng(s, 8, 11)).groups[0];
    expect(g.name).toContain("Ritornello"); expect(g.name).toContain("9-12");
    expect(createGroup({ groups: [] }, s, rng(s, 8, 11), "Ponte").groups[0].name).toBe("Ponte");
  });
  it("revisions and ids differ between groups, and the input is not modified", () => {
    const s = make(), one = createGroup({ groups: [] }, s, rng(s, 0, 1)), before = JSON.stringify(one);
    const two = createGroup(one, s, rng(s, 4, 5));
    expect(JSON.stringify(one)).toBe(before);
    expect(two.groups[0].id).not.toBe(two.groups[1].id);
    expect(two.groups[1].base.revision).toBe("r2");
  });
  it("refuses a scope the song does not have", () => {
    const s = make();
    expect(() => createGroup({ groups: [] }, s, { kind: "range", fromBar: "zz", toBar: s.bars[1].id!, tracks: "all" })).toThrow();
  });
});

describe("createAlternative", () => {
  it("the first alternative is A, from the Original, active, editable", () => {
    const s = make(), g0 = createGroup({ groups: [] }, s, rng(s, 8, 11)).groups[0];
    const { exp, id } = createAlternative({ groups: [g0] }, s, g0.id);
    const a = exp.groups[0].alternatives[0];
    expect(a).toMatchObject({ id, label: "A", source: "original", changes: [], baseRevision: g0.base.revision, frozen: { bars: [], sections: [] } });
    expect(exp.groups[0].active).toBe(id);
  });
  it("a new alternative while A is active is based on A", () => {
    const s = make(), { exp, gid, a } = withA(s);
    const r = createAlternative(exp, s, gid), g = r.exp.groups[0], b = g.alternatives[1];
    expect(b).toMatchObject({ label: "B", source: a }); expect(r.exp.groups[0].active).toBe(r.id);
    expect(b.changes).toEqual(g.alternatives[0].changes); expect(b.changes).not.toBe(g.alternatives[0].changes);
    expect(resultOf(s, g, b.id)).toEqual(resultOf(s, g, a));
  });
  it("a new alternative starts editable even when its source is frozen", () => {
    const s = make(), { exp, gid } = withA(s);
    exp.groups[0].alternatives[0].frozen = { bars: [s.bars[9].id!], sections: ["Ritornello"] };
    expect(createAlternative(exp, s, gid).exp.groups[0].alternatives[1].frozen).toEqual({ bars: [], sections: [] });
  });
  it("the creation command may pick another base", () => {
    const s = make(), { exp, gid, a } = withA(s);
    const r = createAlternative(exp, s, gid, "original"), b = r.exp.groups[0].alternatives[1];
    expect(b.source).toBe("original"); expect(b.changes).toEqual([]);
    expect(resultOf(s, r.exp.groups[0], b.id)).toEqual(baseSong(s, r.exp.groups[0]));
    const c = createAlternative(r.exp, s, gid, a).exp.groups[0].alternatives[2];
    expect(c.source).toBe(a); expect(c.changes).toEqual(r.exp.groups[0].alternatives[0].changes);
  });
  it("from the Original it copies the Original as it is now, inside the scope", () => {
    const s = make(), { exp, gid } = withA(s);
    s.tracks[1].bars[10][0][0].notes[0].f = 5; // l'Originale cambia dopo la base
    const b = createAlternative(exp, s, gid, "original").exp.groups[0].alternatives[1];
    expect(b.changes).toEqual([{ op: "cell", bar: s.bars[10].id, track: s.tracks[1].id, cell: s.tracks[1].bars[10] }]);
  });
  it("labels continue A to Z then AA, and are never reused after removal", () => {
    const s = make(); let exp = createGroup({ groups: [] }, s, rng(s, 8, 11)); const gid = exp.groups[0].id;
    for (let i = 0; i < 27; i++) exp = createAlternative(exp, s, gid).exp;
    const labels = exp.groups[0].alternatives.map(a => a.label);
    expect(labels.slice(0, 3)).toEqual(["A", "B", "C"]); expect(labels[25]).toBe("Z"); expect(labels[26]).toBe("AA");
    const last = exp.groups[0].alternatives[26].id;
    exp = removeAlternative(exp, gid, last);
    exp = createAlternative(exp, s, gid).exp;
    expect(exp.groups[0].alternatives.at(-1)!.label).toBe("AB"); // AA è stata tolta ma non si riassegna
    exp = removeAlternative(exp, gid, exp.groups[0].alternatives[1].id);
    exp = createAlternative(exp, s, gid).exp;
    expect(exp.groups[0].alternatives.at(-1)!.label).toBe("AC");
  });
  it("creating B does not absorb another active group's changes", () => {
    const s = make(); let exp: Experiments = { groups: [] };
    exp = createGroup(exp, s, rng(s, 8, 11)); exp = createGroup(exp, s, rng(s, 9, 10)); // si sovrappongono
    const [g1, g2] = [exp.groups[0].id, exp.groups[1].id];
    exp = createAlternative(exp, s, g1).exp; exp = createAlternative(exp, s, g2).exp;
    exp.groups[1].alternatives[0].changes = [setCell(s, 9, 9, 1)];
    exp = createAlternative(exp, s, g1).exp; // B in g1 mentre g2 ha una alternativa attiva
    expect(exp.groups[0].alternatives[1].changes).toEqual([]);
    expect(JSON.stringify(resultOf(s, exp.groups[0], exp.groups[0].alternatives[1].id))).not.toContain('"f":9');
  });
  it("unknown group or base is an error", () => {
    const s = make(), { exp, gid } = withA(s);
    expect(() => createAlternative(exp, s, "zz")).toThrow(LifecycleError);
    expect(() => createAlternative(exp, s, gid, "zz")).toThrow(LifecycleError);
  });
});

describe("removal and activation", () => {
  it("B keeps its result after A is removed (Review Focus 2)", () => {
    const s = make(), { exp, gid, a } = withA(s);
    const r = createAlternative(exp, s, gid), b = r.id;
    r.exp.groups[0].alternatives[1].changes.push(setCell(s, 10, 3, 1));
    const before = resultOf(s, r.exp.groups[0], b);
    const after = removeAlternative(r.exp, gid, a);
    expect(resultOf(s, after.groups[0], b)).toEqual(before);
    expect(after.groups[0].alternatives.map(x => x.id)).toEqual([b]);
    expect(after.groups[0].alternatives[0].source).toBe(a); // provenance, non più un'alternativa viva
    expect(parseExperiments(JSON.parse(JSON.stringify(after)), s).ok).toBe(true);
  });
  it("removing the active alternative returns the group to original, removing another does not", () => {
    const s = make(), { exp, gid, a } = withA(s);
    const r = createAlternative(exp, s, gid); // B attiva
    expect(removeAlternative(r.exp, gid, a).groups[0].active).toBe(r.id);
    expect(removeAlternative(r.exp, gid, r.id).groups[0].active).toBe("original");
  });
  it("removeAlternativeWithRecord returns the removed alternative whole", () => {
    const s = make(), { exp, gid, a } = withA(s), was = JSON.parse(JSON.stringify(exp.groups[0].alternatives[0]));
    const r = removeAlternativeWithRecord(exp, gid, a);
    expect(r.removed).toEqual(was); expect(r.exp.groups[0].alternatives).toEqual([]);
  });
  it("other groups and the input are untouched", () => {
    const s = make(), { exp, gid, a } = withA(s), two = createGroup(exp, s, rng(s, 0, 1)), before = JSON.stringify(two);
    const out = removeAlternative(two, gid, a);
    expect(out.groups[1]).toBe(two.groups[1]);
    expect(JSON.stringify(two)).toBe(before);
  });
  it("unknown ids are errors", () => {
    const s = make(), { exp, gid } = withA(s);
    expect(() => removeAlternative(exp, gid, "zz")).toThrow(LifecycleError);
    expect(() => removeAlternative(exp, "zz", "a")).toThrow(LifecycleError);
    expect(() => setActive(exp, gid, "zz")).toThrow(LifecycleError);
  });
  it("setActive switches between original and an alternative", () => {
    const s = make(), { exp, gid, a } = withA(s);
    const o = setActive(exp, gid, "original");
    expect(o.groups[0].active).toBe("original");
    expect(setActive(o, gid, a).groups[0].active).toBe(a);
  });
});

describe("naming and results", () => {
  it("group and alternative names are editable and never replace the label", () => {
    const s = make(), { exp, gid, a } = withA(s);
    const g = renameAlternative(renameGroup(exp, gid, " Ponte "), gid, a, "Più lento").groups[0];
    expect(g.name).toBe("Ponte"); expect(g.alternatives[0]).toMatchObject({ label: "A", name: "Più lento" });
    expect(renameAlternative(exp, gid, a, "").groups[0].alternatives[0].name).toBeUndefined();
    expect(() => renameGroup(exp, gid, "  ")).toThrow(LifecycleError);
  });
  it("an alternative does not change when the Original changes later", () => {
    const s = make(), { exp, a } = withA(s);
    const before = JSON.stringify(resultOf(s, exp.groups[0], a));
    s.tracks[0].bars[9][0][0].notes[0].f = 20; s.tracks[1].bars[8][0][0].notes[0].f = 20; s.bars[10].tempo = 77;
    expect(JSON.stringify(resultOf(s, exp.groups[0], a))).toBe(before);
  });
  it("resultOf has the scoped bars and the alternative's changes, and 'original' is the base", () => {
    const s = make(), { exp, a } = withA(s), g = exp.groups[0];
    const r = resultOf(s, g, a);
    expect(r.bars.map(b => b.id)).toEqual(g.base.bars.map(b => b.id));
    expect(fretOf(r, s.bars[9].id!)).toBe(7);
    expect(fretOf(resultOf(s, g, "original"), s.bars[9].id!)).toBe(0);
    expect(() => resultOf(s, g, "zz")).toThrow(LifecycleError);
  });
  it("a track removed from the Original later still materializes from the retained heads", () => {
    const s = make(), { exp, a } = withA(s), g = exp.groups[0];
    s.tracks.pop();
    expect(resultOf(s, g, a).tracks).toHaveLength(2);
  });
  it("everything it produces parses and a change set from diff round trips", () => {
    const s = make(), { exp, gid, a } = withA(s), g = exp.groups[0];
    const target = resultOf(s, g, a); target.tracks[1].bars[0][0][1].notes.push({ s: 1, f: 2 });
    exp.groups[0].alternatives[0].changes = diff(baseSong(s, g), target, g.scope);
    expect(resultOf(s, exp.groups[0], a)).toEqual(target);
    expect(parseExperiments(JSON.parse(JSON.stringify(createAlternative(exp, s, gid).exp)), s).ok).toBe(true);
  });
});

describe("extendGroup", () => {
  it("newly included bars enter the base with the Original's state at extension time, in order", () => {
    const s = make(), { exp, gid } = withA(s, rng(s, 4, 6));
    s.tracks[0].bars[7][0][0].notes[0].f = 4; // l'Originale cambia prima dell'estensione
    const out = extendGroup(exp, s, gid, rng(s, 3, 8), s);
    const g = out.groups[0];
    expect(g.scope).toMatchObject({ fromBar: s.bars[3].id, toBar: s.bars[8].id });
    expect(g.base.bars.map(b => b.id)).toEqual([3, 4, 5, 6, 7, 8].map(i => s.bars[i].id));
    expect(g.base.cells[s.bars[7].id!][s.tracks[0].id][0][0].notes[0].f).toBe(4);
    expect(g.alternatives).toEqual(exp.groups[0].alternatives);
  });
  it("newly included tracks take the Original's current cells over the bars already in the base", () => {
    const s = make(), tr = (t: number): Scope => ({ kind: "tracks-range", fromBar: s.bars[4].id!, toBar: s.bars[6].id!, tracks: [s.tracks[t].id] });
    const { exp, gid } = withA(s, tr(0));
    s.tracks[1].bars[5][0][0].notes[0].f = 6;
    const g = extendGroup(exp, s, gid, { ...tr(0), tracks: "all" }, s).groups[0];
    expect(g.base.cells[s.bars[5].id!][s.tracks[1].id][0][0].notes[0].f).toBe(6);
    expect(g.scope.tracks).toBe("all");
  });
  it("refuses a shrink, a bar the Original does not have and leaves the input alone", () => {
    const s = make(), { exp, gid } = withA(s, rng(s, 4, 6)), before = JSON.stringify(exp);
    expect(() => extendGroup(exp, s, gid, rng(s, 5, 6), s)).toThrow();
    const view: Song = JSON.parse(JSON.stringify(s)); // la vista di lavoro ha una battuta che l'Originale non ha
    view.bars.splice(3, 0, { id: "dentro", ts: [4, 4], key: 0 }); view.tracks.forEach(t => t.bars.splice(3, 0, cell()));
    expect(() => extendGroup(exp, s, gid, { ...rng(s, 4, 6), fromBar: "dentro" }, view)).toThrow(LifecycleError);
    expect(JSON.stringify(exp)).toBe(before);
  });
});
