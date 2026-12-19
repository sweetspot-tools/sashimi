import { describe, expect, it } from "vitest";
import { demoSong } from "./model";
import { G, breakSystems, display, drawMarks, drawStrip, voiceFocus } from "./render";
import { paginate, pageBox } from "./printing";
import { DEFAULT_PRINT, type PrintSettings } from "./printing";
import { buildPrint } from "./printpages";

const song = () => demoSong();
const set = (p: Partial<PrintSettings> = {}): PrintSettings => ({ ...structuredClone(DEFAULT_PRINT), ...p });
const hasClef = (svg: string) => svg.includes(G.clefG) || svg.includes(G.clefG8);

describe("buildPrint", () => {
  it("gives A4 pages in points", () => {
    const { pages } = buildPrint(song(), set(), 0);
    expect(pages.length).toBeGreaterThan(0);
    for (const p of pages) { expect(p.w).toBeCloseTo(595.28, 1); expect(p.h).toBeCloseTo(841.89, 1); expect(p.svg).toContain('width="595.28"'); }
  });
  it("landscape and Letter change the page", () => {
    const l = buildPrint(song(), set({ orientation: "landscape" }), 0).pages[0];
    expect(l.w).toBeCloseTo(841.89, 1);
    expect(l.h).toBeCloseTo(595.28, 1);
    const n = buildPrint(song(), set({ paper: "Letter" }), 0).pages[0];
    expect(n.w).toBeCloseTo(612, 0);
    expect(n.h).toBeCloseTo(792, 0);
  });
  it("puts every system on exactly one page, in order", () => {
    const { pages, systems } = buildPrint(song(), set(), 0);
    expect(pages.flatMap(p => p.systems)).toEqual(Array.from({ length: systems }, (_, i) => i));
    expect(pages.every(p => p.systems.length > 0)).toBe(true);
  });
  it("a bigger score size needs at least as many pages", () => {
    const small = buildPrint(song(), set({ scale: 0.5 }), 0).pages.length, big = buildPrint(song(), set({ scale: 2 }), 0).pages.length;
    expect(big).toBeGreaterThan(small);
  });
  it("the title is on the first page only", () => {
    const { pages } = buildPrint(song(), set({ scale: 2 }), 0);
    expect(pages.length).toBeGreaterThan(1);
    const t = song().title;
    expect(pages[0].svg).toContain(`>${t}</text>`);
    for (const p of pages.slice(1)) expect(p.svg).not.toContain(`>${t}</text>`);
  });
  it("header choices are respected", () => {
    const s = song(), t = set({ header: { title: false, artist: false, pageNumbers: false } });
    const svg = buildPrint(s, t, 0).pages[0].svg;
    expect(svg).not.toContain(`>${s.title}</text>`);
    expect(svg).not.toContain(" / ");
    const onlyTitle = buildPrint(s, set({ header: { title: true, artist: false, pageNumbers: false } }), 0).pages[0].svg;
    expect(onlyTitle).toContain(`>${s.title}</text>`);
    expect(onlyTitle).not.toContain(`>${s.artist}</text>`);
  });
  it("numbers the pages", () => {
    const { pages } = buildPrint(song(), set({ scale: 2 }), 0);
    pages.forEach((p, i) => expect(p.svg).toContain(`>${i + 1} / ${pages.length}</text>`));
  });
  it("prints the track the writer is on when asked for the active track", () => {
    const all = buildPrint(song(), set({ scope: "all" }), 0), one = buildPrint(song(), set({ scope: "active" }), 1);
    expect(one.tracks).toEqual([{ track: 1, show: "both" }]);
    expect(all.tracks.length).toBeGreaterThan(1);
    expect(one.pages.reduce((n, p) => n + p.svg.length, 0)).toBeLessThan(all.pages.reduce((n, p) => n + p.svg.length, 0));
  });
  it("prints what the print settings say, not what is shown on screen", () => {
    const keep = display.of;
    display.of = () => "tab";
    try {
      const both = buildPrint(song(), set({ scope: "active" }), 0).pages[0].svg;
      expect(hasClef(both)).toBe(true);
      const tab = buildPrint(song(), set({ scope: "active", show: { 0: "tab" } }), 0).pages[0].svg;
      expect(hasClef(tab)).toBe(false);
      expect(display.of).not.toBe(keep);
      display.of = () => "staff";
      expect(hasClef(buildPrint(song(), set({ scope: "active", show: { 0: "tab" } }), 0).pages[0].svg)).toBe(false);
    } finally { display.of = keep; }
  });
  it("leaves the way the screen shows tracks as it was", () => {
    const keep = display.of;
    buildPrint(song(), set(), 0);
    expect(display.of).toBe(keep);
  });
  it("a track that is not there prints nothing and gives no pages", () => {
    expect(buildPrint(song(), set({ scope: "active" }), 99).pages).toEqual([]);
  });
  it("prints a track subset in score order", () => {
    const r = buildPrint(song(), set({ scope: { tracks: [1, 0] } }), 0);
    expect(r.tracks.map(t => t.track)).toEqual([0, 1]);
  });
  it("is valid enough to parse as XML", () => {
    const svg = buildPrint(song(), set(), 0).pages[0].svg;
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg.endsWith("</svg>")).toBe(true);
    expect((svg.match(/<g /g) ?? []).length).toBe((svg.match(/<\/g>/g) ?? []).length);
  });
  it("leaves out the warnings that are for the writer: a bar with too many notes prints clean", () => {
    const s = song(), bar = s.tracks[0].bars[0][0];
    bar.push(...structuredClone(bar), ...structuredClone(bar));
    const cols = breakSystems(s, [0], 640)[0].cols;
    expect(drawStrip(s.tracks[0], cols, 0, true).ink.toSvg()).toContain("#cf4a2c");
    const svg = buildPrint(s, set(), 0).pages[0].svg;
    expect(svg).not.toContain("#cf4a2c");
    expect(svg).not.toContain(`stroke-dasharray="5 3"`);
  });
  it("an incomplete bar prints clean too", () => {
    const s = song(), bar = s.tracks[0].bars[0][0];
    bar.splice(1);
    const cols = breakSystems(s, [0], 640)[0].cols;
    expect(drawStrip(s.tracks[0], cols, 0, true).ink.toSvg()).toContain("#d39a2d");
    expect(buildPrint(s, set(), 0).pages[0].svg).not.toContain("#d39a2d");
  });
  it("the padlock of a locked section is for the writer, not the page", () => {
    const s = song();
    s.bars[0].section = "Intro"; s.bars[0].frozen = true;
    const cols = breakSystems(s, [0], 640)[0].cols, strips = [drawStrip(s.tracks[0], cols, 0, true)];
    expect(drawMarks(cols, 0, strips, [cols.marks + cols.endings]).ink.toSvg()).toContain("a2 2 0 0 1 4 0v2");
    expect(buildPrint(s, set(), 0).pages[0].svg).not.toContain("a2 2 0 0 1 4 0v2");
  });
  it("always writes light colours", () => {
    expect(buildPrint(song(), set(), 0).pages[0].svg).toContain('fill="#ffffff"');
  });
});

describe("the geometry of the pages", () => {
  const MM = 72 / 25.4, GAP = 22;
  it("draws at 0.75 points per unit at scale 1, and at the print scale otherwise", () => {
    expect(buildPrint(song(), set(), 0).pages[0].svg).toContain("scale(0.75)");
    expect(buildPrint(song(), set({ scale: 2 }), 0).pages[0].svg).toContain("scale(1.5)");
  });
  it("lays the lines out as wide as the printable width", () => {
    const { width } = buildPrint(song(), set(), 0);
    expect(width * 0.75).toBeLessThanOrEqual(180 * MM);
    expect(width * 0.75).toBeGreaterThan(180 * MM - 8 * 0.75 - 0.01);
  });
  it("paginates the systems with the gap, the printable height and the header", () => {
    // con la traccia attiva i sistemi sono bassi: sono le scale in cui lo spazio fra sistemi e l'intestazione decidono le pagine
    for (const [scale, orientation] of [[1.3, "portrait"], [0.7, "landscape"], [1.1, "landscape"], [1.4, "portrait"]] as const) {
      const s = set({ scale, orientation, scope: "active" }), r = buildPrint(song(), s, 0), k = 0.75 * scale;
      expect(r.pages.map(p => p.systems)).toEqual(paginate(r.heights.map(h => (h + GAP) * k), pageBox(s).h * MM, 84 * k));
    }
  });
  it("the header takes room on page 1 only: title and author 84 units, the title alone 58, none 0", () => {
    const first = (h: Partial<PrintSettings["header"]>) => buildPrint(song(), set({ header: { title: false, artist: false, pageNumbers: false, ...h } }), 0).pages[0].tops[0];
    expect(first({ title: true, artist: true })).toBe(84);
    expect(first({ title: true })).toBe(58);
    expect(first({})).toBe(0);
    const { pages } = buildPrint(song(), set({ scale: 2 }), 0);
    expect(pages[1].tops[0]).toBe(0);
  });
  it("leaves a gap between systems", () => {
    const r = buildPrint(song(), set({ scale: 0.5 }), 0), p = r.pages[0];
    expect(p.systems.length).toBeGreaterThan(1);
    expect(p.tops[1] - p.tops[0]).toBeCloseTo(r.heights[p.systems[0]] + GAP, 5);
  });
  it("puts the page inside its margins", () => {
    expect(buildPrint(song(), set(), 0).pages[0].svg).toContain("translate(42.52 42.52)");
    expect(buildPrint(song(), set({ margins: { top: 20, right: 15, bottom: 15, left: 10 } }), 0).pages[0].svg).toContain("translate(28.35 56.69)");
  });
  it("only the first strip of a system makes room above its high notes", () => {
    const sg = song(), t = sg.tracks[1];
    t.bars[0][0] = [{ d: 4, dots: 0, notes: [{ s: 0, f: 12 }] } as never, ...t.bars[0][0].slice(1)];
    const r = buildPrint(sg, set({ scope: { tracks: [0, 1] } }), 0), sys = breakSystems(sg, [0, 1], r.width), c = sys[0].cols;
    const top = drawStrip(sg.tracks[1], c, sys[0].from, true).advance, plain = drawStrip(sg.tracks[1], c, sys[0].from, false).advance;
    expect(top).not.toBe(plain);
    expect(r.heights[0]).toBe(c.marks + c.endings + drawStrip(sg.tracks[0], c, sys[0].from, true).advance + plain);
  });
  it("prints all voices alike whatever voice the screen follows, and gives the focus back", () => {
    const set_: (number | null)[] = [];
    let v: number | null = 2;
    Object.defineProperty(voiceFocus, "v", { configurable: true, get: () => v, set: x => { set_.push(x); v = x; } });
    try {
      buildPrint(song(), set(), 0);
      expect(set_[0]).toBeNull();
      expect(set_[set_.length - 1]).toBe(2);
      expect(v).toBe(2);
    } finally { Object.defineProperty(voiceFocus, "v", { configurable: true, writable: true, value: null }); }
  });
});
