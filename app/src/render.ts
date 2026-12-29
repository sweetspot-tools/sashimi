import { DIM_LINE, DIM_TEXT, Ink, LineName, TextName } from "./ink";
import { Bar, Beat, Show, Song, Track, barTicks, beatTicks, pitchName, voiceTicks, Q } from "./model";
import { fixedSystems } from "./workspace";
import { fillIn } from "./fill";

// Glifi SMuFL del font Bravura
export const G = {
  clefG: "", clefG8: "", clefF: "", clefF8: "", clefP: "",
  whole: "", half: "", black: "", xHead: "", diamond: "",
  dot: "", flat: "", natural: "", sharp: "", dsharp: "", dflat: "",
  accent: "", staccato: "", marcato: "", fermata: "",
  trill: "", downBow: "", upBow: "", segno: "", coda: "",
  trem1: "", trem2: "", trem3: "",
  met: { 1: "", 2: "", 4: "", 8: "", 16: "", 32: "", 64: "" } as Record<number, string>,
  rest: { 1: "", 2: "", 4: "", 8: "", 16: "", 32: "", 64: "" } as Record<number, string>,
  flagUp: { 8: "", 16: "", 32: "", 64: "" } as Record<number, string>,
  flagDown: { 8: "", 16: "", 32: "", 64: "" } as Record<number, string>,
  dyn: { ppp: "", pp: "", p: "", mp: "", mf: "", f: "", ff: "", fff: "" } as Record<string, string>,
};
const digits = (n: number) => String(n).split("").map(c => String.fromCharCode(0xe080 + +c)).join("");
const r1 = (n: number) => Math.round(n * 10) / 10;

const SP = 8, STAFF = 32, TAB = 11, HW = 9.4;

const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6], FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3];
const keyAlts = (k: number) => {
  const a = [0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < Math.abs(k); i++) a[(k > 0 ? SHARP_ORDER : FLAT_ORDER)[i]] = Math.sign(k);
  return a;
};
export function spell(midi: number, key: number, flip = false) {
  const pc = ((midi % 12) + 12) % 12, ka = keyAlts(key);
  let letter = LETTER_PC.findIndex((p, i) => (p + ka[i] + 12) % 12 === pc), alt = letter < 0 ? 0 : ka[letter];
  if (letter < 0) {
    letter = LETTER_PC.indexOf(pc);
    if (letter < 0) {
      alt = key >= 0 ? 1 : -1;
      letter = LETTER_PC.findIndex(p => (p + alt + 12) % 12 === pc);
    }
  }
  if (flip) {
    for (const [dl, al] of [[1, -1], [-1, 1], [1, -2], [-1, 2]]) {
      const l = (letter + dl + 7) % 7;
      if ((LETTER_PC[l] + al + 12) % 12 === pc) { letter = l; alt = al; break; }
    }
  }
  const natural = midi - alt;
  return { diat: (Math.floor(natural / 12) - 1) * 7 + letter, alt };
}
const ACC: Record<string, string> = { "-2": G.dflat, "-1": G.flat, "0": G.natural, "1": G.sharp, "2": G.dsharp };
// Batteria: nota MIDI → [posizione dal rigo inferiore, testa a croce]
const DRUM: Record<number, [number, boolean]> = {
  35: [1, false], 36: [1, false], 37: [5, true], 38: [5, false], 40: [5, false], 41: [2, false], 43: [2, false], 45: [4, false],
  47: [6, false], 48: [6, false], 50: [7, false], 42: [9, true], 44: [-1, true], 46: [9, true], 49: [10, true], 51: [8, true], 53: [8, true], 57: [11, true], 52: [11, true], 55: [12, true], 56: [7, true], 39: [5, true],
};
const BOTTOM: Record<string, number> = { G: 30, G8: 30, F: 18, F8: 18, P: 0 };

export interface BeatBox { voice: number; index: number; tick: number; x: number }
export interface BarBox {
  x0: number; x1: number; top: number; bottom: number;
  staffTop: number | null; tabTop: number | null; beats: BeatBox[];
  warning?: string;
  /** I silenzi di riempimento delle voci usate ma incomplete: non si selezionano, servono al suggerimento. */
  fills: { x0: number; x1: number; top: number; bottom: number }[];
}
/** Identità numerica di un oggetto immutabile: due battute con lo stesso numero sono uguali. */
let uids = 0;
const uidMap = new WeakMap<object, number>();
const uid = (o: object) => { let n = uidMap.get(o); if (!n) uidMap.set(o, (n = ++uids)); return n; };

/** Spazi di una battuta, comuni a tutte le tracce mostrate. `keyLead` manca a inizio sistema. */
interface Metrics { id: number; onsets: number[]; gaps: number[]; lead: number; keyLead: number; sum: number }
const metricsByKey = new Map<string, Metrics>(), metricsByValue = new Map<string, Metrics>();

function metrics(song: Song, ids: number[], tracksKey: string, m: number): Metrics {
  const bar = song.bars[m], prev = song.bars[m - 1];
  let key = `${tracksKey}|${uid(bar)}|${prev ? `${prev.key},${prev.ts}` : ""}`;
  for (const t of ids) key += "," + uid(song.tracks[t].bars[m]);
  const known = metricsByKey.get(key);
  if (known) return known;
  const set = new Set<number>([0]);
  const cap = barTicks(bar);
  let end = cap;
  const wide = new Set<number>(); // attacchi preceduti da un'alterazione o da un'acciaccatura
  const ka = keyAlts(bar.key);
  for (const t of ids) {
    const tr = song.tracks[t];
    for (const v of tr.bars[m]) {
      let k = 0;
      for (const bt of v) {
        const at = Math.round(k);
        set.add(at);
        if (bt.grace !== undefined || (tr.clef !== "P" && bt.notes.some(n => { const q = spell(tr.strings[n.s] + tr.capo + n.f, bar.key, n.flip); return q.alt !== ka[((q.diat % 7) + 7) % 7]; }))) wide.add(at);
        k += beatTicks(bt);
      }
      k = Math.round(k);
      if (v.length && k < cap) set.add(k);
      end = Math.max(end, k);
    }
  }
  const onsets = [...set].sort((a, c) => a - c);
  const gaps = onsets.map((t, i) => Math.max(19, 33 * (((onsets[i + 1] ?? end) - t) / Q) ** 0.55) + (wide.has(onsets[i + 1]) ? 11 : 0));
  let lead = 17;
  const keyLead = prev && prev.key !== bar.key ? Math.max(Math.abs(bar.key), Math.abs(prev.key)) * 8 + 6 : 0;
  if (prev && String(prev.ts) !== String(bar.ts)) lead += 24;
  if (wide.has(0)) lead += 13;
  if (bar.repeatStart) lead += 8;
  // spazi uguali, stesso oggetto: cambiare un tasto non sposta nulla e non ridisegna le altre tracce
  const value = `${onsets}|${gaps}|${lead}|${keyLead}`;
  let mt = metricsByValue.get(value);
  if (!mt) metricsByValue.set(value, (mt = { id: metricsByValue.size + 1, onsets, gaps, lead, keyLead, sum: gaps.reduce((a, c) => a + c, 0) }));
  metricsByKey.set(key, mt);
  return mt;
}

class Pen {
  ink = new Ink();
  min = 0;
  max = 0;
  constructor(public h: number) { this.max = h; }
  see(y: number) { if (y < this.min) this.min = y; if (y > this.max) this.max = y; }
  /** Vero mentre si disegna una voce sfumata, cioè non quella che si sta scrivendo: ogni suo segno esce in grigio. */
  dim = false;
  private tn(n: TextName): TextName { return this.dim && (DIM_TEXT as readonly string[]).includes(n) ? (`${n}~` as TextName) : n; }
  private ln(n: LineName): LineName { return this.dim && (DIM_LINE as readonly string[]).includes(n) ? (`${n}~` as LineName) : n; }
  g(x: number, y: number, ch: string, size: 32 | 28 | 24 | 20 = 32) { this.ink.text(this.tn(`m${size}`), r1(x), r1(y), ch); }
  t(x: number, y: number, s: string, name: TextName, anchor: "start" | "middle" = "middle") { this.ink.text(this.tn(name), r1(x), r1(y), s, anchor); }
  l(x1: number, y1: number, x2: number, y2: number, name: LineName = "ln") { this.ink.path(this.ln(name), `M${r1(x1)} ${r1(y1)}L${r1(x2)} ${r1(y2)}`); }
  p(d: string, name: LineName) { this.ink.path(this.ln(name), d); }
}
const arc = (x1: number, x2: number, y: number, up: boolean) => {
  const h = (up ? -1 : 1) * Math.min(9, 4 + (x2 - x1) * 0.07), mid = (x1 + x2) / 2;
  return `M${r1(x1)} ${r1(y)}Q${r1(mid)} ${r1(y + h * 1.6)} ${r1(x2)} ${r1(y)}Q${r1(mid)} ${r1(y + h * 1.2)} ${r1(x1)} ${r1(y)}`;
};

interface Placed { bar: number; voice: number; i: number; beat: Beat; tick: number; x: number }

function tupletRuns(beats: Placed[]) {
  const runs: Placed[][] = [];
  let cur: Placed[] = [], acc = 0;
  for (const p of beats) {
    const same = cur.length && p.beat.tup && cur[0].bar === p.bar && cur[0].voice === p.voice && String(cur[0].beat.tup) === String(p.beat.tup);
    if (!same) { if (cur.length) runs.push(cur); cur = []; acc = 0; }
    if (!p.beat.tup) continue;
    cur.push(p);
    acc += beatTicks(p.beat);
    if (acc >= (beatTicks(cur[0].beat) * p.beat.tup[0])) { runs.push(cur); cur = []; acc = 0; }
  }
  if (cur.length) runs.push(cur);
  return runs;
}

function beamGroups(song: Song, beats: Placed[]) {
  const groups: Placed[][] = [];
  let cur: Placed[] = [], slot = -1;
  const flush = () => { if (cur.length > 1) groups.push(cur); cur = []; };
  for (const p of beats) {
    const [n, d] = song.bars[p.bar].ts;
    const unit = d === 8 && n % 3 === 0 ? Q * 1.5 : (Q * 4) / Math.min(d, 4);
    const s = Math.floor(p.tick / unit) + p.bar * 1e4 + p.voice * 1e8;
    if (p.beat.d < 8 || !p.beat.notes.length) { flush(); slot = -1; continue; }
    if (s !== slot) flush();
    slot = s;
    cur.push(p);
  }
  flush();
  return groups;
}

const levels = (d: number) => Math.max(0, Math.log2(d) - 2);

function drawBeams(pen: Pen, pts: { x: number; y: number; d: number }[], up: boolean) {
  const poly = (x1: number, y1: number, x2: number, y2: number) => {
    const h = up ? 4 : -4;
    pen.p(`M${r1(x1)} ${r1(y1)}L${r1(x2)} ${r1(y2)}L${r1(x2)} ${r1(y2 + h)}L${r1(x1)} ${r1(y1 + h)}Z`, "fill");
  };
  const slope = (pts[pts.length - 1].y - pts[0].y) / Math.max(1, pts[pts.length - 1].x - pts[0].x);
  for (let lv = 1; lv <= 4; lv++) {
    const off = (lv - 1) * 6 * (up ? 1 : -1);
    for (let i = 0; i < pts.length; i++) {
      if (levels(pts[i].d) < lv) continue;
      let j = i;
      while (j + 1 < pts.length && levels(pts[j + 1].d) >= lv) j++;
      if (j > i) poly(pts[i].x, pts[i].y + off, pts[j].x, pts[j].y + off);
      else {
        const dx = i ? -8 : 8;
        poly(pts[i].x, pts[i].y + off, pts[i].x + dx, pts[i].y + off + slope * dx);
      }
      i = j;
    }
  }
}

function drawStaff(song: Song, track: Track, placed: Placed[], centers: Map<number, [number, number]>, x0: number): Pen {
  const pen = new Pen(STAFF);
  const bottom = BOTTOM[track.clef], oct = track.clef === "G8" || track.clef === "F8" ? 12 : 0;
  const y = (step: number) => STAFF - step * 4;
  const groups = beamGroups(song, placed);
  const inBeam = new Map<Placed, Placed[]>();
  groups.forEach(g => g.forEach(p => inBeam.set(p, g)));
  const stems = new Map<Placed, { x: number; y: number; from: number }>();
  const acc = new Map<string, number>();
  const last = new Map<string, { x: number; y: number; hopo?: boolean; slide?: string }>();

  const geo = new Map<Placed, { notes: { step: number; alt: number; n: Beat["notes"][0]; x: boolean }[]; up: boolean }>();
  for (const p of placed) {
    const key = song.bars[p.bar].key;
    const notes = p.beat.notes.map(n => {
      if (track.clef === "P") { const d = DRUM[n.f] ?? [4, false]; return { step: d[0], alt: 0, n, x: d[1] }; }
      const s = spell(track.strings[n.s] + track.capo + n.f + oct, key, n.flip);
      return { step: s.diat - bottom, alt: s.alt, n, x: !!n.dead };
    }).sort((a, c) => a.step - c.step);
    const multi = track.bars[p.bar].filter(v => v.some(bt => bt.notes.length)).length > 1;
    const up = multi ? p.voice % 2 === 0 : notes.length ? (notes[0].step + notes[notes.length - 1].step) / 2 < 4 : true;
    geo.set(p, { notes, up });
  }
  for (const g of groups) {
    const all = g.flatMap(p => geo.get(p)!.notes.map(n => n.step));
    const multi = track.bars[g[0].bar].filter(v => v.some(bt => bt.notes.length)).length > 1;
    const up = multi ? g[0].voice % 2 === 0 : (Math.max(...all) + Math.min(...all)) / 2 < 4;
    g.forEach(p => (geo.get(p)!.up = up));
  }

  for (const p of placed) {
    pen.dim = fade(track, p);
    const { notes, up } = geo.get(p)!;
    const bt = p.beat, vshift = track.bars[p.bar].filter(v => v.length).length > 1 ? (p.voice % 2 ? 12 : -8) : 0;
    if (!notes.length) {
      const ry = (bt.d === 1 ? 8 : 16) + vshift;
      pen.g(p.x - 5, ry, G.rest[bt.d]);
      for (let k = 0; k < (bt.dots ?? 0); k++) pen.g(p.x + 8 + k * 5, 12 + vshift, G.dot);
      if (bt.fermata) { pen.g(p.x - 9, -8, G.fermata); pen.see(-22); }
      continue;
    }
    const lo = notes[0].step, hi = notes[notes.length - 1].step;
    for (let s = -2; s >= lo; s -= 2) pen.l(p.x - 8, y(s), p.x + 8, y(s));
    for (let s = 10; s <= hi; s += 2) pen.l(p.x - 8, y(s), p.x + 8, y(s));
    let prevStep = -99, prevShift = false;
    notes.forEach((o, k) => {
      const shift = o.step - prevStep <= 1 && !prevShift;
      prevStep = o.step; prevShift = shift;
      const hx = p.x - HW / 2 + (shift ? (up ? HW - 1 : 1 - HW) : 0), ny = y(o.step);
      const head = o.x ? G.xHead : o.n.harmonic ? G.diamond : bt.d === 1 ? G.whole : bt.d === 2 ? G.half : G.black;
      pen.g(hx - (bt.d === 1 && !o.x ? 2 : 0), ny, head);
      pen.see(ny - 5); pen.see(ny + 5);
      if (o.n.ghost) { pen.t(hx - 4, ny + 4, "(", "paren"); pen.t(hx + HW + 4, ny + 4, ")", "paren"); }
      const ak = `${p.bar}:${o.step}`;
      const cur = acc.get(ak) ?? keyAlts(song.bars[p.bar].key)[(((o.step + bottom) % 7) + 7) % 7];
      if (track.clef !== "P" && !o.n.tie && !o.n.dead && cur !== o.alt) {
        pen.g(hx - 10 - (k % 2 && notes.length > 1 ? 7 : 0), ny, ACC[o.alt]);
        acc.set(ak, o.alt);
      }
      for (let q = 0; q < (bt.dots ?? 0); q++) pen.g(p.x + HW / 2 + 4 + q * 5, ny - (o.step % 2 === 0 ? 4 : 0), G.dot);
      const lk = `${p.voice}:${o.n.s}`, pv = last.get(lk);
      if (o.n.tie) pen.p(arc(pv ? pv.x + 6 : x0 + 4, p.x - 6, ny + (up ? 7 : -7), !up), "fill");
      else if (pv?.hopo) pen.p(arc(pv.x, p.x, (up ? Math.max(pv.y, ny) : Math.min(pv.y, ny)) + (up ? 8 : -8), !up), "fill");
      if (pv?.slide) pen.l(pv.x + 7, pv.y, p.x - 7, ny);
      if (o.n.slide === "out") pen.l(p.x + 7, ny + 1, p.x + 16, ny + 6);
      if (o.n.slide === "in") pen.l(p.x - 16, ny + 6, p.x - 7, ny + 1);
      last.set(lk, { x: p.x, y: ny, hopo: o.n.hopo, slide: o.n.slide === "shift" || o.n.slide === "legato" ? o.n.slide : undefined });
    });
    if (bt.grace !== undefined) {
      const s = spell(track.strings[bt.notes[0].s] + track.capo + bt.grace + oct, song.bars[p.bar].key).diat - bottom;
      pen.g(p.x - 18, y(s), G.black, 20); pen.l(p.x - 12.6, y(s), p.x - 12.6, y(s) - 17); pen.l(p.x - 17, y(s) - 7, p.x - 8, y(s) - 14);
      pen.p(arc(p.x - 15, p.x - 2, y(s) + 5, false), "fill");
      pen.see(y(s) - 18);
    }
    if (bt.d > 1) {
      const sx = up ? p.x + HW / 2 - 0.6 : p.x - HW / 2 + 0.6, len = 28 + Math.max(0, levels(bt.d) - 2) * 6;
      const ey = up ? Math.min(y(hi) - len, 16) : Math.max(y(lo) + len, 16);
      stems.set(p, { x: sx, y: ey, from: up ? y(lo) : y(hi) });
    }
  }
  pen.dim = false;
  for (const g of groups) {
    pen.dim = fade(track, g[0]);
    const up = geo.get(g[0])!.up, st = g.map(p => stems.get(p)!);
    const a = st[0], z = st[st.length - 1];
    const dy = Math.max(-8, Math.min(8, z.y - a.y)), k = dy / Math.max(1, z.x - a.x);
    let base = a.y;
    for (const s of st) { const need = s.y - k * (s.x - a.x); base = up ? Math.min(base, need) : Math.max(base, need); }
    st.forEach(s => (s.y = base + k * (s.x - a.x)));
    drawBeams(pen, st.map((s, i) => ({ x: s.x, y: s.y, d: g[i].beat.d })), up);
  }
  for (const p of placed) {
    pen.dim = fade(track, p);
    const { notes, up } = geo.get(p)!;
    if (!notes.length) continue;
    const s = stems.get(p), bt = p.beat;
    if (s) {
      pen.l(s.x, s.from, s.x, s.y, "stem");
      pen.see(s.y);
      if (bt.d >= 8 && !inBeam.has(p)) pen.g(s.x - 0.6, s.y, (up ? G.flagUp : G.flagDown)[bt.d]);
      if (bt.tremolo) pen.g(s.x, (s.from + s.y) / 2 + (up ? -6 : 6), [G.trem1, G.trem2, G.trem3][bt.tremolo - 1]);
    }
    const first = notes[0].n;
    let ay = up ? y(notes[0].step) + 10 : y(notes[notes.length - 1].step) - 10;
    if (notes.some(o => o.n.staccato)) { pen.g(p.x - 1.5, ay + (up ? 2 : 0), G.staccato); ay += up ? 7 : -7; }
    if (notes.some(o => o.n.accent)) {
      ay = up ? Math.max(ay, STAFF + 8) : Math.min(ay, -6);
      pen.g(p.x - 5, ay + (up ? 5 : 0), first.accent === "heavy" ? G.marcato : G.accent); ay += up ? 9 : -9;
    }
    pen.see(ay);
    if (bt.fermata) { const fy = Math.min(-8, (up && s ? s.y : y(notes[notes.length - 1].step)) - 8); pen.g(p.x - 9, fy, G.fermata); pen.see(fy - 14); }
  }
  for (const run of tupletRuns(placed)) {
    pen.dim = fade(track, run[0]);
    const a = run[0], z = run[run.length - 1], up = geo.get(a)!.up || !a.beat.notes.length;
    const ys = run.map(p => stems.get(p)?.y ?? (up ? 0 : STAFF));
    const ty = up ? Math.min(...ys, 0) - 7 : Math.max(...ys, STAFF) + 14;
    const mid = (a.x + z.x) / 2;
    pen.t(mid, ty, String(a.beat.tup![0]), "tup");
    if (!inBeam.has(a) || inBeam.get(a)!.length !== run.length) {
      const by = ty - 4, e = up ? 5 : -5;
      pen.p(`M${a.x - 5} ${by + e}V${by}H${mid - 7}M${mid + 7} ${by}H${z.x + 7}V${by + e}`, "ln");
    }
    pen.see(up ? ty - 11 : ty + 3);
  }
  pen.dim = false;
  centers.forEach(([c0, c1]) => pen.g((c0 + c1) / 2 - 5, 8, G.rest[1]));
  return pen;
}

type Span = { label: string; wave?: boolean; line?: boolean; glyph?: string; has: (b: Beat) => boolean };
const SPANS: Span[] = [
  { label: "", glyph: G.trill, has: b => b.notes.some(n => n.trill) },
  { label: "", wave: true, has: b => b.notes.some(n => n.vibrato) },
  { label: "let ring", line: true, has: b => b.notes.some(n => n.letRing) },
  { label: "P.M.", line: true, has: b => b.notes.some(n => n.palmMute) },
  { label: "T", has: b => b.hand === "tap" },
  { label: "S", has: b => b.hand === "slap" },
  { label: "P", has: b => b.hand === "pop" },
  { label: "Harm.", has: b => b.notes.some(n => n.harmonic === "natural") },
  { label: "A.H.", has: b => b.notes.some(n => n.harmonic === "artificial") },
  { label: "T.H.", has: b => b.notes.some(n => n.harmonic === "tap") },
  { label: "S.H.", has: b => b.notes.some(n => n.harmonic === "semi") },
  { label: "P.H.", has: b => b.notes.some(n => n.harmonic === "pinch") },
];
export const bendLabel = (q: number) => ({ 1: "¼", 2: "½", 3: "¾", 4: "full", 5: "1¼", 6: "1½", 8: "2" } as Record<number, string>)[q] ?? String(q / 4);

function drawTab(song: Song, track: Track, placed: Placed[], x0: number, rhythm: boolean): Pen {
  const h = (track.strings.length - 1) * TAB, pen = new Pen(h);
  const last = new Map<string, { x: number; f: number; n: Beat["notes"][0] }>();
  for (const p of placed) {
    pen.dim = fade(track, p);
    for (const n of p.beat.notes) {
      const y = n.s * TAB;
      const txt = n.unassigned !== undefined ? `${pitchName(n.unassigned)}${Math.floor(n.unassigned / 12) - 1}` : n.dead ? "X" : n.harmonic ? `<${n.f}>` : n.ghost || n.tie ? `(${n.f})` : String(n.f);
      const w = txt.length * 6.8 + 3, lk = `${p.voice}:${n.s}`, pv = last.get(lk);
      if (pv?.n.hopo && !n.tie) {
        pen.p(arc(pv.x + 2, p.x - 2, y - 6, true), "fill");
        pen.t((pv.x + p.x) / 2, y - 12, n.f >= pv.f ? "H" : "P", "fx"); pen.see(y - 21);
      }
      if (pv?.n.slide === "shift" || pv?.n.slide === "legato") {
        const d = n.f >= pv.f ? 3 : -3;
        pen.l(pv.x + 7, y + d, p.x - 7, y - d);
        if (pv.n.slide === "legato") pen.p(arc(pv.x + 2, p.x - 2, y - 6, true), "fill");
      }
      if (n.slide === "out") pen.l(p.x + w / 2 + 1, y - 2, p.x + w / 2 + 10, y + 4);
      if (n.slide === "in") pen.l(p.x - w / 2 - 10, y + 4, p.x - w / 2 - 1, y - 2);
      pen.ink.rect("bg", r1(p.x - w / 2), y - 5, r1(w), 10);
      pen.t(p.x, y + 4.2, txt, n.unassigned !== undefined ? "fretWarn" : "fret");
      if (p.beat.grace !== undefined && n === p.beat.notes[0]) pen.t(p.x - 14, y + 3, String(p.beat.grace), "grace");
      if (n.bend) {
        const tx = p.x + 17, ty = -9;
        pen.p(`M${r1(p.x + w / 2)} ${y}Q${r1(tx)} ${y} ${r1(tx)} ${ty}`, "bend");
        pen.p(`M${tx - 3} ${ty + 1}L${tx} ${ty - 6}L${tx + 3} ${ty + 1}Z`, "fill");
        pen.t(tx, ty - 8, bendLabel(n.bend), "fx"); pen.see(ty - 18);
      }
      last.set(lk, { x: p.x, f: n.f, n });
    }
    if (p.beat.stroke) { const dn = p.beat.stroke === "down"; pen.g(p.x - (dn ? 4.7 : 2.5), h + 22, dn ? G.downBow : G.upBow, dn ? 28 : 20); pen.see(h + 24); } // stessa altezza (circa 9 px): il glifo "su" è più alto di quello "giù"
  }
  if (rhythm) {
    const sy = h + 12, ey = h + 32, groups = beamGroups(song, placed), inBeam = new Set(groups.flat());
    for (const p of placed) {
      pen.dim = fade(track, p);
      if (!p.beat.notes.length) { pen.g(p.x - 4, h / 2, G.rest[p.beat.d], 28); continue; }
      if (p.beat.d > 1) pen.l(p.x, p.beat.d === 2 ? sy + 9 : sy, p.x, ey, "stem");
      if (p.beat.d >= 8 && !inBeam.has(p)) pen.g(p.x - 0.6, ey, G.flagDown[p.beat.d], 24);
      if (p.beat.dots) pen.g(p.x + 4, ey - 3, G.dot);
    }
    groups.forEach(g => { pen.dim = fade(track, g[0]); drawBeams(pen, g.map(p => ({ x: p.x, y: ey, d: p.beat.d })), false); });
    for (const run of tupletRuns(placed)) { pen.dim = fade(track, run[0]); pen.t((run[0].x + run[run.length - 1].x) / 2, ey + 12, String(run[0].beat.tup![0]), "tup"); }
    pen.dim = false;
    pen.see(ey + 14);
  }
  // effetti sopra la tablatura, una riga per tipo
  let row = pen.min - 7;
  for (const sp of SPANS) {
    const idx = placed.map((p, i) => (sp.has(p.beat) ? i : -1)).filter(i => i >= 0);
    if (!idx.length) continue;
    for (let k = 0; k < idx.length; k++) {
      let j = k;
      if (sp.wave || sp.line) while (j + 1 < idx.length && idx[j + 1] === idx[j] + 1 && placed[idx[j + 1]].voice === placed[idx[j]].voice) j++;
      const a = placed[idx[k]], z = placed[idx[j]], nx = placed[idx[j] + 1];
      pen.dim = fade(track, a);
      const end = nx && nx.voice === z.voice && nx.x > z.x ? Math.min(nx.x - 10, z.x + 60) : z.x + 26;
      if (sp.wave) {
        let d = `M${r1(a.x - 4)} ${r1(row - 3)}`;
        for (let x = a.x - 4, u = 1; x < end; x += 5, u = -u) d += `q2.5 ${u * -4} 5 0`;
        pen.p(d, "wave");
      } else if (sp.glyph) pen.g(a.x - 6, row, sp.glyph, 24);
      else {
        pen.t(a.x - 5, row, sp.label, "fxit", "start");
        const lx = a.x - 5 + sp.label.length * 5.6 + 4;
        if (sp.line && j > k && z.x + 5 > lx) pen.p(`M${r1(lx)} ${r1(row - 3)}H${r1(z.x + 5)}v5`, "dash");
      }
      k = j;
    }
    row -= 13;
  }
  pen.dim = false;
  pen.see(row + 2);
  void x0;
  return pen;
}

/** Zona cliccabile che apre la modifica di un'indicazione. `bar` è contata dall'inizio del sistema. */
export interface Hot { /** Si attiva solo con il doppio clic: il clic singolo resta alla battuta. */ dbl?: boolean; cmd: string; bar: number; x: number; y: number; w: number; h: number; tip: string; at?: [number, number] }
const hot = (cmd: string, bar: number, x: number, y: number, w: number, h: number, tip: string, at?: [number, number]): Hot => ({ cmd, bar, x, y, w, h, tip, at });

/* ---------- sistemi e righi ---------- */

interface Col { x0: number; x1: number; xs: Map<number, number>; lead: number }
/** Disposizione orizzontale di un sistema. Le battute sono numerate dall'inizio del sistema, così inserirne una prima non cambia nulla. */
export interface Cols {
  id: number; bars: Bar[]; prev?: Bar; list: Col[]; right: number; head: number; width: number;
  first: boolean; last: boolean; multi: boolean; marks: number; endings: number;
  /** Battute che aprono la ripetizione di una sezione collegata. */
  rep: boolean[];
}
/** Un rigo, cioè una traccia in un sistema, in coordinate proprie. */
export interface Strip {
  ink: Ink; hots: Hot[]; height: number; advance: number; gTop: number; gBot: number; numY: number;
  boxes: BarBox[]; used: number;
}
export const left = (multi: boolean) => (multi ? 26 : 14);
const R = 14;
const colsByKey = new Map<string, Cols>();
const strips = new Map<string, Strip>();
let generation = 0, colIds = 0;

/** Che cosa si vede di una traccia: chi disegna lo chiede qui, e l'applicazione lo lega alla scelta personale (`workspace.ts:showOf`). */
export const display = { of: (t: Track): Show => t.show };
const trackKey = (t: Track) => `${t.kind}|${t.clef}|${display.of(t)}|${t.capo}|${t.strings}|${t.color}|${t.name}`;

/** Va a capo e dispone le battute: costa poco, il disegno dei righi è a parte. */
/** `perSystem` > 0 fissa quante battute stanno in un sistema (`workspace.ts:fixedSystems`); 0 lascia andare a capo da sé. */
export function breakSystems(song: Song, ids: number[], width: number, perSystem = 0): { from: number; cols: Cols }[] {
  if (metricsByKey.size > 40000) metricsByKey.clear();
  if (colsByKey.size > 4000) colsByKey.clear();
  generation++;
  const multi = ids.length > 1, L = left(multi), out: { from: number; cols: Cols }[] = [], N = song.bars.length;
  const systemEnd = new Map<number, number>(perSystem > 0 ? fixedSystems(song.bars, perSystem) : []), fixedLayout = systemEnd.size > 0;
  const firstOf = new Map<string, number>();
  song.bars.forEach((b, i) => { if (b.link && !firstOf.has(b.link)) firstOf.set(b.link, i); });
  const tracksKey = ids.map(i => { const t = song.tracks[i]; return `${t.clef === "P"}${t.capo}/${t.strings}`; }).join(";");
  for (let m = 0; m < N; ) {
    const key = song.bars[m].key, head = 43 + Math.abs(key) * 8 + (m === 0 ? 20 : 0), ms: Metrics[] = [], leads: number[] = [];
    let used = head;
    const lastBar = fixedLayout ? systemEnd.get(m) ?? N - 1 : N - 1;
    while (m + ms.length <= lastBar) {
      const mt = metrics(song, ids, tracksKey, m + ms.length), lead = mt.lead + (ms.length ? mt.keyLead : 0), natural = lead + mt.sum + 4;
      if (ms.length && !fixedLayout && used + natural > width - L - R) break;
      ms.push(mt); leads.push(lead); used += natural;
    }
    const last = m + ms.length >= N, prev = song.bars[m - 1], bars = song.bars.slice(m, m + ms.length);
    const rep = bars.map((b, i) => !!b.link && firstOf.get(b.link) !== m + i);
    const ck = `${width}|${multi}|${m === 0}|${last}|${prev ? uid(prev) : 0}|${ms.map(x => x.id)}|${bars.map(uid)}|${rep.map(Number).join("")}`;
    let cols = colsByKey.get(ck);
    if (!cols) {
      const fixed = leads.reduce((a, c) => a + c + 4, 0), flex = used - head - fixed;
      let k = (width - L - R - head - fixed) / Math.max(1, flex);
      if (last) k = Math.min(k, 1.45);
      if (k < 0.5) k = 0.5;
      let x = L + head;
      const list = ms.map((mt, i) => {
        const x0 = x, xs = new Map<number, number>();
        let cx = x0 + leads[i];
        mt.onsets.forEach((t, q) => { xs.set(t, cx); cx += mt.gaps[q] * k; });
        x = cx + 4;
        return { x0, x1: x, xs, lead: leads[i] };
      });
      colsByKey.set(ck, (cols = {
        id: ++colIds, bars, prev, list, rep, right: x, head, width, first: m === 0, last, multi,
        marks: bars.some(b => b.section || b.tempo || b.sign) ? 24 : 0, endings: bars.some(b => b.ending) ? 18 : 0,
      }));
    }
    out.push({ from: m, cols });
    m += ms.length;
  }
  return out;
}

const fade = (_track: Track, p: { voice: number }) => voiceFocus.v !== null && p.voice !== voiceFocus.v;
/** La voce da mettere in evidenza: le altre si sfumano. `null` le mostra tutte uguali. */
export const voiceFocus = { v: null as number | null };
const stripKey = (tr: Track, cols: Cols, from: number, top: boolean) => {
  let k = `${cols.id}|${top}|${trackKey(tr)}|`, poly = false;
  for (let i = 0; i < cols.bars.length; i++) { const c = tr.bars[from + i]; k += uid(c) + ","; if (c.filter(v => v.some(b => b.notes.length)).length > 1) poly = true; }
  return poly || (voiceFocus.v ?? 0) > 0 ? k + `f${voiceFocus.v}` : k;
};
// altezza dell'ultimo rigo in cui si è vista una battuta: ottima stima per i sistemi non ancora disegnati
const seenHeight = new WeakMap<object, number>();
export function estimate(tr: Track, cols: Cols, from: number, top: boolean): { strip?: Strip; advance: number } {
  const strip = strips.get(stripKey(tr, cols, from, top));
  if (strip) { strip.used = generation; return { strip, advance: strip.advance }; }
  let h = 0;
  for (let i = 0; i < cols.bars.length; i++) h = Math.max(h, seenHeight.get(tr.bars[from + i]) ?? 0);
  const show = display.of(tr);
  return { advance: h || (show !== "tab" ? 62 : 0) + (show !== "staff" ? (tr.strings.length - 1) * TAB + 34 : 0) };
}
/** Toglie dalla memoria i righi non più usati da un po'. */
export function forget(live: number) {
  if (strips.size < Math.max(600, live * 4)) return;
  for (const [k, v] of strips) if (v.used < generation - 40) strips.delete(k);
}

export function drawStrip(tr: Track, cols: Cols, from: number, isTop: boolean): Strip {
  const key0 = stripKey(tr, cols, from, isTop), known = strips.get(key0);
  if (known) { known.used = generation; return known; }
  const hots: Hot[] = [], out = new Ink(), boxes: BarBox[] = [];
  const { bars, list, multi, head, right, width } = cols, L = left(multi), cells = bars.map((_, i) => tr.bars[from + i]);
  const song = { bars } as Song, track = { ...tr, bars: cells };
  const placed: Placed[] = [], centers = new Map<number, [number, number]>(), boxBeats: BeatBox[][] = bars.map(() => []);
  const maxV = Math.max(...cells.map(c => c.length));
  for (let v = 0; v < maxV; v++) list.forEach((c, m) => {
    const arr = cells[m][v] ?? [], bb = boxBeats[m];
    let t = 0;
    arr.forEach((beat, i) => {
      const q = Math.round(t), bx = c.xs.get(q)!;
      placed.push({ bar: m, voice: v, i, beat, tick: q, x: bx });
      bb.push({ voice: v, index: i, tick: q, x: bx });
      t += beatTicks(beat);
    });
    if (v === 0 && !cells[m].some(q => q.length)) centers.set(m, [c.x0 + c.lead - 10, c.x1]);
    t = Math.round(t);
    if (t < barTicks(bars[m])) bb.push({ voice: v, index: arr.length, tick: t, x: c.xs.get(t) ?? c.x0 + c.lead });
  });
  const show = display.of(tr);
  const staff = show !== "tab" ? drawStaff(song, track, placed, centers, L + head) : null;
  const tab = show !== "staff" ? drawTab(song, track, placed, L + head, !staff) : null;
  const hasUp = placed.some(p => p.beat.chord || p.beat.text), hasDyn = placed.some(p => p.beat.dyn || p.beat.hairpin);
  let Y = hasUp ? 18 : 0;
  const upY = Y - 5;
  let staffTop: number | null = null, tabTop: number | null = null;
  if (staff) { staffTop = Math.round(Y - staff.min) + (isTop && staff.min < -4 ? 13 : 5); Y = staffTop + staff.max + 5; }
  if (hasDyn) Y += 20;
  const dynY = Y - 6;
  if (tab) { tabTop = Math.round(Y - tab.min) + 5; Y = tabTop + tab.max + 8; }
  Y = Math.ceil(Y);
  const tabH = (tr.strings.length - 1) * TAB, gTop = staffTop ?? tabTop!, gBot = tabTop !== null ? tabTop + tabH : staffTop! + STAFF;

  if (staff) {
    const sTop = staffTop!;
    let d = "";
    for (let i = 0; i < 5; i++) d += `M${L} ${r1(sTop + i * SP)}H${r1(right)}`;
    out.path("sl", d);
    const cl = tr.clef, cy = sTop + (cl[0] === "G" ? 24 : cl[0] === "F" ? 8 : 16);
    out.text("m32", L + 5, r1(cy), { G: G.clefG, G8: G.clefG8, F: G.clefF, F8: G.clefF8, P: G.clefP }[cl]);
    if (cl !== "P") hots.push(hot("clef", 0, L + 2, sTop - 8, 30, STAFF + 16, "Cambia la chiave"));
    const sig = (kk: number, sx: number, nat = false) => {
      if (cl === "P") return;
      const steps = kk > 0 ? [8, 5, 9, 6, 3, 7, 4] : [4, 7, 3, 6, 2, 5, 1], dd = cl[0] === "F" ? -2 : 0;
      for (let i = 0; i < Math.abs(kk); i++)
        out.text("m24", r1(sx + i * 7), r1(sTop + STAFF - (steps[i] + dd) * 4), nat ? G.natural : kk > 0 ? G.sharp : G.flat);
    };
    const key = bars[0].key;
    sig(key, L + 34);
    const time = (ts: [number, number], tx: number) => {
      for (const [n, ty] of [[ts[0], 8], [ts[1], 24]])
        out.text("m32", r1(tx), r1(sTop + ty), digits(n), "middle");
    };
    if (cols.first) { time(bars[0].ts, L + head - 8); hots.push(hot("ts", 0, L + head - 18, sTop - 2, 20, STAFF + 4, "Modifica il tempo della battuta")); }
    if (key && cl !== "P") hots.push(hot("key", 0, L + 32, sTop - 4, Math.abs(key) * 7 + 2, STAFF + 8, "Modifica la tonalità"));
    list.forEach((c, i) => {
      const bar = bars[i], prev = i ? bars[i - 1] : cols.prev;
      let sx = c.x0 + 8;
      if (i && prev && prev.key !== bar.key) { const kk = bar.key || prev.key; hots.push(hot("key", i, sx - 2, sTop - 4, Math.abs(kk) * 8 + 4, STAFF + 8, "Modifica la tonalità")); sig(kk, sx, !bar.key); sx += Math.abs(kk) * 8 + 6; }
      if (prev && String(prev.ts) !== String(bar.ts)) { time(bar.ts, sx + 8); hots.push(hot("ts", i, sx - 2, sTop - 2, 20, STAFF + 4, "Modifica il tempo della battuta")); }
    });
    out.add(staff.ink, r1(sTop));
  }
  if (tab) {
    let d = "";
    for (let i = 0; i < tr.strings.length; i++) d += `M${L} ${r1(tabTop! + i * TAB)}H${r1(right)}`;
    out.path("sl", d);
    "TAB".split("").forEach((c, i) => out.text("tabclef", L + 14, r1(tabTop! + tabH / 2 - 7 + i * 11.5), c, "middle"));
    out.add(tab.ink, r1(tabTop!));
  }
  const at = (p: Placed): [number, number] => [p.voice, p.i];
  for (const p of placed) {
    if (p.beat.chord) out.text("chord", r1(p.x - 5), r1(upY), p.beat.chord), hots.push(hot("chord", p.bar, p.x - 7, upY - 12, p.beat.chord.length * 8 + 6, 16, "Modifica la sigla", at(p)));
    const over = !!p.beat.text && p.x + p.beat.text.length * 6.2 > width - R;
    if (p.beat.text) out.text("txt", over ? width - R : r1(p.x - 5), r1(upY - (p.beat.chord ? 13 : 0)), p.beat.text, over ? "end" : "start"), hots.push(hot("text", p.bar, Math.max(L, Math.min(p.x - 7, width - R - p.beat.text.length * 6.5)), upY - (p.beat.chord ? 25 : 12), p.beat.text.length * 6.5 + 6, 16, "Modifica il testo", at(p)));
    if (p.beat.dyn) out.text(fade(track, p) ? "m22~" : "m22", r1(p.x - 5), r1(dynY), G.dyn[p.beat.dyn]);
  }
  for (let i = 0; i < placed.length; i++) {
    const kind = placed[i].beat.hairpin;
    if (!kind) continue;
    let j = i;
    while (placed[j + 1]?.beat.hairpin === kind && placed[j + 1].voice === placed[i].voice) j++;
    const a = r1(placed[i].x + (placed[i].beat.dyn ? 14 : 0)), z = r1(placed[j].x + 18), yy = dynY - 4;
    out.path("ln", kind === "cresc" ? `M${z} ${r1(yy - 5)}L${a} ${r1(yy)}L${z} ${r1(yy + 5)}` : `M${a} ${r1(yy - 5)}L${z} ${r1(yy)}L${a} ${r1(yy + 5)}`);
    i = j;
  }
  // stanghette e diagnostica
  const segs: [number, number][] = [];
  if (staff) segs.push([staffTop!, staffTop! + STAFF]);
  if (tab) segs.push([tabTop!, tabTop! + tabH]);
  const warnings: string[] = [];
  let thin = "", thick = "";
  list.forEach((c, i) => {
    const bar = bars[i], end = cols.last && i === bars.length - 1;
    if (bar.repeatEnd && segs.length) hots.push({ ...hot("repEnd", i, c.x1 - 16, segs[0][0], 18, segs[segs.length - 1][1] - segs[0][0], "Doppio clic: modifica il numero di ripetizioni"), dbl: true });
    for (const [a0, z0] of segs) {
      const a = r1(a0), z = r1(z0), dots = (x: number) => { for (const q of [-1, 1]) out.dot(r1(x), r1((a0 + z0) / 2 + q * (z0 - a0) * 0.13), 2); };
      if (bar.repeatEnd || end) {
        thin += `M${r1(c.x1 - 6)} ${a}V${z}`; thick += `M${r1(c.x1 - 1.7)} ${a}V${z}`;
        if (bar.repeatEnd) dots(c.x1 - 11);
      } else {
        thin += `M${r1(c.x1)} ${a}V${z}`;
        if (bar.double) thin += `M${r1(c.x1 - 3.5)} ${a}V${z}`;
      }
      if (bar.repeatStart) { thick += `M${r1(c.x0 + 2)} ${a}V${z}`; thin += `M${r1(c.x0 + 6.5)} ${a}V${z}`; dots(c.x0 + 11); }
    }
    const cap = barTicks(bar), wrong = cells[i].filter(v => v.length && voiceTicks(v) !== cap);
    // il silenzio che manca a ogni voce usata: un contorno tratteggiato e sbiadito, mai una pausa; la voce con la battuta più lunga di sé nel levare fa da misura
    const fills: BarBox["fills"] = [], span = bar.pickup ? Math.max(0, ...cells[i].map(v => voiceTicks(v))) : cap, used = cells[i].filter(v => v.length).length;
    cells[i].forEach((_, v) => {
      const gap = fillIn(cells[i], v, span);
      if (!gap) return;
      const x0 = (c.xs.get(gap.at) ?? c.x0 + c.lead) + 5, x1 = c.x1 - 7;
      if (x1 - x0 < 6) return;
      const mid = staffTop !== null ? staffTop + STAFF / 2 : tabTop! + tabH / 2;
      const y = mid + (used > 1 ? (v % 2 ? 7 : -7) : 0), top = r1(y - 4), bottom = r1(y + 4), r = 3;
      out.path("gap", `M${r1(x0 + r)} ${top}H${r1(x1 - r)}a${r} ${r} 0 0 1 ${r} ${r}V${r1(bottom - r)}a${r} ${r} 0 0 1 ${-r} ${r}H${r1(x0 + r)}a${r} ${r} 0 0 1 ${-r} ${-r}V${r1(top + r)}a${r} ${r} 0 0 1 ${r} ${-r}z`);
      fills.push({ x0: r1(x0), x1: r1(x1), top, bottom });
    });
    if (wrong.length) {
      const more = wrong.some(v => voiceTicks(v) > cap);
      out.rect(more ? "over" : "under", r1(c.x0 + 1), r1(gTop - 1), r1(c.x1 - c.x0 - 2), r1(gBot - gTop + 2));
      warnings[i] = more ? "Battuta con troppe note" : "Battuta incompleta";
    }
    boxes.push({ x0: c.x0, x1: c.x1, top: 0, bottom: Y, staffTop, tabTop, beats: boxBeats[i], warning: warnings[i], fills });
  });
  out.path("thin", `${thin}M${L} ${r1(gTop)}V${r1(gBot)}`);
  if (thick) out.path("thick", thick);
  if (multi) out.aside(12, r1((gTop + gBot) / 2), tr.name);
  const strip: Strip = { ink: out, hots, height: Y, advance: Y + (multi ? 12 : 4), gTop, gBot, numY: gTop - 5 + (staff && staff.min < -4 ? staff.min : 0), boxes, used: generation };
  for (const c of cells) seenHeight.set(c, strip.advance);
  strips.set(key0, strip);
  return strip;
}

/** Numeri di battuta, sezioni, velocità, finali: ciò che sta sopra il primo rigo. `tops` sono le posizioni dei righi. */
export function drawMarks(cols: Cols, from: number, list: Strip[], tops: number[]): { ink: Ink; hots: Hot[] } {
  const hots: Hot[] = [], out = new Ink(), { bars, width, multi } = cols, L = left(multi), top = list[0], t0 = tops[0];
  const markY = cols.marks - 6, endY = cols.marks + cols.endings - 15, sysTop = t0 + top.gTop, n = list.length - 1;
  cols.list.forEach((c, i) => {
    const bar = bars[i];
    out.text("num", r1(c.x0 + (i ? 2 : 4)), r1(t0 + top.numY), String(from + i + 1));
    // le indicazioni vicine al margine destro rientrano nella pagina
    const tied = bar.section && bar.link ? 14 : 0; // spazio per il segno di sezione collegata
    const shut = bar.section && bar.frozen ? 14 : 0; // e per il lucchetto di una sezione bloccata
    let mx = Math.min(c.x0 + 2, width - R - (bar.section ? bar.section.length * 7.4 + 24 + tied + shut : 0) - (bar.tempo ? 54 : 0));
    if (bar.section) {
      const w = bar.section.length * 7.4 + 14 + tied + shut;
      out.rect("secbox", r1(mx), r1(markY - 13), r1(w), 17); out.text("sec", r1(mx + (w + tied - shut) / 2), r1(markY), bar.section, "middle");
      if (shut) { const x = r1(mx + w - 12), y = r1(markY - 4.5); out.path("chain", `M${x + 2} ${y - 1}h7v5.5h-7zM${x + 3.5} ${y - 1}v-2a2 2 0 0 1 4 0v2M${x + 5.5} ${y + 1}v1.8`); }
      if (tied && cols.rep[i]) { const x = r1(mx + 6), y = r1(markY - 4.5); out.path("chain", `M${x + 2} ${y - 1}h7v5.5h-7zM${x + 3.5} ${y - 1}v-2a2 2 0 0 1 4 0v2`); }
      else if (tied) { const x = r1(mx + 6), y = r1(markY - 4.5); out.path("chain", `M${x + 5} ${y - 2.5}H${x + 2.5}a2.5 2.5 0 0 0 0 5H${x + 5}M${x + 6} ${y - 2.5}H${x + 8.5}a2.5 2.5 0 0 1 0 5H${x + 6}M${x + 3.5} ${y}H${x + 7.5}`); }
      hots.push(hot("section", i, mx, markY - 13, w, 17, bar.frozen ? "Sezione bloccata: si sblocca dal menu Battuta" : bar.link ? "Sezione collegata: ogni modifica vale anche per le altre occorrenze, oppure si sgancia" : "Modifica la sezione"));
      mx += w + 10;
    }
    if (bar.tempo) { out.text("m19", r1(mx), r1(markY), G.met[4]); out.text("tempo", r1(mx + 11), r1(markY), `= ${+bar.tempo.toFixed(2)}`); hots.push(hot("tempo", i, mx - 3, markY - 16, 54, 21, "Modifica la velocità")); mx += 60; }
    if (bar.sign) out.text("m22", r1(mx), r1(markY), G[bar.sign]);
    if (bar.ending) out.path("ln", `M${r1(c.x0 + 2)} ${r1(endY + 13)}V${r1(endY)}H${r1(c.x1 - 3)}`), out.text("fx", r1(c.x0 + 7), r1(endY + 11), i && String(bar.ending) === String(bars[i - 1].ending) ? "" : bar.ending.join(", ") + "."), hots.push(hot("ending", i, c.x0 + 2, endY, 34, 13, "Modifica il finale alternativo"));
    if (bar.repeatEnd && bar.repeatEnd > 2) out.text("fx", r1(c.x1 - 4), r1(sysTop - 5), `×${bar.repeatEnd}`, "end");
  });
  if (multi) out.path("thick", `M${L - 4} ${r1(sysTop)}V${r1(tops[n] + list[n].gBot)}`);
  return { ink: out, hots };
}
export const header = (song: Song, width: number) => {
  const ink = new Ink();
  ink.text("title", width / 2, 42, song.title, "middle");
  ink.text("artist", width / 2, 64, song.artist, "middle");
  return ink;
};
