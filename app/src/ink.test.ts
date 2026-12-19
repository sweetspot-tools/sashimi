import { afterEach, describe, expect, it } from "vitest";
import { DARK_INK, DARK_PAPER, LIGHT_INK, LIGHT_PAPER } from "./workspace";
import { LINE_STYLES, TEXT, darkColor, paper, setScoreDark } from "./ink";

afterEach(() => setScoreDark(false));
const lightness = (hex: string) => { const n = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255), mx = Math.max(...n), mn = Math.min(...n); return (mx + mn) / 2; };

describe("darkColor", () => {
  it("maps the ink and the paper to the palette", () => {
    expect(darkColor(LIGHT_INK)).toBe(DARK_INK);
    expect(darkColor(LIGHT_PAPER)).toBe(DARK_PAPER);
  });
  it("turns light greys dark and dark purples light", () => {
    expect(lightness(darkColor("#b9b1c2"))).toBeLessThan(0.5);
    expect(lightness(darkColor("#4a2d8d"))).toBeGreaterThan(0.5);
  });
  it("keeps the transparency of a colour", () => {
    const c = darkColor("#cf4a2c14");
    expect(c).toHaveLength(9);
    expect(c.endsWith("14")).toBe(true);
  });
  it("keeps the transparency of the ink and of the paper too", () => {
    expect(darkColor(`${LIGHT_INK}80`)).toBe(`${DARK_INK}80`);
    expect(darkColor(`${LIGHT_PAPER}33`)).toBe(`${DARK_PAPER}33`);
  });
  it("keeps a grey grey", () => {
    const g = darkColor("#808080");
    expect(g.slice(1, 3)).toBe(g.slice(3, 5));
    expect(g.slice(3, 5)).toBe(g.slice(5, 7));
  });
  it("never goes to pure black or pure white", () => {
    expect(lightness(darkColor("#ffffff"))).toBeCloseTo(0.1, 1);
    expect(lightness(darkColor("#000000"))).toBeCloseTo(0.92, 1);
  });
  it("leaves what it does not understand as it is", () => {
    expect(darkColor("red")).toBe("red");
    expect(darkColor("#abc")).toBe("#abc");
  });
});

describe("setScoreDark", () => {
  it("restyles every text and line, and back", () => {
    setScoreDark(true);
    expect(TEXT.fret.fill).toBe(DARK_INK);
    expect(LINE_STYLES.bg.fill).toBe(DARK_PAPER);
    expect(LINE_STYLES.ln.stroke).toBe(DARK_INK);
    setScoreDark(false);
    expect(TEXT.fret.fill).toBe(LIGHT_INK);
    expect(LINE_STYLES.bg.fill).toBe(LIGHT_PAPER);
    expect(LINE_STYLES.ln.stroke).toBe(LIGHT_INK);
  });
  it("moves the paper colour with it", () => {
    setScoreDark(true);
    expect(paper.color).toBe(DARK_PAPER);
    setScoreDark(false);
    expect(paper.color).toBe(LIGHT_PAPER);
  });
  it("restyles the dimmed variants too", () => {
    const before = TEXT["fret~"].fill;
    setScoreDark(true);
    expect(TEXT["fret~"].fill).not.toBe(before);
    setScoreDark(false);
    expect(TEXT["fret~"].fill).toBe(before);
  });
  it("asking twice for the same thing changes nothing more", () => {
    setScoreDark(true); const once = TEXT.sec.fill;
    setScoreDark(true);
    expect(TEXT.sec.fill).toBe(once);
  });
  it("leaves widths and dashes alone", () => {
    const w = LINE_STYLES.thick.width, d = LINE_STYLES.dash.dash;
    setScoreDark(true);
    expect([LINE_STYLES.thick.width, LINE_STYLES.dash.dash]).toEqual([w, d]);
  });
});
