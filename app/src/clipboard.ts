// Copia di tutte le tracce in parallelo: un intervallo di tempo, non un elenco di movimenti.
import { Bar, Beat, Duration, Song, Track, barTicks, beatTicks } from "./model";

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
