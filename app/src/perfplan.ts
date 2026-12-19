// Il brano compilato in un piano di esecuzione neutro rispetto alla destinazione: battute srotolate, tempi,
// segnaposto e note su una sola linea del tempo in unità `Q`. Il lettore e gli esportatori sono suoi rendering.
// Ritornelli e finali vengono dal compilatore del core; i secondi dalla forma chiusa di `core/tempo.ts`.
import { expandFlow } from "./core/flow";
import { rat } from "./core/rational";
import { secondsFor } from "./core/tempo";
import type { Id, Measure } from "./core/types";
import { t } from "./i18n";
import { type Bar, type Note, Q, type Song, type Track, barContentTicks, barTicks, beatTicks, midiOf, quarterBpm } from "./model";

/** Risoluzione del file MIDI standard: `tick * PPQ / Q`. */
export const PPQ = 960;
export const toPpq = (tick: number) => Math.round((tick * PPQ) / Q);

export const DYN: Record<string, number> = { ppp: 0.25, pp: 0.35, p: 0.5, mp: 0.65, mf: 0.8, f: 1, ff: 1.2, fff: 1.35 };
/** Semitoni sopra la nota tastata: i naturali seguono i nodi della corda, gli altri l'ottava. */
export const harmonicShift = (n: Note) => (!n.harmonic ? 0 : n.harmonic !== "natural" ? 12 : (({ 3: 31, 4: 28, 5: 24, 7: 19, 9: 28, 12: 12, 16: 28, 19: 19, 24: 24 } as Record<number, number>)[n.f] ?? n.f + 12) - n.f);

/** Posizioni e lunghezze sono in unità `Q` sulla linea del tempo srotolata, senza il levare iniziale (`leadTicks`). */
export interface PlanOccurrence { bar: number; pass: number; start: number; len: number; /** Tempo in semiminime al minuto all'inizio. */ bpm: number; /** Tempo alla fine, solo in una rampa. */ rampTo?: number; /** Quante volte suona la battuta con i ritornelli, solo se più di una. */ of?: number; /** Quanto della battuta è stato tolto in testa da `boundPlan`, solo se qualcosa. */ cut?: number }
export interface TempoSeg { at: number; len: number; bpm: number; rampTo?: number; unit: { d: number; dots?: number } }
export interface PlanMark { at: number; name: string; kind: "marker" | "section" }
/** `perc` segna un colpo di percussione: suona e finisce, non si riattacca a metà. */
export interface PlanNote { track: number; occ: number; at: number; len: number; midi: number; vel: number; src: { bar: number; voice: number; beat: number; s: number }; reattack?: boolean; perc?: true }
/** Il livello dinamico di una traccia da `at` in poi. */
export interface PlanDyn { at: number; track: number; level: number }
export interface PlanDiagnostic { code: string; scope: string; material: boolean; text: string; /** Battuta scritta, quando il problema è di una battuta. */ bar?: number }
export interface PlayPlan {
  occurrences: PlanOccurrence[]; tempo: TempoSeg[]; meters: { at: number; ts: [number, number] }[]; keys: { at: number; key: number }[];
  marks: PlanMark[]; dyns: PlanDyn[]; notes: PlanNote[]; durationTicks: number; leadTicks: number; diagnostics: PlanDiagnostic[];
}
export type Timeline = Omit<PlayPlan, "notes" | "dyns">;

const QUARTER = { d: 4 } as const;
export const fill = (text: string, v: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? String(v[k]) : m));
const MAX_TIE_BARS = 16;

/** Quanto dura una battuta quando suona: il contenuto in un levare con note, altrimenti il metro scritto. */
export function occLen(song: Song, bar: number): number {
  const b = song.bars[bar], content = b.pickup ? barContentTicks(song, bar) : 0;
  return content > 0 ? content : barTicks(b);
}

/** Il metro più semplice (denominatore potenza di due fino a 64) che dura esattamente `len`; se il contenuto non è su quella griglia, il più vicino a 1/64. */
function shortMeter(len: number): [number, number] {
  for (const den of [4, 8, 16, 32, 64]) {
    const num = (len * den) / (4 * Q);
    if (Number.isInteger(num)) return [num, den];
  }
  return [Math.max(1, Math.round((len * 64) / (4 * Q))), 64];
}

/** Tempo di inizio e di fine di ogni battuta scritta. Una battuta senza tempo continua da quella prima, rampa compresa. */
function writtenTempo(bars: Bar[]) {
  const out: { start: number; end?: number; unit: TempoSeg["unit"] }[] = [];
  bars.forEach((b, i) => {
    const prev = out[i - 1], own = b.tempo !== undefined || b.tempoRamp !== undefined;
    const unit = own ? (b.tempoUnit ?? QUARTER) : (prev?.unit ?? QUARTER);
    const start = b.tempo !== undefined ? quarterBpm(b.tempo, b.tempoUnit) : prev ? (prev.end ?? prev.start) : 120;
    const end = b.tempoRamp !== undefined ? quarterBpm(b.tempoRamp, b.tempoUnit) : undefined;
    out.push({ start, ...(end !== undefined && end !== start ? { end } : {}), unit });
  });
  return out;
}

/** Ordine, tempi, metri e segnaposto, senza note: è ciò che serve spesso e costa poco. */
export function timeline(song: Song): Timeline {
  const measures: Measure[] = song.bars.map((b, i) => ({
    id: `bar${i}` as Id, ts: [...b.ts], kind: "ordinary",
    ...(b.repeatStart ? { repeatStart: true } : {}), ...(b.repeatEnd ? { repeatEnd: b.repeatEnd } : {}), ...(b.ending ? { ending: [...b.ending] } : {}),
  }));
  const flow = expandFlow(measures), tempos = writtenTempo(song.bars);
  const diagnostics: PlanDiagnostic[] = flow.diagnostics.map(d => ({
    code: d.code, scope: `bar ${Number(String(d.at.measureId ?? "bar0").slice(3)) + 1}`, material: d.severity === "error", text: d.code,
  }));
  const occurrences: PlanOccurrence[] = [], tempo: TempoSeg[] = [], meters: Timeline["meters"] = [], keys: Timeline["keys"] = [], marks: PlanMark[] = [];
  let at = 0;
  for (const { index: bar, pass } of flow.order) {
    const b = song.bars[bar], len = occLen(song, bar), w = tempos[bar];
    occurrences.push({ bar, pass, start: at, len, bpm: w.start, ...(w.end !== undefined ? { rampTo: w.end } : {}) });
    const last = tempo[tempo.length - 1];
    if (last && last.rampTo === undefined && w.end === undefined && last.bpm === w.start && last.unit.d === w.unit.d && (last.unit.dots ?? 0) === (w.unit.dots ?? 0)) last.len += len;
    else tempo.push({ at, len, bpm: w.start, ...(w.end !== undefined ? { rampTo: w.end } : {}), unit: w.unit });
    // una battuta in levare che non apre il brano dura meno del metro scritto: la griglia delle battute segue la sua durata vera
    const ts = occurrences.length > 1 && len < barTicks(b) ? shortMeter(len) : b.ts, m = meters[meters.length - 1];
    if (!m || m.ts[0] !== ts[0] || m.ts[1] !== ts[1]) meters.push({ at, ts: [ts[0], ts[1]] });
    if (keys[keys.length - 1]?.key !== b.key) keys.push({ at, key: b.key });
    if (b.section) marks.push({ at, name: b.section, kind: "section" });
    if (b.marker) marks.push({ at, name: b.marker, kind: "marker" });
    at += len;
  }
  // quante passate ha una battuta: la più alta in cui suona, o il conteggio del ritornello che chiude lei
  // solo una battuta suonata più volte o con una volta: dopo l'ultima volta il conteggio di passata resta, ma non vale più
  const passes = new Map<number, number>(), times = new Map<number, number>();
  for (const o of occurrences) { passes.set(o.bar, Math.max(passes.get(o.bar) ?? 1, o.pass)); times.set(o.bar, (times.get(o.bar) ?? 0) + 1); }
  for (const o of occurrences) {
    const b = song.bars[o.bar], closing = b.repeatEnd ?? 1, of = Math.max(passes.get(o.bar)!, closing);
    if (of > 1 && (times.get(o.bar)! > 1 || b.ending)) o.of = of;
  }
  const first = occurrences[0], leadTicks = first && song.bars[first.bar].pickup ? Math.max(0, barTicks(song.bars[first.bar]) - first.len) : 0;
  return { occurrences, tempo, meters, keys, marks, durationTicks: at, leadTicks, diagnostics };
}

/** Il piano completo: la linea del tempo, le dinamiche e le note, con i legati uniti nella prima nota. */
export function compilePlay(song: Song): PlayPlan {
  const tl = timeline(song), notes: PlanNote[] = [], dyns: PlanDyn[] = [], diagnostics = tl.diagnostics.slice(), overfull = new Set<number>();
  const level = song.tracks.map(() => 0.8), emitted: (number | undefined)[] = song.tracks.map(() => undefined);
  tl.occurrences.forEach((o, oi) => {
    const cap = o.len;
    song.tracks.forEach((tr: Track, ti) => {
      const voices = tr.bars[o.bar] ?? [];
      // le dinamiche di tutte le voci in ordine di tempo: valgono per ciò che suona dopo, in qualunque voce
      const marks: { at: number; level: number }[] = [];
      voices.forEach(voice => { let at = 0; for (const b of voice) { if (b.dyn && at < cap) marks.push({ at, level: DYN[b.dyn] }); at += beatTicks(b); } });
      marks.sort((x, y) => x.at - y.at);
      const start = level[ti];
      if (emitted[ti] !== start) { dyns.push({ at: o.start, track: ti, level: start }); emitted[ti] = start; }
      for (const m of marks) { dyns.push({ at: o.start + m.at, track: ti, level: m.level }); level[ti] = emitted[ti] = m.level; }
      const levelAt = (at: number) => { let v = start; for (const m of marks) if (m.at <= at) v = m.level; return v; };
      voices.forEach((voice, vi) => {
        let at = 0;
        voice.forEach((b, bi) => {
          const d = beatTicks(b);
          if (at < cap) {
            b.notes.forEach(n => {
              if (n.tie && tr.kind !== "drums") return;
              const vel = levelAt(at) * (n.accent ? 1.25 : 1) * (n.ghost ? 0.5 : 1);
              if (tr.kind === "drums") return void notes.push({ track: ti, occ: oi, at: o.start + at, len: Math.min(d, cap - at), midi: n.f, vel, src: { bar: o.bar, voice: vi, beat: bi, s: n.s }, perc: true });
              let ring = Math.min(d, cap - at), j = bi + 1;
              for (; j < voice.length; j++) {
                if (!voice[j].notes.some(q => q.s === n.s && q.tie)) break;
                ring += beatTicks(voice[j]);
              }
              // un legato che passa la stanghetta continua nella battuta che suona dopo, che con i ritornelli non è la successiva sulla carta
              for (let k = oi + 1, hops = 0; j >= voice.length && k < tl.occurrences.length && hops < MAX_TIE_BARS; k++, hops++) {
                const next = tr.bars[tl.occurrences[k].bar]?.[vi] ?? [];
                let m = 0;
                while (m < next.length && next[m].notes.some(q => q.s === n.s && q.tie)) ring += beatTicks(next[m++]);
                if (m < next.length) break;
              }
              notes.push({ track: ti, occ: oi, at: o.start + at, len: ring, midi: midiOf(tr, n) + harmonicShift(n), vel, src: { bar: o.bar, voice: vi, beat: bi, s: n.s } });
            });
          } else if (b.notes.length) overfull.add(o.bar);
          at += d;
        });
      });
    });
  });
  for (const bar of [...overfull].sort((a, b) => a - b)) diagnostics.push({ code: "bar.overfull", scope: `bar ${bar + 1}`, material: false, bar, text: fill(t("plan.overfull"), { bar: bar + 1 }) });
  return { ...tl, dyns, notes, diagnostics };
}

const cumulative = new WeakMap<TempoSeg[], number[]>();
const segSeconds = (s: TempoSeg, len: number) => secondsFor(rat(Math.round(len), 4 * Q), s.bpm, s.rampTo === undefined ? undefined : s.bpm + ((s.rampTo - s.bpm) * len) / s.len);

/** Secondi dall'inizio della linea del tempo: le rampe si integrano in forma chiusa, in modo esatto agli estremi. */
export function secondsAt(plan: Pick<PlayPlan, "tempo">, tick: number): number {
  const segs = plan.tempo;
  let cum = cumulative.get(segs);
  if (!cum) {
    cum = [0];
    for (const s of segs) cum.push(cum[cum.length - 1] + segSeconds(s, s.len));
    cumulative.set(segs, cum);
  }
  let i = 0;
  while (i < segs.length - 1 && tick >= segs[i + 1].at) i++;
  const s = segs[i];
  return s ? cum[i] + segSeconds(s, Math.max(0, Math.min(tick - s.at, s.len))) : 0;
}

/** Tempo in semiminime al minuto a `tick`: dentro una rampa è lineare nella posizione. */
const bpmIn = (s: TempoSeg, tick: number) => (s.rampTo === undefined ? s.bpm : s.bpm + ((s.rampTo - s.bpm) * Math.max(0, Math.min(tick - s.at, s.len))) / s.len);
const lastAtOrBefore = <T extends { at: number }>(xs: T[], tick: number) => { let r: T | undefined; for (const x of xs) if (x.at <= tick) r = x; return r; };

/** Lo stato in vigore a `tick`: tempo, metro, tonalità e livello dinamico di ogni traccia. */
export function stateAt(plan: Pick<PlayPlan, "tempo" | "meters" | "keys"> & { dyns?: PlanDyn[] }, tick: number): { bpm: number; ts: [number, number]; key: number; dyn: Record<number, number> } {
  const seg = lastAtOrBefore(plan.tempo, tick) ?? plan.tempo[0];
  const dyn: Record<number, number> = {};
  for (const d of plan.dyns ?? []) if (d.at <= tick) dyn[d.track] = d.level;
  return { bpm: seg ? bpmIn(seg, tick) : 120, ts: (lastAtOrBefore(plan.meters, tick) ?? plan.meters[0])?.ts ?? [4, 4], key: (lastAtOrBefore(plan.keys, tick) ?? plan.keys[0])?.key ?? 0, dyn };
}

/**
 * Il tratto `from`..`to` del piano, con `from` che diventa 0. Le battute e i tratti di tempo si tagliano agli estremi
 * (una rampa tagliata arriva ai tempi raggiunti in quei punti), metro, tonalità, tempo e dinamica in vigore a `from` si
 * riportano a 0 e i segnaposto prima di `from` cadono. Una nota già in corso a `from` si riattacca per ciò che le resta,
 * una che passa `to` si taglia a `to`; un colpo di percussione già partito non si riattacca.
 */
export function boundPlan(plan: PlayPlan, from: number, to: number): PlayPlan {
  const f = Math.max(0, Math.min(from, plan.durationTicks)), e = Math.max(f, Math.min(to, plan.durationTicks));
  const rebase = (x: number) => x - f;
  const clip = <T extends { at: number; len: number; bpm: number; rampTo?: number }>(x: T): T | null => {
    const a = Math.max(f, x.at), b = Math.min(e, x.at + x.len);
    if (b <= a) return null;
    const ramp = x.rampTo !== undefined, bpm0 = ramp ? x.bpm + ((x.rampTo! - x.bpm) * (a - x.at)) / x.len : x.bpm, bpm1 = ramp ? x.bpm + ((x.rampTo! - x.bpm) * (b - x.at)) / x.len : undefined;
    return { ...x, at: rebase(a), len: b - a, bpm: bpm0, ...(bpm1 !== undefined ? { rampTo: bpm1 } : {}) };
  };
  const slots = new Map<number, number>(), occurrences: PlanOccurrence[] = [];
  plan.occurrences.forEach((o, oi) => {
    const c = clip({ ...o, at: o.start });
    if (!c) return;
    const { at, ...rest } = c;
    slots.set(oi, occurrences.length);
    occurrences.push({ ...rest, start: at, ...(f > o.start ? { cut: f - o.start } : {}) });
  });
  const state = stateAt(plan, f), startOf = <T extends { at: number }>(xs: T[], make: (x: T) => T) => {
    const here = lastAtOrBefore(xs, f) ?? xs[0];
    return [...(here ? [{ ...make(here), at: 0 }] : []), ...xs.filter(x => x.at > f && x.at < e).map(x => ({ ...make(x), at: rebase(x.at) }))];
  };
  const notes: PlanNote[] = [];
  for (const n of plan.notes) {
    const end = n.at + n.len;
    if (end <= f || n.at >= e || (n.perc && n.at < f)) continue;
    const at = Math.max(n.at, f), len = Math.min(end, e) - at;
    if (len <= 0) continue;
    const occ = slots.get(n.occ) ?? 0;
    notes.push({ ...n, occ, at: rebase(at), len, ...(n.at < f ? { reattack: true as const } : {}) });
  }
  const kept = new Set(occurrences.map(o => o.bar));
  return {
    occurrences,
    tempo: plan.tempo.map(clip as (s: TempoSeg) => TempoSeg | null).filter((x): x is TempoSeg => !!x),
    meters: startOf(plan.meters, x => x), keys: startOf(plan.keys, x => x),
    marks: plan.marks.filter(m => m.at >= f && m.at < e).map(m => ({ ...m, at: rebase(m.at) })),
    dyns: [...Object.entries(state.dyn).map(([track, level]) => ({ at: 0, track: Number(track), level })), ...plan.dyns.filter(d => d.at > f && d.at < e).map(d => ({ ...d, at: rebase(d.at) }))],
    notes, durationTicks: e - f, leadTicks: 0,
    diagnostics: plan.diagnostics.filter(d => d.bar === undefined || kept.has(d.bar)),
  };
}

/**
 * Quale occorrenza di una battuta scritta suona: la prima, o con una passata esplicita la prima di quella passata.
 * Dentro un contesto già stabilito (`fromOcc`) la più vicina a quel punto, a parità quella della stessa passata, poi la precedente. -1 se non suona mai così.
 */
export function pickOccurrence(plan: Pick<PlayPlan, "occurrences">, bar: number, context: { pass?: number; fromOcc?: number } = {}): number {
  const from = context.fromOcc, here = from === undefined ? undefined : plan.occurrences[from]?.pass;
  let best = -1;
  plan.occurrences.forEach((o, i) => {
    if (o.bar !== bar || (context.pass !== undefined && o.pass !== context.pass)) return;
    if (best < 0) return void (best = i);
    if (from === undefined) return;
    const d = Math.abs(i - from), e = Math.abs(best - from);
    if (d < e || (d === e && o.pass === here)) best = i;
  });
  return best;
}
