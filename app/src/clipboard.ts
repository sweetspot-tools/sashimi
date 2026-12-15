// Copia di tutte le tracce in parallelo: un intervallo di tempo, non un elenco di movimenti.
import type { Diagnostic } from "./engine";
import { Bar, Beat, Duration, Note, Song, Track, barTicks, beatTicks, midiOf, placeMidi } from "./model";
import type { Selection } from "./selection";
import { stripIds } from "./history/ids";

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
/* ---------- contenuto copiato, per tipo ---------- */

/** Un movimento e il suo scostamento in tick dall'inizio dell'intervallo copiato. */
export interface Placed { at: number; beat: Beat }
/** Una traccia copiata: i suoi dati (senza battute, servono ad adattare l'altezza) e le voci. */
export interface Part { track: Track; voices: Placed[][] }
export type Payload =
  | { kind: "fragment"; span: number; parts: Part[]; bounds?: number[] }
  | { kind: "track-measure"; bars: number; parts: Part[]; bounds?: number[] }
  | { kind: "block"; bars: Bar[]; parts: Part[]; diagnostics?: Diagnostic[] }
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
          if (at >= start - EPS && at < to - EPS) voices[vi].push({ at: at - start, beat: stripIds([clone(b)])[0] });
          at += beatTicks(b);
        }
      });
    }
    if (voice !== undefined) for (let i = 0; i < voice; i++) voices[i] ??= [];
    return { track: clone({ ...t, bars: [] }), voices };
  });
  if (sel.level === "measure") {
    // identità nuove: nome e collegamento di sezione non si copiano; il tempo d'ingresso di una sezione nemmeno, non è contenuto
    const diagnostics: Diagnostic[] = [];
    const bars = clone(song.bars.slice(sel.from.bar, sel.to.bar + 1)).map((b, k) => {
      if (b.link) diagnostics.push({ code: "link-omitted", bar: sel.from.bar + k, message: `Il collegamento della battuta ${sel.from.bar + k + 1} a un'altra occorrenza non si copia: la copia è indipendente` });
      if (b.section || sel.from.bar + k === 0) delete b.tempo;
      delete b.section; delete b.link;
      return b;
    });
    return { kind: "block", bars, parts, ...(diagnostics.length ? { diagnostics } : {}) };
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
