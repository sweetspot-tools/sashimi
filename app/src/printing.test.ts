import { describe, expect, it } from "vitest";
import { DEFAULT_PRINT, normalizePrint, pageBox, pageSize, paginate, printTracks, type PrintSettings } from "./printing";

describe("pageBox", () => {
  it("A4 portrait with 15mm margins prints 180 x 267 mm", () => expect(pageBox(DEFAULT_PRINT)).toEqual({ w: 180, h: 267 }));
  it("landscape swaps the box", () => expect(pageBox({ ...DEFAULT_PRINT, orientation: "landscape" })).toEqual({ w: 267, h: 180 }));
  it("Letter is its own size", () => expect(pageBox({ ...DEFAULT_PRINT, paper: "Letter" })).toEqual({ w: 185.9, h: 249.4 }));
  it("margins stay on the sides of the printed page, in either orientation", () => {
    const m = { top: 10, right: 20, bottom: 30, left: 40 };
    expect(pageBox({ ...DEFAULT_PRINT, margins: m })).toEqual({ w: 150, h: 257 });
    expect(pageBox({ ...DEFAULT_PRINT, margins: m, orientation: "landscape" })).toEqual({ w: 237, h: 170 });
  });
  it("margins larger than the paper leave an empty box, never a negative one", () => {
    expect(pageBox({ ...DEFAULT_PRINT, margins: { top: 200, right: 200, bottom: 200, left: 200 } })).toEqual({ w: 0, h: 0 });
  });
  it("never reads the scale", () => expect(pageBox({ ...DEFAULT_PRINT, scale: 2 })).toEqual(pageBox(DEFAULT_PRINT)));
});

describe("pageSize", () => {
  it("is the whole page, turned by the orientation", () => {
    expect(pageSize(DEFAULT_PRINT)).toEqual({ w: 210, h: 297 });
    expect(pageSize({ ...DEFAULT_PRINT, orientation: "landscape" })).toEqual({ w: 297, h: 210 });
    expect(pageSize({ ...DEFAULT_PRINT, paper: "Letter" })).toEqual({ w: 215.9, h: 279.4 });
  });
});

describe("paginate", () => {
  it("keeps systems whole and reserves the header on page 1", () => {
    expect(paginate([100, 100, 100, 100], 250, 40)).toEqual([[0, 1], [2, 3]]);
  });
  it("without a header page 1 holds as much as any page", () => {
    expect(paginate([100, 100, 100, 100], 250, 0)).toEqual([[0, 1], [2, 3]]);
    expect(paginate([80, 80, 80, 80], 250, 0)).toEqual([[0, 1, 2], [3]]);
    expect(paginate([80, 80, 80, 80], 250, 40)).toEqual([[0, 1], [2, 3]]);
  });
  it("a system that fits exactly stays on the page", () => expect(paginate([125, 125, 125], 250, 0)).toEqual([[0, 1], [2]]));
  it("one system taller than a page gets its own page rather than looping", () => expect(paginate([400, 50], 250, 0)).toEqual([[0], [1]]));
  it("a tall system in the middle is alone between the others", () => expect(paginate([50, 400, 50], 250, 0)).toEqual([[0], [1], [2]]));
  it("a header taller than the page still puts the first system on page 1", () => expect(paginate([100, 100], 250, 300)).toEqual([[0], [1]]));
  it("never makes an empty page", () => {
    for (const heights of [[], [0], [500], [10, 500, 10], [250, 250, 250]]) for (const header of [0, 40, 400]) for (const p of paginate(heights, 250, header)) expect(p.length).toBeGreaterThan(0);
  });
  it("lists every system once, in order", () => {
    const heights = [30, 90, 120, 10, 260, 70, 70, 70];
    expect(paginate(heights, 250, 40).flat()).toEqual(heights.map((_, i) => i));
  });
  it("no systems, no pages", () => expect(paginate([], 250, 40)).toEqual([]));
  it("a page that cannot hold anything gives each system its own page", () => expect(paginate([10, 10], 0, 0)).toEqual([[0], [1]]));
  it("treats a height that is not a number as zero", () => expect(paginate([Number.NaN, -5, 100], 250, 0)).toEqual([[0, 1, 2]]));
  it("an infinite height is not a number either", () => expect(paginate([Number.POSITIVE_INFINITY, 100], 250, 0)).toEqual([[0, 1]]));
  it("only page 1 loses room to the header", () => expect(paginate([100, 100, 115, 115], 250, 40)).toEqual([[0, 1], [2, 3]]));
});

describe("printTracks", () => {
  it("scope active ignores the editing visibility", () => {
    expect(printTracks({ ...DEFAULT_PRINT, scope: "active", show: { 1: "tab" } }, 1, 3)).toEqual([{ track: 1, show: "tab" }]);
  });
  it("scope all prints every track, both by default", () => {
    expect(printTracks({ ...DEFAULT_PRINT, scope: "all", show: { 2: "staff" } }, 0, 3)).toEqual([{ track: 0, show: "both" }, { track: 1, show: "both" }, { track: 2, show: "staff" }]);
  });
  it("an explicit subset keeps score order and drops duplicates and tracks that do not exist", () => {
    expect(printTracks({ ...DEFAULT_PRINT, scope: { tracks: [2, 0, 2, 7, -1, 1.5] } }, 0, 3).map(x => x.track)).toEqual([0, 2]);
  });
  it("a track that shows only the staff prints the staff", () => {
    const only = (i: number) => (i === 1 ? (["staff"] as const) : (["both", "staff", "tab"] as const));
    expect(printTracks({ ...DEFAULT_PRINT, scope: "all", show: { 1: "tab" } }, 0, 2, only)).toEqual([{ track: 0, show: "both" }, { track: 1, show: "staff" }]);
  });
  it("prefers both to the first thing a track can show", () => {
    expect(printTracks({ ...DEFAULT_PRINT, scope: "all", show: { 0: "staff" } }, 0, 1, () => ["tab", "both"])).toEqual([{ track: 0, show: "both" }]);
  });
  it("an active track that does not exist prints nothing", () => expect(printTracks({ ...DEFAULT_PRINT, scope: "active" }, 5, 3)).toEqual([]));
});

describe("normalizePrint", () => {
  it("gives the defaults for anything that is not a settings object", () => {
    for (const bad of [undefined, null, 3, "x", []]) expect(normalizePrint(bad)).toEqual(DEFAULT_PRINT);
  });
  it("keeps what is valid", () => {
    const ok: PrintSettings = { paper: "Letter", orientation: "landscape", margins: { top: 5, right: 6, bottom: 7, left: 8 }, scale: 1.25, header: { title: false, artist: true, pageNumbers: false }, scope: { tracks: [1, 2] }, show: { 0: "tab", 2: "staff" } };
    expect(normalizePrint(JSON.parse(JSON.stringify(ok)))).toEqual(ok);
  });
  it("repairs a field at a time", () => {
    const n = normalizePrint({ paper: "A3", orientation: "diagonal", margins: { top: -4, right: 900, bottom: "x" }, scale: 9, header: { title: "yes" }, scope: "some", show: { a: "tab", 1: "bold", 2: "tab" } });
    expect(n).toEqual({ ...DEFAULT_PRINT, margins: { top: 0, right: 50, bottom: 15, left: 15 }, scale: 2, show: { 2: "tab" } });
  });
  it("keeps the active scope and clamps margins at 50 mm", () => {
    expect(normalizePrint({ scope: "active" }).scope).toBe("active");
    expect(normalizePrint({ margins: { top: 55, left: 50 } }).margins).toMatchObject({ top: 50, left: 50 });
  });
  it("clamps the scale between half and double", () => {
    expect(normalizePrint({ scale: 0.1 }).scale).toBe(0.5);
    expect(normalizePrint({ scale: Number.NaN }).scale).toBe(1);
  });
  it("cleans the track list of a subset", () => {
    expect(normalizePrint({ scope: { tracks: [3, 3, "a", -1, 2.5, 1] } }).scope).toEqual({ tracks: [1, 3] });
    expect(normalizePrint({ scope: { tracks: "x" } }).scope).toEqual({ tracks: [] });
  });
  it("does not share the defaults", () => {
    const n = normalizePrint(undefined);
    n.margins.top = 99; n.header.title = false; n.show[0] = "tab";
    expect(DEFAULT_PRINT.margins.top).toBe(15);
    expect(DEFAULT_PRINT.header.title).toBe(true);
    expect(DEFAULT_PRINT.show).toEqual({});
  });
  it("the defaults are A4 portrait, 15 mm, scale 1, title and page numbers", () => {
    expect(DEFAULT_PRINT).toEqual({ paper: "A4", orientation: "portrait", margins: { top: 15, right: 15, bottom: 15, left: 15 }, scale: 1, header: { title: true, artist: true, pageNumbers: true }, scope: "all", show: {} });
  });
});
