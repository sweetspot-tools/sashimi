// Inchiostro: elenco di segni già pronti da stendere su una tela.
// Un rigo si prepara una volta e si ridisegna in frazioni di millisecondo.
const SANS = 'system-ui, "Noto Sans", sans-serif', SERIF = 'Georgia, "Noto Serif", serif', BLACK = "#241d2c";

interface TextStyle { font: string; fill: string }
const m = (size: number): TextStyle => ({ font: `${size}px Bravura`, fill: BLACK });
// le voci che non si stanno scrivendo si sfumano in grigio: ogni segno che le riguarda ha una variante "~" tutta grigia
const DIM = "#b9b1c2";
const dimmed = <T extends Record<string, { fill?: string; stroke?: string }>, K extends keyof T & string>(o: T, keys: readonly K[]) =>
  Object.fromEntries(keys.map(k => [`${k}~`, { ...o[k], ..."fill" in o[k] ? { fill: DIM } : {}, ..."stroke" in o[k] ? { stroke: DIM } : {} }])) as { [P in K as `${P}~`]: T[P] };
const TEXT0 = {
  m32: m(32), m28: m(28), m24: m(24), m22: m(22), m20: m(20), m19: m(19),
  fret: { font: `600 11.5px ${SANS}`, fill: BLACK }, fret2: { font: `600 11.5px ${SANS}`, fill: "#5b4a8f" }, fretWarn: { font: `600 11px ${SANS}`, fill: "#a53c22" }, grace: { font: `600 8.5px ${SANS}`, fill: BLACK },
  tabclef: { font: `700 11px ${SANS}`, fill: BLACK }, num: { font: `9.5px ${SANS}`, fill: "#8a8092" },
  fx: { font: `10px ${SANS}`, fill: BLACK }, fxit: { font: `italic 10px ${SANS}`, fill: BLACK },
  tup: { font: `italic 600 11px ${SERIF}`, fill: BLACK }, paren: { font: `14px ${SERIF}`, fill: BLACK },
  title: { font: `600 27px ${SERIF}`, fill: BLACK }, artist: { font: `13px ${SERIF}`, fill: BLACK },
  chord: { font: `600 11px ${SANS}`, fill: BLACK }, txt: { font: `italic 12px ${SERIF}`, fill: BLACK },
  sec: { font: `600 12px ${SANS}`, fill: "#4a2d8d" }, tempo: { font: `600 12px ${SANS}`, fill: BLACK }, trk: { font: `600 10px ${SANS}`, fill: BLACK },
} satisfies Record<string, TextStyle>;
export const DIM_TEXT = ["m32", "m28", "m24", "m22", "m20", "m19", "fret", "grace", "fx", "fxit", "tup", "paren"] as const;
export const TEXT = { ...TEXT0, ...dimmed(TEXT0, DIM_TEXT) };
export type TextName = keyof typeof TEXT;

interface LineStyle { fill?: string; stroke?: string; width?: number; dash?: number[] }
// nell'ordine in cui si stendono: il fondo dei tasti copre le righe, i testi stanno sopra a tutto
const LINE = {
  sl: { stroke: "#8d8592", width: 0.8 }, secbox: { fill: "#ece4f7" }, over: { fill: "#cf4a2c14", stroke: "#cf4a2c", width: 1.2, dash: [5, 3] }, under: { stroke: "#d39a2db3", width: 1.2, dash: [5, 3] },
  chain: { stroke: "#4a2d8d", width: 1.3 }, thin: { stroke: "#4b4352", width: 1 }, thick: { stroke: BLACK, width: 3.4 }, fill: { fill: BLACK }, ln: { stroke: BLACK, width: 1 }, stem: { stroke: BLACK, width: 1.2 },
  wave: { stroke: BLACK, width: 1.3 }, dash: { stroke: BLACK, width: 0.9, dash: [4, 3] }, bg: { fill: "#fffdf8" }, bend: { stroke: BLACK, width: 1 },
} satisfies Record<string, LineStyle>;
export const DIM_LINE = ["thin", "thick", "fill", "ln", "stem", "wave", "dash", "bend"] as const;
const LINE_ALL = { ...LINE, ...dimmed(LINE, DIM_LINE) };
export type LineName = keyof typeof LINE_ALL;
const LINES = Object.entries(LINE_ALL) as [LineName, LineStyle][];

type Anchor = "start" | "middle" | "end";
export class Ink {
  private paths: Partial<Record<LineName, string>> = {};
  private ready: [LineStyle, Path2D][] | null = null;
  private texts = new Map<string, { style: TextStyle; anchor: Anchor; list: (number | string)[] }>();
  private parts: [Ink, number][] = [];
  private side: { x: number; y: number; s: string } | null = null;

  path(name: LineName, d: string) { this.paths[name] = (this.paths[name] ?? "") + d; }
  rect(name: LineName, x: number, y: number, w: number, h: number) { this.path(name, `M${x} ${y}h${w}v${h}h${-w}z`); }
  dot(x: number, y: number, r: number) { this.path("fill", `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`); }
  text(name: TextName, x: number, y: number, s: string, anchor: Anchor = "start") {
    const key = name + anchor;
    let g = this.texts.get(key);
    if (!g) this.texts.set(key, (g = { style: TEXT[name], anchor, list: [] }));
    g.list.push(x, y, s);
  }
  /** Scritta in verticale a margine. */
  aside(x: number, y: number, s: string) { this.side = { x, y, s }; }
  add(part: Ink, dy: number) { this.parts.push([part, dy]); }

  draw(c: CanvasRenderingContext2D) {
    if (!this.ready) {
      this.ready = LINES.filter(([n]) => this.paths[n]).map(([n, s]) => [s, new Path2D(this.paths[n])]);
      this.paths = {};
    }
    for (const [s, p] of this.ready) {
      if (s.fill) { c.fillStyle = s.fill; c.fill(p); }
      if (s.stroke) {
        c.strokeStyle = s.stroke; c.lineWidth = s.width!;
        if (s.dash) c.setLineDash(s.dash);
        c.stroke(p);
        if (s.dash) c.setLineDash([]);
      }
    }
    for (const [p, dy] of this.parts) { c.translate(0, dy); p.draw(c); c.translate(0, -dy); }
    for (const { style, anchor, list } of this.texts.values()) {
      c.font = style.font; c.fillStyle = style.fill; c.textAlign = anchor === "middle" ? "center" : anchor;
      for (let i = 0; i < list.length; i += 3) c.fillText(list[i + 2] as string, list[i] as number, list[i + 1] as number);
    }
    if (this.side) {
      const { x, y, s } = this.side;
      c.save(); c.translate(x, y); c.rotate(-Math.PI / 2);
      c.font = TEXT.trk.font; c.fillStyle = TEXT.trk.fill; c.textAlign = "center"; c.fillText(s, 0, 0);
      c.restore();
    }
  }
}
