import { describe, expect, it } from "vitest";
import { afterSave, DirectSession, Target } from "./save";
import { drawSessionMarks, groupMarkers, markerLabel, markers, markersHtml } from "./markers";
import { bt, songOf } from "./fixtures";
import type { Beat, Note, Song } from "./model";

const one = (d: Beat["d"], s: number, f: number, note: Partial<Note> = {}): Beat => ({ d, notes: [{ s, f, ...note }] });
const gp5: Target = { family: "gp5", version: "5.10", experimental: false };
const sess = (over: Partial<DirectSession> = {}): DirectSession => ({ target: gp5, sourceReadOnly: false, accepted: false, verified: null, ...over });

/** Bar 0 plain, bar 2 has a bend and a harmonic, bar 3 a vibrato. */
const rich = (): Song => songOf([[
  [[bt(4, "6/0")]],
  [[bt(4, "5/2")]],
  [[one(4, 4, 2, { bend: 4, harmonic: "natural" })]],
  [[one(4, 3, 2, { vibrato: "slight" })]],
]]);
/** What the external file kept: no bend, no harmonic. */
const reread = (s: Song): Song => {
  const c = structuredClone(s);
  const n = c.tracks[0].bars[2][0][0].notes[0];
  delete n.bend; delete n.harmonic;
  return c;
};

describe("session markers", () => {
  it("no_markers_before_first_accepted_save", () => {
    const s = rich();
    expect(markers(sess({ verified: reread(s) }), s)).toEqual([]);
    expect(markers(sess(), s)).toEqual([]);
  });
  it("markers_appear_after_acceptance", () => {
    const s = rich();
    const m = markers(sess({ accepted: true, verified: reread(s) }), s);
    expect(m.map(x => [x.track, x.bar, x.feature]).sort()).toEqual([[0, 2, "bend"], [0, 2, "harmonic"]]);
  });
  it("an accepted session with no verified file has no markers", () => {
    expect(markers(sess({ accepted: true }), rich())).toEqual([]);
  });
  it("markers_update_after_new_verified_save", () => {
    const s = rich();
    const accepted = sess({ accepted: true, verified: reread(s) });
    expect(markers(accepted, s)).toHaveLength(2);
    const later = afterSave(accepted, structuredClone(s), false);
    expect(markers(later, s)).toEqual([]);
  });
  it("marker_text_never_says_disabled", () => {
    const m = markers(sess({ accepted: true, verified: reread(rich()) }), rich());
    for (const x of m) {
      const t = markerLabel(x);
      expect(t).toContain("assente dal file");
      expect(t).not.toMatch(/disattiv/i);
      expect(t).toContain(x.label);
    }
    expect(markerLabel(m.find(x => x.feature === "bend")!)).toBe("In Sashimi, assente dal file esterno: Bend");
  });
  it("grouping_by_track_and_bar", () => {
    const s = rich();
    const v = reread(s);
    delete v.tracks[0].bars[3][0][0].notes[0].vibrato;
    const g = groupMarkers(markers(sess({ accepted: true, verified: v }), s));
    expect(g.map(x => [x.track, x.bar, [...x.features].sort()])).toEqual([[0, 2, ["bend", "harmonic"]], [0, 3, ["vibrato"]]]);
  });
  it("groups merge repeated features once and order by bar, then track", () => {
    const g = groupMarkers([
      { track: 1, bar: 2, feature: "bend", label: "Bend" }, { track: 0, bar: 2, feature: "bend", label: "Bend" },
      { track: 0, bar: 1, feature: "bend", label: "Bend" }, { track: 0, bar: 1, feature: "bend", label: "Bend" },
    ]);
    expect(g).toEqual([{ track: 0, bar: 1, features: ["bend"] }, { track: 0, bar: 2, features: ["bend"] }, { track: 1, bar: 2, features: ["bend"] }]);
  });
  it("a section link the file cannot keep is marked too", () => {
    const s = rich();
    s.bars[1].link = "g1";
    const v = reread(s);
    delete v.bars[1].link;
    expect(markers(sess({ accepted: true, verified: v }), s).map(x => x.feature)).toContain("link");
  });
  it("edits made since the save are not marked as incompatibilities", () => {
    const s = rich();
    const v = reread(s);
    // a note added and a fret changed after the save: the file lacks them, but they are not what the format cannot hold
    s.tracks[0].bars[0][0].push(bt(4, "5/3"));
    s.tracks[0].bars[1][0][0].notes[0].f = 9;
    s.tracks[0].bars[1][0][0].d = 8;
    const m = markers(sess({ accepted: true, verified: v }), s);
    expect(m.map(x => x.feature).sort()).toEqual(["bend", "harmonic"]);
  });
  it("a marker whose bar or track no longer exists is dropped", () => {
    const s = rich();
    const v = reread(s);
    const shorter = structuredClone(s);
    shorter.bars.pop(); shorter.bars.pop(); shorter.tracks[0].bars.length = 2;
    expect(markers(sess({ accepted: true, verified: v }), shorter)).toEqual([]);
  });
  it("bar level features carry no track", () => {
    const s = rich();
    s.bars[1].section = "Ponte";
    const v = reread(s);
    delete v.bars[1].section;
    const m = markers(sess({ accepted: true, verified: v }), s);
    expect(m.find(x => x.feature === "section")).toMatchObject({ track: -1, bar: 1 });
  });
});

describe("marker view", () => {
  const groups = [{ track: 0, bar: 2, features: ["bend", "harmonic"] }, { track: -1, bar: 5, features: ["section"] }];
  it("lists every group with an accessible name", () => {
    const html = markersHtml(groups);
    expect(html).toContain('aria-label="Battuta 3, traccia 1: assente dal file esterno: Bend, Armonici"');
    expect(html).toContain('data-bar="2"');
    expect(html).toContain("Battuta 6");
    expect(html).toContain('data-bar="5" data-track="0"');
    expect(markersHtml([])).toBe("");
  });
  it("draws one outlined mark per visible group and never fills over a note", () => {
    const calls: string[] = [];
    const c = new Proxy({}, { get: (_t, k) => (k === "save" || k === "restore" ? () => calls.push(String(k)) : (...a: unknown[]) => { calls.push(String(k)); return a; }), set: (_t, k, v) => { calls.push(`set ${String(k)} ${v}`); return true; } }) as unknown as CanvasRenderingContext2D;
    const asked: [number, number][] = [];
    drawSessionMarks(c, groups, (track, bar) => { asked.push([track, bar]); return { x0: 10, x1: 110, top: 20 }; }, [0, 3]);
    expect(asked).toEqual([[0, 2]]);
    expect(calls).toContain("stroke");
    expect(calls).not.toContain("fill");
    expect(calls.filter(x => x === "save")).toHaveLength(1);
    expect(calls.filter(x => x === "restore")).toHaveLength(1);
  });
  it("draws a bar level mark on the first track", () => {
    const asked: [number, number][] = [];
    const c = new Proxy({}, { get: () => () => {}, set: () => true }) as unknown as CanvasRenderingContext2D;
    drawSessionMarks(c, groups, (track, bar) => { asked.push([track, bar]); return { x0: 0, x1: 50, top: 0 }; }, [0, 9]);
    expect(asked).toEqual([[0, 2], [0, 5]]);
  });
});
