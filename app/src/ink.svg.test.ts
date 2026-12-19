import { afterEach, describe, expect, it } from "vitest";
import { DARK_INK, LIGHT_INK } from "./workspace";
import { Ink, setScoreDark } from "./ink";

afterEach(() => setScoreDark(false));
const ink = () => { const i = new Ink(); i.path("ln", "M0 0h10"); return i; };

describe("Ink.toSvg", () => {
  it("writes a path with its stroke", () => {
    const s = ink().toSvg();
    expect(s).toContain('<path d="M0 0h10"');
    expect(s).toContain(`stroke="${LIGHT_INK}"`);
    expect(s).toContain('stroke-width="1"');
    expect(s).toContain('fill="none"');
  });
  it("writes a fill without stroke", () => {
    const i = new Ink(); i.rect("fill", 1, 2, 3, 4);
    const s = i.toSvg();
    expect(s).toContain(`fill="${LIGHT_INK}"`);
    expect(s).not.toContain("stroke=");
  });
  it("splits a colour with transparency into colour and opacity", () => {
    const i = new Ink(); i.path("over", "M0 0h5");
    const s = i.toSvg();
    expect(s).toContain('fill="#cf4a2c"');
    expect(s).toContain('fill-opacity="0.08"');
    expect(s).toContain('stroke="#cf4a2c"');
  });
  it("writes a dash", () => {
    const i = new Ink(); i.path("over", "M0 0h5");
    expect(i.toSvg()).toContain('stroke-dasharray="5 3"');
  });
  it("writes a text with its font, anchor and escaped content", () => {
    const i = new Ink(); i.text("fret", 5, 6, "a<b&c", "middle");
    const s = i.toSvg();
    expect(s).toContain('x="5" y="6"');
    expect(s).toContain('text-anchor="middle"');
    expect(s).toContain('font-size="11.5"');
    expect(s).toContain('font-weight="600"');
    expect(s).toContain("a&lt;b&amp;c");
  });
  it("writes an italic text and a music glyph in Bravura", () => {
    const i = new Ink(); i.text("txt", 0, 0, "x"); i.text("m32", 0, 0, "\uE0A4");
    const s = i.toSvg();
    expect(s).toContain('font-style="italic"');
    expect(s).toContain('font-family="Bravura"');
  });
  it("keeps the quotes of a font list out of the attribute", () => {
    const i = new Ink(); i.text("fret", 0, 0, "1");
    const s = i.toSvg();
    expect(s).toMatch(/font-family="[^"]*'[^"]*"/);
    expect(s).toContain(`font-family="system-ui, 'Noto Sans', sans-serif"`);
  });
  it("writes every tag with whole attributes, for every text style", () => {
    const i = new Ink();
    for (const n of ["title", "artist", "txt", "fret", "m32", "trk"] as const) i.text(n, 1, 2, "a<b", "middle");
    i.aside(3, 90, "Chitarra");
    const tags = i.toSvg().match(/<[a-z][^>]*>/g) ?? [];
    expect(tags.length).toBeGreaterThan(6);
    for (const tag of tags) expect(tag).toMatch(/^<[a-z]+(\s+[\w:-]+=("[^"]*"|'[^']*'))*\s*\/?>$/);
  });
  it("leaves out the lines it is told to, in its parts too", () => {
    const i = new Ink(), part = new Ink();
    i.path("over", "M0 0h5"); i.path("fill", "M1 1h5"); part.path("chain", "M2 2h5"); part.path("thin", "M3 3h5"); i.add(part, 10);
    const all = i.toSvg(), some = i.toSvg(["over", "chain"]);
    expect(all).toContain("#cf4a2c");
    expect(some).not.toContain("#cf4a2c");
    expect(some).not.toContain("#4a2d8d");
    expect(some).toContain("M1 1h5");
    expect(some).toContain("M3 3h5");
    expect(some).not.toContain("M0 0h5");
    expect(some).not.toContain("M2 2h5");
  });
  it("moves a part by its offset", () => {
    const i = new Ink(), part = ink(); i.add(part, 40);
    expect(i.toSvg()).toContain('<g transform="translate(0 40)">');
  });
  it("turns the margin text upright", () => {
    const i = new Ink(); i.aside(3, 90, "Chitarra");
    const s = i.toSvg();
    expect(s).toContain("rotate(-90)");
    expect(s).toContain("Chitarra");
  });
  it("draws after writing, because the paths are kept", () => {
    const i = ink(); i.toSvg();
    expect(i.toSvg()).toContain('<path d="M0 0h10"');
  });
  it("writes the real width of a line", () => {
    const i = new Ink(); i.path("thick", "M0 0h5");
    expect(i.toSvg()).toContain('stroke-width="3.4"');
  });
  it("escapes both angle brackets and the ampersand", () => {
    const i = new Ink(); i.text("fret", 0, 0, "<a>&");
    expect(i.toSvg()).toContain("&lt;a&gt;&amp;");
  });
  it("turns the double quotes of a font name into apostrophes", () => {
    const i = new Ink(); i.text("fret", 0, 0, "1");
    expect(i.toSvg()).toContain("'Noto Sans'");
  });
  it("writes texts and the margin text in the light palette on a dark screen", () => {
    setScoreDark(true);
    const i = new Ink(); i.text("fret", 0, 0, "1"); i.aside(0, 0, "x");
    const s = i.toSvg();
    expect(s).not.toContain(DARK_INK);
    expect(s.match(new RegExp(`fill="${LIGHT_INK}"`, "g"))).toHaveLength(2);
  });
  it("is empty for nothing", () => expect(new Ink().toSvg()).toBe(""));
  it("always writes the light palette, even when the screen is dark", () => {
    setScoreDark(true);
    expect(ink().toSvg()).toContain(`stroke="${LIGHT_INK}"`);
    expect(ink().toSvg()).not.toContain(DARK_INK);
  });
});
