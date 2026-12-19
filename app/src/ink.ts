// Inchiostro: elenco di segni già pronti da stendere su una tela.
import { DARK_INK, DARK_PAPER, LIGHT_INK, LIGHT_PAPER } from "./workspace";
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
  gap: { stroke: "#7b6a9a8c", width: 1, dash: [3, 3] },
  chain: { stroke: "#4a2d8d", width: 1.3 }, thin: { stroke: "#4b4352", width: 1 }, thick: { stroke: BLACK, width: 3.4 }, fill: { fill: BLACK }, ln: { stroke: BLACK, width: 1 }, stem: { stroke: BLACK, width: 1.2 },
  wave: { stroke: BLACK, width: 1.3 }, dash: { stroke: BLACK, width: 0.9, dash: [4, 3] }, bg: { fill: "#fffdf8" }, bend: { stroke: BLACK, width: 1 },
} satisfies Record<string, LineStyle>;
export const DIM_LINE = ["thin", "thick", "fill", "ln", "stem", "wave", "dash", "bend"] as const;
const LINE_ALL = { ...LINE, ...dimmed(LINE, DIM_LINE) };
export type LineName = keyof typeof LINE_ALL;
const LINES = Object.entries(LINE_ALL) as [LineName, LineStyle][];
export const LINE_STYLES = LINE_ALL;
/** Il colore della carta della partitura adesso. */
export const paper = { color: LIGHT_PAPER };

// La partitura scura: i colori si rimappano al momento, sugli stessi oggetti che i righi già preparati citano, perciò basta ridisegnare.
const HEX = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i;
/** Il colore di un segno sulla carta scura: l'inchiostro e la carta vanno ai loro scuri, gli altri invertono la luminosità tenendo tinta e saturazione. */
export function darkColor(hex: string): string {
  const m = HEX.exec(hex);
  if (!m) return hex;
  const base = `#${m[1]}`.toLowerCase(), alpha = m[2] ?? "";
  if (base === LIGHT_INK) return DARK_INK + alpha;
  if (base === LIGHT_PAPER) return DARK_PAPER + alpha;
  const [r, g, b] = [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16) / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  const sat = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let hue = 0;
  if (d) hue = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const nl = Math.max(0.1, Math.min(0.92, 1.04 - l)), c = (1 - Math.abs(2 * nl - 1)) * sat, x = c * (1 - Math.abs((hue % 2) - 1)), o = nl - c / 2;
  const [r1, g1, b1] = hue < 1 ? [c, x, 0] : hue < 2 ? [x, c, 0] : hue < 3 ? [0, c, x] : hue < 4 ? [0, x, c] : hue < 5 ? [x, 0, c] : [c, 0, x];
  return `#${[r1, g1, b1].map(v => Math.round((v + o) * 255).toString(16).padStart(2, "0")).join("")}${alpha}`;
}
const originals = new Map<{ fill?: string; stroke?: string }, { fill?: string; stroke?: string }>();
for (const st of [...Object.values(TEXT), ...Object.values(LINE_ALL)] as { fill?: string; stroke?: string }[]) originals.set(st, { fill: st.fill, stroke: st.stroke });
/** La partitura scura o chiara: restyla tutti i segni. Poi si ridisegna. */
export function setScoreDark(dark: boolean) {
  paper.color = dark ? DARK_PAPER : LIGHT_PAPER;
  for (const [st, o] of originals) {
    if (o.fill !== undefined) st.fill = dark ? darkColor(o.fill) : o.fill;
    if (o.stroke !== undefined) st.stroke = dark ? darkColor(o.stroke) : o.stroke;
  }
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Un colore #rrggbb o #rrggbbaa come colore e opacità separati, che è ciò che l'SVG capisce ovunque. */
const svgPaint = (c: string | undefined): { color: string; opacity: string } => {
  const m = c && HEX.exec(c);
  if (!m) return { color: c ?? "none", opacity: "" };
  return { color: `#${m[1]}`, opacity: m[2] ? String(+(parseInt(m[2], 16) / 255).toFixed(2)) : "" };
};
const FONT = /^(italic )?(?:(\d{3}) )?([\d.]+)px (.+)$/;
/** Il carattere di un testo (`600 11.5px system-ui, "Noto Sans"`) come attributi SVG. Le virgolette dei nomi diventano apici. */
const svgFont = (font: string): string => {
  const m = FONT.exec(font);
  if (!m) return `font-family="sans-serif" font-size="12"`;
  return `font-family="${m[4].replace(/"/g, "'")}" font-size="${m[3]}"${m[2] ? ` font-weight="${m[2]}"` : ""}${m[1] ? ' font-style="italic"' : ""}`;
};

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

  /**
   * Lo stesso disegno come SVG, per la stampa: sempre con la tavolozza chiara, anche se a schermo la partitura è scura.
   * Le coordinate sono quelle del disegno: chi lo usa le colloca con una trasformazione. `skip` sono le linee che non si scrivono.
   */
  toSvg(skip: readonly LineName[] = []): string {
    let out = "";
    for (const [n, s] of LINES) {
      const d = this.paths[n];
      if (!d || skip.includes(n)) continue;
      const o = originals.get(s) ?? s, fill = svgPaint(o.fill), stroke = svgPaint(o.stroke);
      out += `<path d="${d}" fill="${fill.color}"${fill.opacity !== "" ? ` fill-opacity="${fill.opacity}"` : ""}`;
      if (o.stroke) out += ` stroke="${stroke.color}"${stroke.opacity !== "" ? ` stroke-opacity="${stroke.opacity}"` : ""} stroke-width="${s.width}"${s.dash ? ` stroke-dasharray="${s.dash.join(" ")}"` : ""}`;
      out += "/>";
    }
    for (const [p, dy] of this.parts) out += `<g transform="translate(0 ${dy})">${p.toSvg(skip)}</g>`;
    for (const { style, anchor, list } of this.texts.values()) {
      const f = svgFont(style.font), fill = svgPaint((originals.get(style) ?? style).fill);
      for (let i = 0; i < list.length; i += 3) out += `<text x="${list[i]}" y="${list[i + 1]}" text-anchor="${anchor}" ${f} fill="${fill.color}"${fill.opacity !== "" ? ` fill-opacity="${fill.opacity}"` : ""}>${esc(String(list[i + 2]))}</text>`;
    }
    if (this.side) {
      const { x, y, s } = this.side, f = svgFont(TEXT.trk.font), fill = svgPaint((originals.get(TEXT.trk) ?? TEXT.trk).fill);
      out += `<text transform="translate(${x} ${y}) rotate(-90)" text-anchor="middle" ${f} fill="${fill.color}">${esc(s)}</text>`;
    }
    return out;
  }

  draw(c: CanvasRenderingContext2D) {
    if (!this.ready) {
      this.ready = LINES.filter(([n]) => this.paths[n]).map(([n, s]) => [s, new Path2D(this.paths[n])]);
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
