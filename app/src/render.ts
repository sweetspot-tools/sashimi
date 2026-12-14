import { Beat, Song, Track, barTicks, beatTicks, voiceTicks, Q } from "./model";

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
const esc = (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const r1 = (n: number) => Math.round(n * 10) / 10;

const SP = 8, STAFF = 32, TAB = 11, HW = 9.4;

const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6], FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3];
const keyAlts = (k: number) => {
  const a = [0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < Math.abs(k); i++) a[(k > 0 ? SHARP_ORDER : FLAT_ORDER)[i]] = Math.sign(k);
  return a;
};
function spell(midi: number, key: number, flip = false) {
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
  track: number; bar: number; x0: number; x1: number; top: number; bottom: number;
  staffTop: number | null; tabTop: number | null; beats: BeatBox[]; system: number;
}
export interface Layout { svg: string; width: number; height: number; boxes: BarBox[]; systems: { top: number; bottom: number }[] }

interface Metrics { onsets: number[]; gaps: number[]; lead: number; natural: number }

function metrics(song: Song, ids: number[], m: number, first: boolean): Metrics {
  const set = new Set<number>([0]);
  const cap = barTicks(song.bars[m]);
  let end = cap;
  const wide = new Set<number>(); // attacchi preceduti da un'alterazione o da un'acciaccatura
  const ka = keyAlts(song.bars[m].key);
  for (const t of ids) for (const v of song.tracks[t].bars[m]) {
    let k = 0;
    for (const bt of v) {
      set.add(Math.round(k));
      const tr = song.tracks[t];
      if (bt.grace !== undefined || (tr.clef !== "P" && bt.notes.some(n => { const q = spell(tr.strings[n.s] + tr.capo + n.f, song.bars[m].key, n.flip); return q.alt !== ka[((q.diat % 7) + 7) % 7]; }))) wide.add(Math.round(k));
      k += beatTicks(bt);
    }
    k = Math.round(k);
    if (v.length && k < cap) set.add(k);
    end = Math.max(end, k);
  }
  const onsets = [...set].sort((a, c) => a - c);
  const gaps = onsets.map((t, i) => Math.max(19, 33 * (((onsets[i + 1] ?? end) - t) / Q) ** 0.55) + (wide.has(onsets[i + 1]) ? 11 : 0));
  const bar = song.bars[m], prev = song.bars[m - 1];
  let lead = 17;
  if (!first && prev && prev.key !== bar.key) lead += Math.max(Math.abs(bar.key), Math.abs(prev.key)) * 8 + 6;
  if (prev && String(prev.ts) !== String(bar.ts)) lead += 24;
  if (wide.has(0)) lead += 13;
  if (bar.repeatStart) lead += 8;
  return { onsets, gaps, lead, natural: lead + gaps.reduce((a, c) => a + c, 0) + 4 };
}

class Pen {
  out: string[] = [];
  min = 0;
  max = 0;
  constructor(public h: number) { this.max = h; }
  see(y: number) { if (y < this.min) this.min = y; if (y > this.max) this.max = y; }
  g(x: number, y: number, ch: string, cls = "", size = 32) {
    this.out.push(`<text class="m ${cls}" x="${r1(x)}" y="${r1(y)}" font-size="${size}">${ch}</text>`);
  }
  t(x: number, y: number, s: string, cls = "", anchor = "middle") {
    this.out.push(`<text class="${cls}" x="${r1(x)}" y="${r1(y)}" text-anchor="${anchor}">${esc(s)}</text>`);
  }
  l(x1: number, y1: number, x2: number, y2: number, cls = "ln") {
    this.out.push(`<path class="${cls}" d="M${r1(x1)} ${r1(y1)}L${r1(x2)} ${r1(y2)}"/>`);
  }
  p(d: string, cls: string) { this.out.push(`<path class="${cls}" d="${d}"/>`); }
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
      pen.g(p.x - 18, y(s), G.black, "", 20); pen.l(p.x - 12.6, y(s), p.x - 12.6, y(s) - 17); pen.l(p.x - 17, y(s) - 7, p.x - 8, y(s) - 14);
      pen.p(arc(p.x - 15, p.x - 2, y(s) + 5, false), "fill");
      pen.see(y(s) - 18);
    }
    if (bt.d > 1) {
      const sx = up ? p.x + HW / 2 - 0.6 : p.x - HW / 2 + 0.6, len = 28 + Math.max(0, levels(bt.d) - 2) * 6;
      const ey = up ? Math.min(y(hi) - len, 16) : Math.max(y(lo) + len, 16);
      stems.set(p, { x: sx, y: ey, from: up ? y(lo) : y(hi) });
    }
  }
  for (const g of groups) {
    const up = geo.get(g[0])!.up, st = g.map(p => stems.get(p)!);
    const a = st[0], z = st[st.length - 1];
    const dy = Math.max(-8, Math.min(8, z.y - a.y)), k = dy / Math.max(1, z.x - a.x);
    let base = a.y;
    for (const s of st) { const need = s.y - k * (s.x - a.x); base = up ? Math.min(base, need) : Math.max(base, need); }
    st.forEach(s => (s.y = base + k * (s.x - a.x)));
    drawBeams(pen, st.map((s, i) => ({ x: s.x, y: s.y, d: g[i].beat.d })), up);
  }
  for (const p of placed) {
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
    for (const n of p.beat.notes) {
      const y = n.s * TAB;
      const txt = n.dead ? "X" : n.harmonic ? `<${n.f}>` : n.ghost || n.tie ? `(${n.f})` : String(n.f);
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
      pen.out.push(`<rect class="paperbg" x="${r1(p.x - w / 2)}" y="${y - 5}" width="${r1(w)}" height="10"/>`);
      pen.t(p.x, y + 4.2, txt, "fret" + (p.voice ? " v2" : ""));
      if (p.beat.grace !== undefined && n === p.beat.notes[0]) pen.t(p.x - 14, y + 3, String(p.beat.grace), "fret gr");
      if (n.bend) {
        const tx = p.x + 17, ty = -9;
        pen.p(`M${r1(p.x + w / 2)} ${y}Q${r1(tx)} ${y} ${r1(tx)} ${ty}`, "ln");
        pen.p(`M${tx - 3} ${ty + 1}L${tx} ${ty - 6}L${tx + 3} ${ty + 1}Z`, "fill");
        pen.t(tx, ty - 8, bendLabel(n.bend), "fx"); pen.see(ty - 18);
      }
      last.set(lk, { x: p.x, f: n.f, n });
    }
    if (p.beat.stroke) { pen.g(p.x - 4, h + 22, p.beat.stroke === "down" ? G.downBow : G.upBow, "", 24); pen.see(h + 24); }
  }
  if (rhythm) {
    const sy = h + 12, ey = h + 32, groups = beamGroups(song, placed), inBeam = new Set(groups.flat());
    for (const p of placed) {
      if (!p.beat.notes.length) { pen.g(p.x - 4, h / 2, G.rest[p.beat.d], "", 28); continue; }
      if (p.beat.d > 1) pen.l(p.x, p.beat.d === 2 ? sy + 9 : sy, p.x, ey, "stem");
      if (p.beat.d >= 8 && !inBeam.has(p)) pen.g(p.x - 0.6, ey, G.flagDown[p.beat.d], "", 24);
      if (p.beat.dots) pen.g(p.x + 4, ey - 3, G.dot);
    }
    groups.forEach(g => drawBeams(pen, g.map(p => ({ x: p.x, y: ey, d: p.beat.d })), false));
    for (const run of tupletRuns(placed)) pen.t((run[0].x + run[run.length - 1].x) / 2, ey + 12, String(run[0].beat.tup![0]), "tup");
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
      const end = nx && nx.voice === z.voice && nx.x > z.x ? Math.min(nx.x - 10, z.x + 60) : z.x + 26;
      if (sp.wave) {
        let d = `M${r1(a.x - 4)} ${r1(row - 3)}`;
        for (let x = a.x - 4, u = 1; x < end; x += 5, u = -u) d += `q2.5 ${u * -4} 5 0`;
        pen.p(d, "wave");
      } else if (sp.glyph) pen.g(a.x - 6, row, sp.glyph, "", 24);
      else {
        pen.t(a.x - 5, row, sp.label, "fx it", "start");
        const lx = a.x - 5 + sp.label.length * 5.6 + 4;
        if (sp.line && j > k && z.x + 5 > lx) pen.p(`M${r1(lx)} ${r1(row - 3)}H${r1(z.x + 5)}v5`, "dash");
      }
      k = j;
    }
    row -= 13;
  }
  pen.see(row + 2);
  void x0;
  return pen;
}

/** Zona cliccabile che apre la modifica di un'indicazione. */
const hot = (cmd: string, bar: number, x: number, y: number, w: number, h: number, tip: string, beat = "") =>
  `<rect class="hot" data-ed="${cmd}" data-bar="${bar}"${beat} x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" rx="3"><title>${tip}</title></rect>`;

export function layoutScore(song: Song, ids: number[], width: number, activeVoice: number): Layout {
  const hots: string[] = [];
  const out: string[] = [], boxes: BarBox[] = [], systems: { top: number; bottom: number }[] = [];
  const multi = ids.length > 1, L = multi ? 26 : 14, R = 14;
  let Y = 96, m = 0;
  out.push(`<text class="title" x="${width / 2}" y="42" text-anchor="middle">${esc(song.title)}</text>`);
  out.push(`<text class="artist" x="${width / 2}" y="64" text-anchor="middle">${esc(song.artist)}</text>`);
  while (m < song.bars.length) {
    const key = song.bars[m].key, head = 43 + Math.abs(key) * 8 + (m === 0 ? 20 : 0);
    const ms: Metrics[] = [];
    let used = head;
    while (m + ms.length < song.bars.length) {
      const i = m + ms.length, mt = metrics(song, ids, i, ms.length === 0);
      if (ms.length && used + mt.natural > width - L - R) break;
      ms.push(mt); used += mt.natural;
    }
    const isLast = m + ms.length >= song.bars.length;
    const leads = ms.reduce((a, c) => a + c.lead + 4, 0), flex = used - head - leads;
    let k = (width - L - R - head - leads) / Math.max(1, flex);
    if (isLast) k = Math.min(k, 1.45);
    if (k < 0.5) k = 0.5;
    // posizioni orizzontali
    let x = L + head;
    const cols = ms.map((mt, i) => {
      const x0 = x, xs = new Map<number, number>();
      let cx = x0 + mt.lead;
      mt.onsets.forEach((t, q) => { xs.set(t, cx); cx += mt.gaps[q] * k; });
      x = cx + 4;
      return { bar: m + i, x0, x1: x, xs, lead: mt.lead };
    });
    const right = x;
    // fascia superiore comune
    const top = Y;
    const anyEnding = cols.some(c => song.bars[c.bar].ending), anyMark = cols.some(c => { const b = song.bars[c.bar]; return b.section || b.tempo || b.sign; });
    if (anyMark) Y += 24;
    const markY = Y - 6;
    if (anyEnding) Y += 18;
    const endY = Y - 15;
    const sysIndex = systems.length;
    let sysTop: number | null = null, sysBottom = 0;
    for (const id of ids) {
      const tr = song.tracks[id];
      const placed: Placed[] = [], centers = new Map<number, [number, number]>();
      const boxBeats = new Map<number, BeatBox[]>();
      const maxV = Math.max(...cols.map(c => tr.bars[c.bar].length));
      for (let v = 0; v < maxV; v++) for (const c of cols) {
        const arr = tr.bars[c.bar][v] ?? [], bb = boxBeats.get(c.bar) ?? [];
        boxBeats.set(c.bar, bb);
        let t = 0;
        arr.forEach((beat, i) => {
          const q = Math.round(t), bx = c.xs.get(q)!;
          placed.push({ bar: c.bar, voice: v, i, beat, tick: q, x: bx });
          bb.push({ voice: v, index: i, tick: q, x: bx });
          t += beatTicks(beat);
        });
        if (v === 0 && !tr.bars[c.bar].some(q => q.length)) centers.set(c.bar, [c.x0 + c.lead - 10, c.x1]);
        t = Math.round(t);
        if (t < barTicks(song.bars[c.bar])) bb.push({ voice: v, index: arr.length, tick: t, x: c.xs.get(t) ?? c.x0 + c.lead });
      }
      const showStaff = tr.show !== "tab", showTab = tr.show !== "staff";
      const staff = showStaff ? drawStaff(song, tr, placed, centers, L + head) : null;
      const tab = showTab ? drawTab(song, tr, placed, L + head, !showStaff) : null;
      const hasUp = placed.some(p => p.beat.chord || p.beat.text), hasDyn = placed.some(p => p.beat.dyn || p.beat.hairpin);
      const trTop = Y;
      if (hasUp) Y += 18;
      const upY = Y - 5;
      let staffTop: number | null = null, tabTop: number | null = null;
      if (staff) { staffTop = Y - staff.min + (id === ids[0] && staff.min < -4 ? 13 : 5); Y = staffTop + staff.max + 5; }
      if (hasDyn) Y += 20;
      const dynY = Y - 6;
      if (tab) { tabTop = Y - tab.min + 5; Y = tabTop + tab.max + 8; }
      const tabH = (tr.strings.length - 1) * TAB;
      const gTop = staffTop ?? tabTop!, gBot = tabTop !== null ? tabTop + tabH : staffTop! + STAFF;
      sysTop ??= gTop; sysBottom = gBot;

      if (staff) {
        for (let i = 0; i < 5; i++) out.push(`<path class="sl" d="M${L} ${staffTop! + i * SP}H${r1(right)}"/>`);
        const cl = tr.clef, cy = staffTop! + (cl[0] === "G" ? 24 : cl[0] === "F" ? 8 : 16);
        out.push(`<text class="m" x="${L + 5}" y="${cy}" font-size="32">${{ G: G.clefG, G8: G.clefG8, F: G.clefF, F8: G.clefF8, P: G.clefP }[cl]}</text>`);
        const sig = (kk: number, sx: number, nat = false) => {
          if (cl === "P") return;
          const st = kk > 0 ? [8, 5, 9, 6, 3, 7, 4] : [4, 7, 3, 6, 2, 5, 1], d = cl[0] === "F" ? -2 : 0;
          for (let i = 0; i < Math.abs(kk); i++)
            out.push(`<text class="m" x="${r1(sx + i * 8)}" y="${staffTop! + STAFF - (st[i] + d) * 4}" font-size="32">${nat ? G.natural : kk > 0 ? G.sharp : G.flat}</text>`);
        };
        sig(key, L + 34);
        const time = (ts: [number, number], tx: number) => {
          for (const [n, ty] of [[ts[0], 8], [ts[1], 24]])
            out.push(`<text class="m" x="${r1(tx)}" y="${staffTop! + ty}" font-size="32" text-anchor="middle">${digits(n)}</text>`);
        };
        if (m === 0) { time(song.bars[0].ts, L + head - 8); hots.push(hot("ts", 0, L + head - 18, staffTop! - 2, 20, STAFF + 4, "Modifica il tempo della battuta")); }
        if (key && cl !== "P") hots.push(hot("key", m, L + 32, staffTop! - 4, Math.abs(key) * 8 + 2, STAFF + 8, "Modifica la tonalità"));
        cols.forEach((c, i) => {
          const bar = song.bars[c.bar], prev = song.bars[c.bar - 1];
          let sx = c.x0 + 8;
          if (i && prev && prev.key !== bar.key) { const kk = bar.key || prev.key; hots.push(hot("key", c.bar, sx - 2, staffTop! - 4, Math.abs(kk) * 8 + 4, STAFF + 8, "Modifica la tonalità")); sig(kk, sx, !bar.key); sx += Math.abs(kk) * 8 + 6; }
          if (prev && String(prev.ts) !== String(bar.ts)) { time(bar.ts, sx + 8); hots.push(hot("ts", c.bar, sx - 2, staffTop! - 2, 20, STAFF + 4, "Modifica il tempo della battuta")); }
        });
        out.push(`<g transform="translate(0 ${r1(staffTop!)})">${staff.out.join("")}</g>`);
      }
      if (tab) {
        for (let i = 0; i < tr.strings.length; i++) out.push(`<path class="sl" d="M${L} ${r1(tabTop! + i * TAB)}H${r1(right)}"/>`);
        "TAB".split("").forEach((c, i) => out.push(`<text class="tabclef" x="${L + 14}" y="${r1(tabTop! + tabH / 2 - 7 + i * 11.5)}" text-anchor="middle">${c}</text>`));
        out.push(`<g transform="translate(0 ${r1(tabTop!)})">${tab.out.join("")}</g>`);
      }
      const at = (p: Placed) => ` data-at="${id},${p.voice},${p.i}"`;
      for (const p of placed) {
        if (p.beat.chord) out.push(`<text class="chord" x="${r1(p.x - 5)}" y="${r1(upY)}">${esc(p.beat.chord)}</text>`), hots.push(hot("chord", p.bar, p.x - 7, upY - 12, p.beat.chord.length * 8 + 6, 16, "Modifica la sigla", at(p)));
        if (p.beat.text) out.push(`<text class="txt" ${p.x + p.beat.text.length * 6.2 > width - R ? `text-anchor="end" x="${width - R}"` : `x="${r1(p.x - 5)}"`} y="${r1(upY - (p.beat.chord ? 13 : 0))}">${esc(p.beat.text)}</text>`), hots.push(hot("text", p.bar, Math.max(L, Math.min(p.x - 7, width - R - p.beat.text.length * 6.5)), upY - (p.beat.chord ? 25 : 12), p.beat.text.length * 6.5 + 6, 16, "Modifica il testo", at(p)));
        if (p.beat.dyn) out.push(`<text class="m" x="${r1(p.x - 6)}" y="${r1(dynY)}" font-size="28">${G.dyn[p.beat.dyn]}</text>`);
      }
      for (let i = 0; i < placed.length; i++) {
        const kind = placed[i].beat.hairpin;
        if (!kind) continue;
        let j = i;
        while (placed[j + 1]?.beat.hairpin === kind && placed[j + 1].voice === placed[i].voice) j++;
        const a = placed[i].x + (placed[i].beat.dyn ? 14 : 0), z = placed[j].x + 18, yy = dynY - 4;
        out.push(`<path class="ln" d="${kind === "cresc" ? `M${z} ${yy - 5}L${a} ${yy}L${z} ${yy + 5}` : `M${a} ${yy - 5}L${z} ${yy}L${a} ${yy + 5}`}"/>`);
        i = j;
      }
      // stanghette e diagnostica
      const segs: [number, number][] = [];
      if (staff) segs.push([staffTop!, staffTop! + STAFF]);
      if (tab) segs.push([tabTop!, tabTop! + tabH]);
      cols.forEach((c, i) => {
        const bar = song.bars[c.bar], end = c.bar === song.bars.length - 1;
        for (const [a, z] of segs) {
          if (bar.repeatEnd || end) {
            out.push(`<path class="thin" d="M${r1(c.x1 - 6)} ${a}V${z}"/><path class="thick" d="M${r1(c.x1 - 1.7)} ${a}V${z}"/>`);
            if (bar.repeatEnd) for (const q of [-1, 1]) out.push(`<circle cx="${r1(c.x1 - 11)}" cy="${(a + z) / 2 + q * (z - a) * 0.13}" r="2"/>`);
          } else {
            out.push(`<path class="thin" d="M${r1(c.x1)} ${a}V${z}"/>`);
            if (bar.double) out.push(`<path class="thin" d="M${r1(c.x1 - 3.5)} ${a}V${z}"/>`);
          }
          if (bar.repeatStart) {
            out.push(`<path class="thick" d="M${r1(c.x0 + 2)} ${a}V${z}"/><path class="thin" d="M${r1(c.x0 + 6.5)} ${a}V${z}"/>`);
            for (const q of [-1, 1]) out.push(`<circle cx="${r1(c.x0 + 11)}" cy="${(a + z) / 2 + q * (z - a) * 0.13}" r="2"/>`);
          }
        }
        const cap = barTicks(bar), over = tr.bars[c.bar].some(v => v.length && voiceTicks(v) !== cap);
        if (over) {
          const more = tr.bars[c.bar].some(v => voiceTicks(v) > cap);
          out.push(`<g class="diag ${more ? "over" : "under"}"><title>${more ? "Battuta con troppe note" : "Battuta incompleta"}</title><rect x="${r1(c.x0 + 1)}" y="${r1(gTop - 1)}" width="${r1(c.x1 - c.x0 - 2)}" height="${r1(gBot - gTop + 2)}"/></g>`);
        }
        if (id === ids[0]) out.push(`<text class="num" x="${r1(c.x0 + (i ? 2 : 4))}" y="${r1(gTop - 5 + (staff && staff.min < -4 ? staff.min : 0))}">${c.bar + 1}</text>`);
        boxes.push({ track: id, bar: c.bar, x0: c.x0, x1: c.x1, top: trTop, bottom: Y, staffTop, tabTop, beats: boxBeats.get(c.bar)!, system: sysIndex });
      });
      out.push(`<path class="thin" d="M${L} ${r1(gTop)}V${r1(gBot)}"/>`);
      if (multi) out.push(`<text class="trk" transform="translate(12 ${r1((gTop + gBot) / 2)}) rotate(-90)" text-anchor="middle" fill="${tr.color}">${esc(tr.name)}</text>`);
      Y += multi ? 12 : 4;
    }
    for (const c of cols) {
      const bar = song.bars[c.bar];
      // le indicazioni vicine al margine destro rientrano nella pagina
      let mx = Math.min(c.x0 + 2, width - R - (bar.section ? bar.section.length * 7.4 + 24 : 0) - (bar.tempo ? 54 : 0));
      if (bar.section) {
        const w = bar.section.length * 7.4 + 14;
        out.push(`<rect class="secbox" x="${r1(mx)}" y="${r1(markY - 13)}" width="${r1(w)}" height="17" rx="3"/><text class="sec" x="${r1(mx + w / 2)}" y="${r1(markY)}" text-anchor="middle">${esc(bar.section)}</text>`);
        hots.push(hot("section", c.bar, mx, markY - 13, w, 17, "Modifica la sezione"));
        mx += w + 10;
      }
      if (bar.tempo) { out.push(`<text class="m" x="${r1(mx)}" y="${r1(markY)}" font-size="19">${G.met[4]}</text><text class="tempo" x="${r1(mx + 11)}" y="${r1(markY)}">= ${+bar.tempo.toFixed(2)}</text>`); hots.push(hot("tempo", c.bar, mx - 3, markY - 16, 54, 21, "Modifica la velocità")); mx += 60; }
      if (bar.sign) out.push(`<text class="m" x="${r1(mx)}" y="${r1(markY)}" font-size="22">${G[bar.sign]}</text>`);
      if (bar.ending) out.push(`<path class="ln" d="M${r1(c.x0 + 2)} ${r1(endY + 13)}V${r1(endY)}H${r1(c.x1 - 3)}"/><text class="fx" x="${r1(c.x0 + 7)}" y="${r1(endY + 11)}">${String(bar.ending) === String(song.bars[c.bar - 1]?.ending) && c.bar !== cols[0].bar ? "" : bar.ending.join(", ") + "."}</text>`), hots.push(hot("ending", c.bar, c.x0 + 2, endY, 34, 13, "Modifica il finale alternativo"));
      if (bar.repeatEnd && bar.repeatEnd > 2) out.push(`<text class="fx" x="${r1(c.x1 - 4)}" y="${r1(sysTop! - 5)}" text-anchor="end">×${bar.repeatEnd}</text>`);
    }
    if (multi) out.push(`<path class="thick" d="M${L - 4} ${r1(sysTop!)}V${r1(sysBottom)}"/>`);
    systems.push({ top, bottom: Y });
    Y += 22;
    m += ms.length;
  }
  void activeVoice;
  return { svg: out.join("") + hots.join(""), width, height: Y + 30, boxes, systems };
}
