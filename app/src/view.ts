// Finestra sulla partitura: una sola tela grande quanto lo schermo, su cui si stende ciò che si vede.
// Il costo di una modifica dipende dallo schermo, non dalla lunghezza del brano.
import { Song } from "./model";
import { BarBox, Cols, Hot, Strip, breakSystems, drawMarks, drawStrip, estimate, forget, header } from "./render";
import { Ink, paper } from "./ink";
import { t } from "./i18n";

const GAP = 22;
interface System { from: number; cols: Cols; top: number; height: number; strips: Strip[] | null; tops: number[] }
export interface Zone extends Omit<Hot, "at"> { track: number | null; at?: [number, number] }
export interface Box extends BarBox { track: number; bar: number; system: number }

export class ScoreView {
  private song!: Song;
  private ids: number[] = [];
  private systems: System[] = [];
  private z = 1;
  private width = 0;
  private height = 0;
  private head = new Ink();
  private headKey = "";
  private wide = false;
  private perSystem = 0;
  /** Spazio sopra il primo sistema: in pagina ci sta il titolo. */
  private get headH() { return this.wide ? 14 : 96; }
  private marks = new WeakMap<Cols, { from: number; list: Strip[]; ink: Ink; hots: Hot[] }>();
  private idle = 0;
  private frame = 0;
  private lastScroll = 0;
  private ready = false;
  private c: CanvasRenderingContext2D;
  private at = { x: 0, y: 0, w: 0, h: 0 }; // foglio e finestra, in pixel CSS
  private hover: Zone | null = null;
  /** Segni sotto e sopra la musica (cursore, selezione, riproduzione), in coordinate della pagina. */
  tint: (c: CanvasRenderingContext2D) => void = () => {};
  over: (c: CanvasRenderingContext2D) => void = () => {};

  constructor(private sheet: HTMLElement, private scroller: HTMLElement, private canvas: HTMLCanvasElement) {
    this.c = canvas.getContext("2d", { alpha: false })!;
    canvas.addEventListener("contextrestored", () => this.draw());
    scroller.addEventListener("scroll", () => { this.lastScroll = performance.now(); this.draw(); }, { passive: true });
    scroller.addEventListener("pointermove", e => {
      const q = e.buttons ? null : this.zone(e.clientX, e.clientY), p = this.hover;
      if (q?.x !== p?.x || q?.y !== p?.y || q?.cmd !== p?.cmd) { this.hover = q; scroller.style.cursor = q ? "pointer" : ""; this.draw(); }
      const at = q ? null : this.hit(e.clientX, e.clientY), onFill = at?.box.fills.some(f => at.x >= f.x0 && at.x <= f.x1 && at.y >= f.top && at.y <= f.bottom);
      const tip = q?.tip ?? (onFill ? t("fill.tip") : at?.box.warning) ?? "";
      if (scroller.title !== tip) scroller.title = tip;
    });
    scroller.addEventListener("pointerleave", () => { if (this.hover) { this.hover = null; this.draw(); } });
  }

  /** Nuovo contenuto, larghezza, ingrandimento o impaginazione (`wide`: senza foglio, a tutto spazio). */
  update(song: Song, ids: number[], width: number, z: number, wide: boolean, perSystem = 0) {
    const anchor = this.ready && (width !== this.width || z !== this.z || wide !== this.wide || perSystem !== this.perSystem) ? this.topBar() : null;
    this.wide = wide; this.perSystem = perSystem;
    this.song = song; this.ids = ids; this.width = width; this.z = z; this.ready = true; this.hover = null;
    this.systems = breakSystems(song, ids, width, perSystem).map(({ from, cols }) => ({ from, cols, top: 0, height: 0, strips: null, tops: [] }));
    for (const s of this.systems) this.measure(s);
    this.place();
    if (anchor) this.scrollTo(this.yOf(anchor.bar) * z + anchor.off);
    const hk = `${width}|${song.title}|${song.artist}`;
    if (hk !== this.headKey) { this.headKey = hk; this.head = header(song, width); }
    this.settle();
    this.draw();
    forget(this.systems.length * ids.length);
    this.refine();
  }

  private measure(s: System) {
    const list: Strip[] = [], tr = this.song.tracks;
    let y = s.cols.marks + s.cols.endings, all = true;
    s.tops = this.ids.map((id, k) => { const e = estimate(tr[id], s.cols, s.from, k === 0), t = y; y += e.advance; if (e.strip) list.push(e.strip); else all = false; return t; });
    s.strips = all ? list : null;
    s.height = y;
  }
  private build(s: System) {
    if (s.strips) return false;
    const before = s.height;
    let y = s.cols.marks + s.cols.endings;
    s.tops = [];
    s.strips = this.ids.map((id, k) => { const p = drawStrip(this.song.tracks[id], s.cols, s.from, k === 0); s.tops.push(y); y += p.advance; return p; });
    s.height = y;
    return Math.abs(before - y) > 0.01;
  }
  private place() {
    let y = this.headH;
    for (const s of this.systems) { s.top = y; y += s.height + GAP; }
    this.height = y + 30;
    const w = `${this.width * this.z}px`, h = `${this.height * this.z}px`;
    if (this.sheet.style.width !== w) this.sheet.style.width = w;
    if (this.sheet.style.height !== h) this.sheet.style.height = h;
    this.at = { x: this.sheet.offsetLeft, y: this.sheet.offsetTop, w: this.scroller.clientWidth, h: this.scroller.clientHeight };
  }
  private scrollTo(y: number) { if (Math.abs(this.scroller.scrollTop - y) >= 1) this.scroller.scrollTop = y; }
  /** Primo sistema che finisce oltre `y` (coordinate della pagina). */
  private find(y: number) {
    let a = 0, b = this.systems.length - 1;
    while (a < b) { const m = (a + b) >> 1; if (this.systems[m].top + this.systems[m].height + GAP > y) b = m; else a = m + 1; }
    return a;
  }
  private index(bar: number) {
    let a = 0, b = this.systems.length - 1;
    while (a < b) { const m = (a + b + 1) >> 1; if (this.systems[m].from <= bar) a = m; else b = m - 1; }
    return a;
  }
  private get offset() { return this.at.y; }
  private yOf(bar: number) { return this.systems[this.index(bar)].top; }
  private topBar() {
    const y = this.scroller.scrollTop;
    if (!this.systems.length || y < this.offset + this.headH * this.z) return null; // in cima si resta in cima
    const s = this.systems[this.find((y - this.offset) / this.z)];
    return { bar: s.from, off: y - s.top * this.z };
  }

  /** Costruisce i sistemi a schermo e ne dà l'intervallo. */
  private settle(): [number, number] {
    const z = this.z, H = this.at.h;
    let a = 0, b = -1;
    if (!this.systems.length) return [a, b];
    for (let guard = 0; guard < 8; guard++) {
      const y = this.scroller.scrollTop - this.offset;
      a = this.find(y / z); b = this.find((y + H) / z);
      // il primo sistema visibile resta fermo mentre le altezze stimate diventano esatte
      let off = false;
      for (let i = a; i <= b; i++) if (this.build(this.systems[i])) off = true;
      if (!off) break;
      const s = this.systems[a], pin = s.top;
      this.place();
      const d = (s.top - pin) * z;
      if (d && y > this.headH * z) this.scrollTo(this.scroller.scrollTop + d);
    }
    return [a, b];
  }
  private marksOf(s: System) {
    const old = this.marks.get(s.cols), list = s.strips!;
    if (old && old.from === s.from && old.list.length === list.length && old.list.every((p, i) => p === list[i])) return old;
    const m = { from: s.from, list, ...drawMarks(s.cols, s.from, list, s.tops) };
    this.marks.set(s.cols, m);
    return m;
  }

  /** Ridisegna al prossimo fotogramma; più richieste insieme contano una volta. */
  draw() { if (this.ready && !this.frame) this.frame = requestAnimationFrame(() => this.drawNow()); }
  drawNow() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    if (!this.ready) return;
    const [a, b] = this.settle(), { c, z, at } = this, D = devicePixelRatio, W = Math.round(at.w * D), H = Math.round(at.h * D);
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W; this.canvas.height = H;
      this.canvas.style.width = `${at.w}px`; this.canvas.style.height = `${at.h}px`;
    }
    const x0 = at.x - this.scroller.scrollLeft, y0 = at.y - this.scroller.scrollTop;
    c.setTransform(D, 0, 0, D, 0, 0);
    c.fillStyle = this.wide ? paper.color : getComputedStyle(this.scroller).getPropertyValue("--desk");
    c.fillRect(0, 0, at.w, at.h);
    if (!this.wide) {
      c.shadowColor = "#0000002e"; c.shadowBlur = 12 * D; c.shadowOffsetY = D;
      c.fillStyle = paper.color;
      c.fillRect(x0, y0, this.width * z, this.height * z);
      c.shadowColor = "#0000"; c.shadowBlur = c.shadowOffsetY = 0;
    }
    c.setTransform(D * z, 0, 0, D * z, x0 * D, y0 * D);
    c.textBaseline = "alphabetic";
    c.textRendering = "geometricPrecision";
    const top = -y0 / z, bottom = top + at.h / z;
    if (!this.wide && top < this.headH) this.head.draw(c);
    for (let i = a; i <= b; i++) {
      const s = this.systems[i];
      c.translate(0, s.top);
      s.strips!.forEach((p, k) => {
        const y = s.tops[k];
        // qualche segno può sporgere dal proprio rigo
        if (s.top + y + p.height + 30 < top || s.top + y - 30 > bottom) return;
        c.translate(0, y); p.ink.draw(c); c.translate(0, -y);
      });
      this.marksOf(s).ink.draw(c);
      c.translate(0, -s.top);
    }
    // l'evidenziatore si stende sull'inchiostro: tinge anche il fondo dei tasti e lascia neri i segni
    c.globalCompositeOperation = "multiply"; this.tint(c); c.globalCompositeOperation = "source-over";
    this.over(c);
    const q = this.hover;
    if (q) { c.fillStyle = "#6140b01f"; c.strokeStyle = "#6140b0"; c.lineWidth = 1; c.beginPath(); c.roundRect(q.x, q.y, q.w, q.h, 3); c.fill(); c.stroke(); }
  }

  /** A riposo rende esatte le altezze stimate, poco alla volta e mai durante lo scorrimento. */
  private refine() {
    clearTimeout(this.idle);
    const step = () => {
      if (performance.now() - this.lastScroll < 250) { this.idle = window.setTimeout(step, 250); return; }
      const t = performance.now(), first = this.find((this.scroller.scrollTop - this.offset) / this.z), pin = this.systems[first];
      const was = pin.top;
      let more = false, off = false;
      for (const s of this.systems) {
        if (s.strips) continue;
        if (performance.now() - t > 6) { more = true; break; }
        if (this.build(s)) off = true;
      }
      if (off) {
        this.place();
        const d = (pin.top - was) * this.z;
        if (d && this.scroller.scrollTop > this.headH * this.z) this.scrollTo(this.scroller.scrollTop + d);
        this.draw();
      }
      if (more) this.idle = window.setTimeout(step, 16);
    };
    this.idle = window.setTimeout(step, 300);
  }

  /** Riquadro di una battuta, in coordinate della pagina. Se serve costruisce il sistema. */
  box(track: number, bar: number): Box | undefined {
    const k = this.ids.indexOf(track);
    if (k < 0 || !this.systems.length) return;
    const i = this.index(bar), s = this.systems[i];
    if (this.build(s)) this.place();
    const b = s.strips![k].boxes[bar - s.from], y = s.top + s.tops[k];
    return b && { ...b, track, bar, system: i, top: b.top + y, bottom: b.bottom + y, staffTop: b.staffTop === null ? null : b.staffTop + y, tabTop: b.tabTop === null ? null : b.tabTop + y, fills: b.fills.map(f => ({ ...f, top: f.top + y, bottom: f.bottom + y })) };
  }
  /** Estremi verticali di un sistema e riquadro della battuta nella prima e nell'ultima traccia. */
  span(bar: number): [Box, Box] | undefined {
    const a = this.box(this.ids[0], bar), z = this.box(this.ids[this.ids.length - 1], bar);
    return a && z && [a, z];
  }
  private page(clientX: number, clientY: number) {
    const r = this.scroller.getBoundingClientRect();
    return { x: (clientX - r.left + this.scroller.scrollLeft - this.at.x) / this.z, y: (clientY - r.top + this.scroller.scrollTop - this.at.y) / this.z };
  }
  /** Coordinate della pagina -> punto dello schermo. */
  screen(x: number, y: number) {
    const r = this.scroller.getBoundingClientRect();
    return { x: x * this.z + r.left - this.scroller.scrollLeft + this.at.x, y: y * this.z + r.top - this.scroller.scrollTop + this.at.y };
  }
  /** Punto dello schermo -> coordinate della pagina e battuta sottostante. */
  hit(clientX: number, clientY: number): { x: number; y: number; box: Box } | null {
    const { x, y } = this.page(clientX, clientY);
    if (!this.systems.length) return null;
    const s = this.systems[this.find(y)];
    if (!s.strips) return null;
    const k = s.strips.findIndex((p, i) => y >= s.top + s.tops[i] && y < s.top + s.tops[i] + p.height);
    const i = s.cols.list.findIndex(c => x >= c.x0 && x < c.x1);
    return k < 0 || i < 0 ? null : { x, y, box: this.box(this.ids[k], s.from + i)! };
  }
  /** Indicazioni modificabili a schermo, con battuta e traccia reali. */
  zones(): Zone[] {
    const [a, b] = this.settle(), out: Zone[] = [];
    for (let i = a; i <= b; i++) {
      const s = this.systems[i];
      for (const h of this.marksOf(s).hots) out.push({ ...h, bar: s.from + h.bar, y: h.y + s.top, track: null });
      s.strips!.forEach((p, k) => { for (const h of p.hots) out.push({ ...h, bar: s.from + h.bar, y: h.y + s.top + s.tops[k], track: this.ids[k] }); });
    }
    return out;
  }
  zone(clientX: number, clientY: number): Zone | null {
    if (!this.ready) return null;
    const { x, y } = this.page(clientX, clientY);
    return this.zones().reverse().find(q => x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h) ?? null;
  }
  visibleBars(): [number, number] {
    const [a, b] = this.settle();
    return [this.systems[a].from, this.systems[b].from + this.systems[b].cols.bars.length - 1];
  }
  /** Ultimo attacco, in qualunque traccia mostrata, non oltre `tick`, e la sua ascissa. */
  onset(bar: number, tick: number) {
    const s = this.systems[this.index(bar)], c = s.cols.list[bar - s.from];
    let t = 0, x = c.x0 + c.lead;
    for (const [k, v] of c.xs) if (k <= tick && k >= t) { t = k; x = v; }
    return { tick: t, x };
  }
  /** Porta a schermo una battuta. */
  /** Porta la battuta in cima allo schermo. */
  showAtTop(track: number, bar: number) {
    const b = this.box(track, bar);
    if (b) { this.scrollTo(b.system === 0 ? 0 : this.systems[b.system].top * this.z + this.offset - 8); this.draw(); }
  }
  reveal(track: number, bar: number) {
    const b = this.box(track, bar);
    if (!b) return;
    const z = this.z, off = this.offset, y0 = b.top * z + off - 12, y1 = b.bottom * z + off + 12, v = this.scroller.scrollTop, H = this.scroller.clientHeight;
    if (y0 < v || b.system === 0) this.scrollTo(b.system === 0 && y1 < H ? 0 : y0);
    else if (y1 > v + H) this.scrollTo(Math.min(y0, y1 - H + 40));
    this.draw();
  }
}
