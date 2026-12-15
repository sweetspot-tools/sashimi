// Copia di tutte le tracce in parallelo: un intervallo di tempo, non un elenco di movimenti.
import type { Diagnostic } from "./engine";
import { Bar, Beat, Duration, Note, Song, Track, barTicks, beatTicks, midiOf, placeMidi } from "./model";
import type { Selection } from "./selection";

type Cell = Beat[][];
export interface Slice {
  bars: Bar[];
  /** Battute intere: si incollano tali e quali, tempo compreso. */
  whole: boolean;
  /** Estremi in tick dall'inizio della prima battuta. */
  from: number; to: number;
  tracks: { track: Track; cells: Cell[] }[];
}
interface Event { t: number; size: number; b: Beat; held: boolean }

const EPS = 2;
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

export type Value = Pick<Beat, "d" | "dots" | "tup">;
const values = (tup?: [number, number]) => ([1, 2, 4, 8, 16, 32, 64] as Duration[]).flatMap((d): Value[] => [{ d, dots: 1, ...(tup && { tup }) }, { d, ...(tup && { tup }) }]);
const ticksOf = (v: Value) => beatTicks({ ...v, notes: [] });
const bySize = (v: Value[]) => v.map(x => ({ x, t: ticksOf(x) })).sort((a, b) => b.t - a.t);
const STRAIGHT = bySize(values()), MIXED = bySize([...values(), ...values([3, 2])]);
/** Scompone una durata in figure. */
export function figures(t: number): Value[] {
  for (const set of [STRAIGHT, MIXED]) {
    const out: Value[] = [];
    let left = t;
    while (left > EPS) { const v = set.find(x => x.t <= left + EPS); if (!v) break; out.push(v.x); left -= v.t; }
    if (left <= EPS || set === MIXED) return out;
  }
  return [];
}
/** Un movimento accorciato, o proseguito da una battuta precedente, diventa figure legate. */
function fit(e: Event): Beat[] {
  if (!e.held && Math.abs(beatTicks(e.b) - e.size) <= EPS) return [e.b];
  return figures(e.size).map((v, i) => {
    const later = i > 0 || e.held, { d: _d, dots: _o, tup: _t, ...rest } = clone(e.b), notes = rest.notes.map(n => (later ? { ...n, tie: true } : n));
    return { ...(later ? {} : rest), ...v, notes };
  });
}

export function takeSlice(song: Song, a: number, z: number, whole: boolean, from: number, to: number): Slice {
  const bars = clone(song.bars.slice(a, z + 1)), before = bars.slice(0, -1).reduce((n, b) => n + barTicks(b), 0);
  return {
    bars, whole, from: whole ? 0 : from, to: before + (whole ? barTicks(bars[bars.length - 1]) : to),
    tracks: song.tracks.map(t => ({ track: clone({ ...t, bars: [] }), cells: clone(t.bars.slice(a, z + 1)) })),
  };
}

/** Movimenti di una voce nell'intervallo, con i tempi contati dal suo inizio. */
function events(s: Slice, cells: Cell[], v: number): Event[] {
  const out: Event[] = [];
  let bar = 0;
  s.bars.forEach((b, m) => {
    const cap = barTicks(b);
    let t = 0;
    for (const x of cells[m][v] ?? []) {
      const at = bar + t, size = Math.min(beatTicks(x), cap - t, s.to - at);
      if (size > EPS && at >= s.from - EPS) out.push({ t: at - s.from, size, b: x, held: false });
      t += beatTicks(x);
    }
    bar += cap;
  });
  return out;
}

/** Riscrive [lo, hi) di una voce: ciò che sta attorno resta al suo posto, i vuoti diventano pause. */
function overlay(old: Beat[], lo: number, hi: number, cap: number, add: Event[]): Beat[] {
  const out: Beat[] = [];
  let now = 0;
  const rest = (to: number) => { if (to - now > EPS) { out.push(...figures(to - now).map(v => ({ ...v, notes: [] }))); now = to; } };
  const put = (e: Event) => { rest(e.t); out.push(...fit(e)); now = e.t + e.size; };
  const had: Event[] = [];
  let t = 0;
  for (const b of old) { const size = beatTicks(b); had.push({ t, size, b, held: false }); t += size; }
  for (const e of had) if (e.t < lo - EPS) put({ ...e, size: Math.min(e.size, lo - e.t) });
  add.forEach(put);
  for (const e of had) if (e.t >= hi - EPS) put(e);
  if (out.length) rest(Math.max(Math.min(t, cap), add.length ? hi : 0));
  return out;
}

/** Incolla da `bar`, `tick`. `adapt` adatta i movimenti alla traccia di arrivo, o li rifiuta. Rende battuta e tick finali. */
export function putSlice(song: Song, s: Slice, bar: number, tick: number, adapt: (beats: Beat[], from: Track, to: Track) => Beat[] | null, grow: () => void): { bar: number; tick: number } {
  const pairs = s.tracks.flatMap((x, i) => {
    const to = song.tracks[i];
    if (!to) return [];
    const cells: Cell[] = [];
    for (const c of clone(x.cells)) { const vs = c.map(v => adapt(v, x.track, to)); if (vs.some(v => !v)) return []; cells.push(vs as Cell); }
    return [{ to, cells }];
  });
  if (s.whole && tick <= EPS) {
    s.bars.forEach((b, k) => {
      if (bar + k >= song.bars.length) grow();
      song.bars[bar + k].ts = [...b.ts] as [number, number];
      for (const p of pairs) p.to.bars[bar + k] = p.cells[k];
    });
    return { bar: bar + s.bars.length - 1, tick: Infinity };
  }
  const lists = pairs.map(p => ({ to: p.to, voices: Array.from({ length: Math.max(...p.cells.map(c => c.length)) }, (_, v) => events(s, p.cells, v)) }));
  const len = s.to - s.from;
  let m = bar, lo = tick, done = 0;
  for (;;) {
    if (m >= song.bars.length) grow();
    const cap = barTicks(song.bars[m]), hi = Math.min(cap, lo + len - done), end = done + hi - lo;
    for (const { to, voices } of lists) {
      const cell = to.bars[m];
      to.bars[m] = Array.from({ length: Math.max(cell.length, voices.length) }, (_, v) => {
        const add = (voices[v] ?? []).filter(e => e.t < end - EPS && e.t + e.size > done + EPS)
          .map(e => { const a = Math.max(e.t, done), z = Math.min(e.t + e.size, end); return { t: lo + a - done, size: z - a, b: clone(e.b), held: a > e.t + EPS }; });
        const beats = overlay(cell[v] ?? [], lo, hi, cap, add);
        return v && !beats.some(b => b.notes.length) ? [] : beats;
      });
    }
    done = end;
    if (done >= len - EPS) return { bar: m, tick: hi };
    m++; lo = 0;
  }
}

/* ---------- contenuto copiato, per tipo ---------- */

/** Un movimento e il suo scostamento in tick dall'inizio dell'intervallo copiato. */
export interface Placed { at: number; beat: Beat }
/** Una traccia copiata: i suoi dati (senza battute, servono ad adattare l'altezza) e le voci. */
export interface Part { track: Track; voices: Placed[][] }
export type Payload =
  | { kind: "fragment"; span: number; parts: Part[]; bounds?: number[] }
  | { kind: "track-measure"; bars: number; parts: Part[]; bounds?: number[] }
  | { kind: "block"; bars: Bar[]; parts: Part[] }
  | { kind: "section-ref"; link?: string; snapshot: boolean };

const barStart = (song: Song, bar: number) => song.bars.slice(0, bar).reduce((n, b) => n + barTicks(b), 0);

/**
 * Copia ciò che la selezione dice, nel modo che dice. Il tipo dipende dal livello scelto e mai dalla completezza:
 * le battute intere di un intervallo restano un frammento, solo la battuta strutturale è un blocco.
 * `voice` limita la copia a una voce; senza, si copiano tutte.
 */
export function copyPayload(song: Song, sel: Selection, tracks: number[], voice?: number): Payload {
  if (sel.level === "section") {
    const link = song.bars[sel.from.bar]?.link;
    return { kind: "section-ref", ...(link ? { link } : {}), snapshot: !link };
  }
  const from = barStart(song, sel.from.bar) + sel.from.tick;
  const wholeBars = sel.level === "measure" || sel.level === "track-measure";
  const to = wholeBars ? barStart(song, sel.to.bar) + barTicks(song.bars[sel.to.bar]) : barStart(song, sel.to.bar) + sel.to.tick;
  const start = wholeBars ? barStart(song, sel.from.bar) : from;
  const parts: Part[] = tracks.filter(i => song.tracks[i]).map(i => {
    const t = song.tracks[i], voices: Placed[][] = [];
    for (let m = sel.from.bar; m <= sel.to.bar; m++) {
      const base = barStart(song, m);
      t.bars[m].forEach((v, vi) => {
        if (voice !== undefined && vi !== voice) return;
        voices[vi] ??= [];
        let at = base;
        for (const b of v) {
          if (at >= start - EPS && at < to - EPS) voices[vi].push({ at: at - start, beat: clone(b) });
          at += beatTicks(b);
        }
      });
    }
    if (voice !== undefined) for (let i = 0; i < voice; i++) voices[i] ??= [];
    return { track: clone({ ...t, bars: [] }), voices };
  });
  if (sel.level === "measure") {
    const bars = clone(song.bars.slice(sel.from.bar, sel.to.bar + 1)).map(b => { delete b.section; delete b.link; return b; });
    return { kind: "block", bars, parts };
  }
  // le stanghette attraversate restano parte del contenuto: servono a incollarlo battuta per battuta
  const bounds: number[] = [];
  for (let m = sel.from.bar + 1; m <= sel.to.bar; m++) bounds.push(barStart(song, m) - start);
  if (sel.level === "track-measure") return { kind: "track-measure", bars: sel.to.bar - sel.from.bar + 1, parts, ...(bounds.length ? { bounds } : {}) };
  return { kind: "fragment", span: to - from, parts, ...(bounds.length ? { bounds } : {}) };
}

/* ---------- mappatura sulla destinazione ---------- */

const bad = (code: string, message: string): { ok: false; diagnostics: Diagnostic[] } => ({ ok: false, diagnostics: [{ code, message }] });
const voiceCount = (t: Track) => t.bars.reduce((n, cell) => Math.max(n, cell.length), 1);

/**
 * Sceglie le tracce di arrivo. Senza destinazione restano quelle di partenza. Con una destinazione, si abbinano in ordine
 * di visualizzazione: un numero diverso di tracce non si incolla mai in parte, serve una mappatura esplicita.
 * Una voce di destinazione che non esiste va confermata (`createVoices`): qui non si crea nulla.
 */
export function mapDestination(song: Song, p: Payload, dest: { tracks?: number[]; voiceMap?: number[]; createVoices?: boolean }, source: number[]): { ok: true; tracks: number[]; confirm: "voice"[] } | { ok: false; diagnostics: Diagnostic[] } {
  if (p.kind === "section-ref") return { ok: true, tracks: [], confirm: [] };
  const tracks = dest.tracks ? [...dest.tracks].sort((a, b) => a - b) : [...source];
  if (tracks.length !== p.parts.length) return bad("track-count-mismatch", `Il contenuto ha ${p.parts.length} tracce e la destinazione ${tracks.length}: serve una mappatura esplicita`);
  if (tracks.some(t => !song.tracks[t])) return bad("track-unknown", "Una traccia di destinazione non esiste");
  let missing = false;
  for (const [i, t] of tracks.entries()) {
    const part = p.parts[i], to = song.tracks[t];
    if ((part.track.kind === "drums") !== (to.kind === "drums")) return bad("incompatible", "Batteria e strumenti intonati non si possono incollare l'una sull'altro");
    part.voices.forEach((v, vi) => { if (v.length && (dest.voiceMap?.[vi] ?? vi) >= voiceCount(to) && !dest.createVoices) missing = true; });
  }
  return { ok: true, tracks, confirm: missing ? ["voice"] : [] };
}

/** Porta i movimenti di una voce su un'altra traccia. L'altezza vince: la stessa accordatura tiene corde e tasti. */
export function realizeBeats(beats: Beat[], from: Track, to: Track, diagnostics: Diagnostic[] = []): Beat[] {
  const same = from.strings.join() === to.strings.join() && from.capo === to.capo && (from.kind === "keys") === (to.kind === "keys");
  for (const b of beats) {
    if (same || from.kind === "drums") continue;
    const used: number[] = [];
    const out: Note[] = [];
    for (const x of b.notes) {
      const midi = midiOf(from, x), p = placeMidi(midi, to, used, x.f), { unassigned: _u, ...rest } = x;
      if (p) { used.push(p.s); out.push({ ...rest, s: p.s, f: p.f }); continue; }
      const s = to.strings.map((_, i) => i).find(i => !used.includes(i)) ?? 0;
      used.push(s);
      diagnostics.push({ code: "unassigned", message: `Altezza ${midi} fuori dalla portata dello strumento: la nota resta, senza corda` });
      out.push({ ...rest, s, f: 0, unassigned: midi });
    }
    b.notes = out.sort((a, c) => c.s - a.s);
  }
  return beats;
}
export function realize(p: Part, to: Track): { part: Part; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [], part: Part = clone(p);
  part.voices = part.voices.map(v => {
    const beats = realizeBeats(v.map(x => x.beat), p.track, to, diagnostics);
    return v.map((x, i) => ({ at: x.at, beat: beats[i] }));
  });
  part.track = clone({ ...to, bars: [] });
  return { part, diagnostics };
}
