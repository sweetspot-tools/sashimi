import { describe, expect, it } from "vitest";
import { type Song, emptySong } from "./model";
import { breakSystems, drawStrip } from "./render";
import { DEFAULT_PRINT } from "./printing";
import { buildPrint } from "./printpages";

const GAP = "#7b6a9a";
const strip = (s: Song, bar = 0, width = 640) => { const sys = breakSystems(s, [0], width), sy = sys.find(x => x.from <= bar)!; return drawStrip(s.tracks[0], sy.cols, sy.from, true); };
const half = (): Song => { const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 2, notes: [{ s: 0, f: 0 }] }]]; return s; };

describe("temporal-fill symbols on the page", () => {
  it("an underfull used voice gets one outlined symbol that print leaves out", () => {
    const s = half(), st = strip(s);
    expect(st.boxes[0].fills).toHaveLength(1);
    expect(st.ink.toSvg()).toContain(GAP);
    const svg = buildPrint(s, structuredClone(DEFAULT_PRINT), 0).pages[0].svg;
    expect(svg).not.toContain(GAP);
    expect(svg).not.toContain(`stroke-dasharray="3 3"`);
  });
  it("sits after the last beat and before the bar line, inside the bar", () => {
    const s = half(), st = strip(s), f = st.boxes[0].fills[0], b = st.boxes[0];
    const last = b.beats.find(x => x.index === 1)!;
    expect(f.x0).toBeGreaterThan(last.x);
    expect(f.x1).toBeLessThan(b.x1);
    expect(f.x1 - f.x0).toBeGreaterThan(6);
    expect(f.bottom).toBeGreaterThan(f.top);
    expect(f.top).toBeGreaterThanOrEqual(b.staffTop ?? b.tabTop!);
  });
  it("a completely unused voice and a full bar show nothing", () => {
    const empty = strip(emptySong());
    expect(empty.boxes[0].fills).toEqual([]);
    expect(empty.ink.toSvg()).not.toContain(GAP);
    const full = emptySong(); full.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 0 }] }]];
    expect(strip(full).boxes[0].fills).toEqual([]);
  });
  it("an overfull bar shows no fill", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 0 }] }, { d: 4, notes: [] }]];
    expect(strip(s).boxes[0].fills).toEqual([]);
  });
  it("each underfull voice has its own, one above the other", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 2, notes: [{ s: 0, f: 0 }] }], [{ d: 4, notes: [{ s: 1, f: 0 }] }]];
    const f = strip(s).boxes[0].fills;
    expect(f).toHaveLength(2);
    expect(f[0].top).toBeLessThan(f[1].top);
    expect(f[0].bottom).toBeLessThanOrEqual(f[1].top + 8);
  });
  it("one voice among a full one still shows its own fill", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 1, notes: [{ s: 0, f: 0 }] }], [{ d: 4, notes: [{ s: 1, f: 0 }] }]];
    expect(strip(s).boxes[0].fills).toHaveLength(1);
  });
  it("a single used voice is centred on the staff, also next to an empty voice", () => {
    const s = half(), b = strip(s).boxes[0], f = b.fills[0];
    expect(b.staffTop).not.toBeNull();
    expect((f.top + f.bottom) / 2).toBe(b.staffTop! + 16);
    s.tracks[0].bars[0] = [[{ d: 2, notes: [{ s: 0, f: 0 }] }], []];
    const g = strip(s).boxes[0].fills;
    expect(g).toHaveLength(1);
    expect((g[0].top + g[0].bottom) / 2).toBe(b.staffTop! + 16);
  });
  it("works with the tablature alone and with the staff alone", () => {
    const s = half();
    for (const show of ["tab", "staff"] as const) {
      s.tracks[0].show = show;
      const b = strip(s).boxes[0];
      expect(b.fills).toHaveLength(1);
      expect(show === "tab" ? b.staffTop : b.tabTop).toBeNull();
      expect((b.fills[0].top + b.fills[0].bottom) / 2).toBeGreaterThan((show === "tab" ? b.tabTop! : b.staffTop!));
    }
  });
  it("a pickup bar takes its own longest voice as the measure", () => {
    const s = emptySong(); s.bars[0].pickup = true; s.tracks[0].bars[0] = [[{ d: 2, notes: [{ s: 0, f: 0 }] }], [{ d: 4, notes: [{ s: 1, f: 0 }] }]];
    expect(strip(s).boxes[0].fills).toHaveLength(1);
    s.tracks[0].bars[0] = [[{ d: 4, notes: [{ s: 0, f: 0 }] }]];
    expect(strip(s).boxes[0].fills).toEqual([]);
  });
  it("a gap too small to draw shows no symbol", () => {
    const s = emptySong(); s.tracks[0].bars[0] = [[{ d: 2, notes: [] }, { d: 4, notes: [] }, { d: 8, notes: [] }, { d: 16, notes: [] }, { d: 32, notes: [] }, { d: 64, notes: [] }]];
    const st = strip(s, 0, 160), wide = strip(s);
    expect(st.boxes[0].fills).toEqual([]);
    expect(st.ink.toSvg()).not.toContain(GAP);
    expect(wide.boxes[0].fills).toHaveLength(1);
  });
});
