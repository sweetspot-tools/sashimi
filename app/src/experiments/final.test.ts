// Regressioni della revisione finale del piano 004: ognuna è stata vista fallire prima della correzione.
import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song } from "../model";
import { deleteBar, freezeSection, markSaved, onAsk, refresh, resetExperiments, setFret, setTrackFlag, st, undo, unfreezeSection } from "../state";
import { ensureIds } from "./ids";
import { createAlternative, createGroup, setActive } from "./lifecycle";
import { threeWay } from "./merge";
import { MAX_ALTERNATIVES, labelAt, parseExperiments } from "./parse";
import { route } from "./route";
import { groupsAt, queuedNote } from "./selector";
import { ex, runExperiment } from "./store";
import { workingView } from "./view";
import { baseSong, resultOf } from "./lifecycle";
import type { Experiments, Op, Scope } from "./types";

const cell = (f = 0): Beat[][] => [[bt(4, `1/${f}`), bt(4), bt(4), bt(4)]];
const make = (n = 12, ids = true): Song => { const s = songOf([Array.from({ length: n }, () => cell()), Array.from({ length: n }, () => cell())]); if (ids) ensureIds(s); return s; };
const rng = (s: Song, a: number, b: number, tracks: Scope["tracks"] = "all"): Scope => ({ kind: "measures", fromBar: s.bars[a].id!, toBar: s.bars[b].id!, tracks });
const fret = (s: Song, bar: number, track = 0) => s.tracks[track].bars[bar][0][0].notes[0].f;
const at = (bar: number) => Object.assign(st.cur, { bar, beat: 0, voice: 0, track: 0, s: 0 });
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
onAsk(() => {});

function begin(s: Song) {
  st.song = s; st.undo = []; st.redo = []; st.anchor = null; st.structural = null; st.hint = ""; st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 0 };
  resetExperiments(); refresh(true); markSaved();
}
/** esperimento con alternativa A attiva sulle battute a..b, e A che cambia la battuta `touch` */
function withAlt(a: number, b: number, touch: number) {
  begin(make());
  runExperiment("Crea", (o, e) => {
    const g = createGroup(e, o, rng(o, a, b)), r = createAlternative(g, o, g.groups[0].id);
    r.exp.groups[0].alternatives[0].changes = [{ op: "cell", bar: o.bars[touch].id!, track: o.tracks[0].id, cell: cell(9) }];
    return { original: o, exp: r.exp };
  });
  st.undo = []; st.redo = [];
}

describe("new experiment needs no prior ids (Critical 1)", () => {
  it("works on a song whose bars have no identity yet", () => {
    begin(make(10, false));
    st.song.bars.forEach(b => { delete b.id; }); // un brano arrivato senza identità
    expect(st.song.bars[2].id).toBeUndefined();
    const ok = runExperiment("Nuovo", (o, e) => { const g = createGroup(e, o, rng(o, 2, 4)); return { original: o, exp: createAlternative(g, o, g.groups[0].id).exp }; });
    expect(ok).toBe(true);
    expect(ex.exp.groups).toHaveLength(1);
    expect(ex.original.bars.every(b => b.id)).toBe(true);
  });
});

describe("track flags while an alternative is active (Important 2)", () => {
  it("mute reaches the Original, survives edits outside the scope and a switch", () => {
    withAlt(2, 4, 3);
    setTrackFlag(0, "mute", true);
    expect(st.song.tracks[0].mute).toBe(true);
    expect(ex.original.tracks[0].mute).toBe(true);
    at(8); setFret(3);
    expect(st.hint).toBe("");
    expect(fret(ex.original, 8)).toBe(3);
    runExperiment("Originale", (o, e) => ({ original: o, exp: setActive(e, e.groups[0].id, "original") }));
    expect(st.song.tracks[0].mute).toBe(true);
  });
  it("without an active alternative it still just sets the flag", () => {
    begin(make());
    setTrackFlag(1, "volume", 33);
    expect(st.song.tracks[1].volume).toBe(33); expect(ex.original.tracks[1].volume).toBe(33);
  });
});

describe("freeze stays with its alternative (Important 3)", () => {
  it("a new alternative starts editable: frozen patches are not copied", () => {
    const s = make(); let exp: Experiments = createGroup({ groups: [] }, s, rng(s, 2, 4));
    const gid = exp.groups[0].id, r = createAlternative(exp, s, gid);
    const ops: Op[] = [{ op: "barProps", bar: s.bars[2].id!, patch: { frozen: true, tempo: 90 } }, { op: "cell", bar: s.bars[3].id!, track: s.tracks[0].id, cell: cell(5) }];
    exp = { groups: r.exp.groups.map(g => ({ ...g, alternatives: g.alternatives.map(a => ({ ...a, changes: ops })) })) };
    const b = createAlternative(exp, s, gid, r.id);
    const copied = b.exp.groups[0].alternatives.find(a => a.id === b.id)!.changes;
    expect(JSON.stringify(copied)).not.toContain("frozen");
    expect(JSON.stringify(copied)).toContain("tempo"); // il resto si copia
    expect(copied).toHaveLength(2);
  });
  it("a freeze under a track-limited scope belongs to the alternative, not to the Original", () => {
    const s = make(); let exp = createGroup({ groups: [] }, s, rng(s, 2, 4, [s.tracks[0].id]));
    const r = createAlternative(exp, s, exp.groups[0].id);
    r.exp.groups[0].alternatives[0].changes = [{ op: "cell", bar: s.bars[3].id!, track: s.tracks[0].id, cell: cell(9) }];
    const before = workingView(s, r.exp), after = clone(before); after.bars[2].frozen = true;
    const routed = route(s, r.exp, before, after);
    expect("error" in routed || "needs" in routed).toBe(false);
    if ("original" in routed) {
      expect(routed.original.bars[2].frozen).toBeUndefined();
      expect(JSON.stringify(routed.exp.groups[0].alternatives[0].changes)).not.toContain("frozen");
      expect(routed.exp.groups[0].alternatives[0].frozen.bars).toEqual([s.bars[2].id!]);
    }
  });
});

describe("Freeze command under an active alternative", () => {
  it("writes Alternative.frozen, shows Bar.frozen, undoes and unfreezes", () => {
    withAlt(2, 6, 4);
    st.song.bars[2].section = "Strofa"; ex.original.bars[2].section = "Strofa"; refresh(true);
    freezeSection(1);
    const alt = () => ex.exp.groups[0].alternatives[0];
    expect(alt().frozen.bars).toEqual([ex.original.bars[2].id!]);
    expect(JSON.stringify(alt().changes)).not.toContain("frozen");
    expect(ex.original.bars[2].frozen).toBeUndefined();
    expect(st.song.bars[2].frozen).toBe(true);
    undo();
    expect(alt().frozen.bars).toEqual([]); expect(st.song.bars[2].frozen).toBeUndefined();
    freezeSection(1); unfreezeSection(1);
    expect(alt().frozen.bars).toEqual([]); expect(st.song.bars[2].frozen).toBeUndefined();
  });
});

describe("a group whose edge bar is gone stays reachable (Important 5)", () => {
  it("groupsAt resolves a deleted first or last bar to the nearest surviving one", () => {
    const s = make(); const exp = createGroup({ groups: [] }, s, rng(s, 2, 4));
    const song = clone(s); // via la battuta 2 (il primo estremo) e la 4 (l'ultimo)
    for (const i of [4, 2]) { song.bars.splice(i, 1); song.tracks.forEach(t => t.bars.splice(i, 1)); }
    const cur = (bar: number) => ({ bar, track: 0 });
    expect(groupsAt(song, exp, cur(2))).toHaveLength(1); // la vecchia battuta 3
    expect(groupsAt(song, exp, cur(1))).toHaveLength(0);
    expect(groupsAt(song, exp, cur(3))).toHaveLength(0);
  });
  it("after deleting the first scope bar, edits to the next bars still route to the alternative", () => {
    withAlt(2, 4, 3);
    at(2); deleteBar();
    expect(ex.exp.groups[0].alternatives[0].changes.some(o => o.op === "deleteBar")).toBe(true);
    const id = st.song.bars[2].id!, n = ex.exp.groups[0].alternatives[0].changes.length;
    at(2); setFret(7);
    const idx = ex.original.bars.findIndex(b => b.id === id);
    expect(fret(ex.original, idx)).toBe(0); // l'Originale non è cambiato
    expect(ex.exp.groups[0].alternatives[0].changes.length).toBeGreaterThanOrEqual(n);
    expect(fret(st.song, 2)).toBe(7);
  });
});

describe("consolidation does not drop an inserted bar silently (Important 6)", () => {
  function setup() {
    const s = make(8), g = createGroup({ groups: [] }, s, rng(s, 2, 5)), gid = g.groups[0].id, r = createAlternative(g, s, gid);
    const nb = structuredClone(s.bars[2]); nb.id = "NEW";
    r.exp.groups[0].alternatives[0].changes = [{ op: "insertBar", after: s.bars[2].id!, bar: nb, cells: Object.fromEntries(s.tracks.map(t => [t.id, cell(8)])) }];
    const grp = r.exp.groups[0], current = clone(s);
    current.bars.splice(2, 1); current.tracks.forEach(t => t.bars.splice(2, 1)); // l'Originale toglie la battuta che fa da ancora
    return { s, grp, current, base: baseSong(s, grp), result: resultOf(s, grp, r.id) };
  }
  it("reports a structure conflict and keeps nothing by default", () => {
    const t = setup(), r = threeWay(t.base, t.result, t.current, t.grp.scope);
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0].kind).toBe("structure");
    expect(r.merged.bars.some(b => b.id === "NEW")).toBe(false);
  });
  it("choosing the alternative anchors the bar to the nearest surviving predecessor", () => {
    const t = setup(), r = threeWay(t.base, t.result, t.current, t.grp.scope, () => "alternative");
    const i = r.merged.bars.findIndex(b => b.id === "NEW");
    expect(i).toBe(2); // dopo la battuta 1, la precedente ancora presente
    expect(r.merged.bars[i - 1].id).toBe(t.s.bars[1].id);
    expect(fret(r.merged, i)).toBe(8);
  });
});

describe("parser cost (Important 7)", () => {
  it("a long linear derivation chain parses in linear time", () => {
    const s = make(), g = createGroup({ groups: [] }, s, rng(s, 2, 4)).groups[0];
    const n = 20_000, alts = Array.from({ length: n }, (_, i) => ({ id: `a${i}`, label: labelAt(i), source: i ? `a${i - 1}` : "original", baseRevision: g.base.revision, changes: [], frozen: { bars: [], sections: [] } }));
    const t0 = performance.now();
    const r = parseExperiments({ groups: [{ ...g, alternatives: alts, active: "original" }] }, s);
    expect(r.ok).toBe(true);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(n).toBeLessThan(MAX_ALTERNATIVES);
  });
  it("an enormous group name is rejected", () => {
    const s = make(), g = createGroup({ groups: [] }, s, rng(s, 2, 4)).groups[0];
    expect(parseExperiments({ groups: [{ ...g, name: "x".repeat(100_000) }] }, s).ok).toBe(false);
  });
});

describe("a queued switch says why it waits (Important 8)", () => {
  it("names the queued alternative and the reason", () => {
    const s = make(), g = createGroup({ groups: [] }, s, rng(s, 2, 4)), gid = g.groups[0].id, r = createAlternative(g, s, gid);
    const note = queuedNote(r.exp, { groupId: gid, altId: r.id, reason: "Le alternative hanno una struttura diversa." });
    expect(note).toContain("A");
    expect(note).toContain("struttura diversa");
    expect(queuedNote(r.exp, null)).toBe("");
    expect(queuedNote(r.exp, { groupId: gid, altId: "original", reason: "" })).toMatch(/Originale/);
  });
});
