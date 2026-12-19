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
export interface PlanOccurrence { bar: number; pass: number; start: number; len: number; /** Tempo in semiminime al minuto all'inizio. */ bpm: number; /** Tempo alla fine, solo in una rampa. */ rampTo?: number }
export interface TempoSeg { at: number; len: number; bpm: number; rampTo?: number; unit: { d: number; dots?: number } }
export interface PlanMark { at: number; name: string; kind: "marker" | "section" }
export interface PlanNote { track: number; occ: number; at: number; len: number; midi: number; vel: number; src: { bar: number; voice: number; beat: number; s: number }; reattack?: boolean }
export interface PlanDiagnostic { code: string; scope: string; material: boolean; text: string }
export interface PlayPlan {
  occurrences: PlanOccurrence[]; tempo: TempoSeg[]; meters: { at: number; ts: [number, number] }[]; keys: { at: number; key: number }[];
  marks: PlanMark[]; notes: PlanNote[]; durationTicks: number; leadTicks: number; diagnostics: PlanDiagnostic[];
}
export type Timeline = Omit<PlayPlan, "notes">;

const QUARTER = { d: 4 } as const;
const fill = (text: string, v: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? String(v[k]) : m));
const MAX_TIE_BARS = 16;

/** Quanto dura una battuta quando suona: il contenuto in un levare con note, altrimenti il metro scritto. */
export function occLen(song: Song, bar: number): number {
  const b = song.bars[bar], content = b.pickup ? barContentTicks(song, bar) : 0;
  return content > 0 ? content : barTicks(b);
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
    const m = meters[meters.length - 1];
    if (!m || m.ts[0] !== b.ts[0] || m.ts[1] !== b.ts[1]) meters.push({ at, ts: [b.ts[0], b.ts[1]] });
    if (keys[keys.length - 1]?.key !== b.key) keys.push({ at, key: b.key });
    if (b.section) marks.push({ at, name: b.section, kind: "section" });
    if (b.marker) marks.push({ at, name: b.marker, kind: "marker" });
    at += len;
  }
  const first = occurrences[0], leadTicks = first && song.bars[first.bar].pickup ? Math.max(0, barTicks(song.bars[first.bar]) - first.len) : 0;
  return { occurrences, tempo, meters, keys, marks, durationTicks: at, leadTicks, diagnostics };
}

/** Il piano completo: la linea del tempo e le note, con i legati uniti nella prima nota. */
export function compilePlay(song: Song): PlayPlan {
  const tl = timeline(song), notes: PlanNote[] = [], diagnostics = tl.diagnostics.slice(), overfull = new Set<number>();
  // il livello dinamico con cui comincia ogni battuta scritta, per traccia: l'ultima dinamica della prima voce prima di lei
  const startVel = song.tracks.map(tr => {
    const out: number[] = [];
    let v = 0.8;
    for (let m = 0; m < song.bars.length; m++) {
      out.push(v);
      const d = [...(tr.bars[m]?.[0] ?? [])].reverse().find(b => b.dyn);
      if (d) v = DYN[d.dyn!];
    }
    return out;
  });
  tl.occurrences.forEach((o, oi) => {
    const cap = o.len;
    song.tracks.forEach((tr: Track, ti) => {
      let vel = startVel[ti][o.bar];
      (tr.bars[o.bar] ?? []).forEach((voice, vi) => {
        let at = 0;
        voice.forEach((b, bi) => {
          const d = beatTicks(b);
          if (b.dyn) vel = DYN[b.dyn];
          if (at < cap) {
            b.notes.forEach(n => {
              if (n.tie && tr.kind !== "drums") return;
              const level = vel * (n.accent ? 1.25 : 1) * (n.ghost ? 0.5 : 1);
              if (tr.kind === "drums") return void notes.push({ track: ti, occ: oi, at: o.start + at, len: Math.min(d, cap - at), midi: n.f, vel: level, src: { bar: o.bar, voice: vi, beat: bi, s: n.s } });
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
              notes.push({ track: ti, occ: oi, at: o.start + at, len: ring, midi: midiOf(tr, n) + harmonicShift(n), vel: level, src: { bar: o.bar, voice: vi, beat: bi, s: n.s } });
            });
          } else if (b.notes.length) overfull.add(o.bar);
          at += d;
        });
      });
    });
  });
  for (const bar of [...overfull].sort((a, b) => a - b)) diagnostics.push({ code: "bar.overfull", scope: `bar ${bar + 1}`, material: false, text: fill(t("plan.overfull"), { bar: bar + 1 }) });
  return { ...tl, notes, diagnostics };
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
