// La rappresentazione del brano che il modello può leggere: solo ciò che l'utente ha approvato, e il testo della partitura sempre come dato.
import { Beat, Note, Song, Track, barTicks, fretted, midiOf } from "../model";
import { CONTRACT } from "./contract";
import { Extra, HarmonicEvidence, Mode, Preset, ProfileBlock } from "./modes";
import { NoteBlock } from "./notes";
import { BarRange, Scope, Target } from "./scope";

/** Il bersaglio come lo vede il modello: le tracce sono i riferimenti T1, T2... e non posizioni nel brano. */
export interface TargetDoc { range: BarRange; tracks: string[]; newTrack?: Target["newTrack"] }
export interface ContextDoc { target: TargetDoc; refs: Record<string, number>; bars: unknown[]; tracks: unknown[]; evidence: HarmonicEvidence[] }
export interface ComposedRequest {
  contract: string; mode: Mode; preset?: Preset; instruction: string;
  context: ContextDoc; notes: NoteBlock[]; extra: Extra[]; profile?: ProfileBlock; reused: string[];
}

const noteDoc = (t: Track, n: Note) => {
  const o: Record<string, unknown> = { p: midiOf(t, n) };
  if (fretted(t)) { o.s = n.s; o.f = n.f; }
  for (const k of ["tie", "dead", "ghost", "accent", "staccato", "letRing", "palmMute", "hopo", "slide", "bend", "vibrato", "harmonic", "trill"] as const) if (n[k]) o[k] = n[k];
  return o;
};
const beatDoc = (t: Track, b: Beat) => {
  const o: Record<string, unknown> = { d: b.d };
  if (b.dots) o.dots = b.dots;
  if (b.tup) o.tup = b.tup;
  if (b.rest) o.rest = true;
  if (b.chord) o.chord = b.chord;
  if (b.text) o.text = b.text;
  if (b.notes.length) o.notes = b.notes.map(n => noteDoc(t, n));
  return o;
};

/**
 * Le tracce e le battute approvate, e nient'altro: un nome di traccia non scelta non compare. I riferimenti numerano le tracce scelte
 * nell'ordine in cui sono elencate, così non rivelano quante tracce ha il brano. L'evidenza armonica entra solo se l'utente l'ha approvata.
 */
export function buildContext(song: Song, scope: Scope, target: Target, evidence: Extra[]): ContextDoc {
  const last = song.bars.length - 1;
  const from = Math.max(0, scope.read.from), to = Math.min(last, scope.read.to);
  const refs: Record<string, number> = {}, byIndex = new Map<number, string>();
  [...new Set(scope.tracks)].filter(i => i >= 0 && i < song.tracks.length).forEach((i, k) => { refs[`T${k + 1}`] = i; byIndex.set(i, `T${k + 1}`); });
  const inTarget = (bi: number) => bi >= target.range.from && bi <= target.range.to;
  const bars: unknown[] = [];
  for (let bi = from; bi <= to; bi++) {
    const b = song.bars[bi], o: Record<string, unknown> = { bar: bi, ts: b.ts, ticks: barTicks(b), key: b.key };
    for (const k of ["tempo", "tempoRamp", "section", "link", "repeatStart", "repeatEnd", "ending", "pickup", "scale"] as const) if (b[k] !== undefined && b[k] !== false) o[k] = b[k];
    o.editable = inTarget(bi);
    bars.push(o);
  }
  const tracks = [...byIndex].map(([i, ref]) => {
    const t = song.tracks[i];
    const cells: unknown[] = [];
    for (let bi = from; bi <= to; bi++) cells.push({ bar: bi, voices: (t.bars[bi] ?? []).map(v => v.map(b => beatDoc(t, b))) });
    const o: Record<string, unknown> = { ref, name: t.name, kind: t.kind, clef: t.clef, capo: t.capo, editable: target.tracks.includes(i) };
    if (fretted(t)) o.strings = t.strings;
    if (t.transpose) o.transpose = t.transpose;
    o.bars = cells;
    return o;
  });
  const targetDoc: TargetDoc = { range: { ...target.range }, tracks: target.tracks.filter(i => byIndex.has(i)).map(i => byIndex.get(i)!) };
  if (target.newTrack) targetDoc.newTrack = structuredClone(target.newTrack);
  const ev = evidence.filter(e => e.approved && e.evidence).map(e => ({
    range: { ...e.evidence!.range }, tracks: e.evidence!.tracks.filter(i => byIndex.has(i)), authored: [...e.evidence!.authored], inferred: [...e.evidence!.inferred],
  }));
  return { target: targetDoc, refs, bars, tracks, evidence: ev };
}

/** Una richiesta con i ruoli separati: il prompt di Sashimi, la modalità, il preset, l'istruzione e il contesto approvato. */
export function composeRequest(i: {
  song: Song; mode: Mode; preset?: Preset; instruction: string; scope: Scope; target: Target; notes: NoteBlock[]; extra: Extra[]; profile?: ProfileBlock; reused?: string[];
}): ComposedRequest {
  const r: ComposedRequest = {
    contract: CONTRACT, mode: i.mode, instruction: i.instruction.trim(),
    context: buildContext(i.song, i.scope, i.target, i.extra), notes: i.notes.map(n => ({ ...n })), extra: i.extra.map(e => ({ ...e })), reused: [...(i.reused ?? [])],
  };
  if (i.preset) r.preset = { ...i.preset };
  if (i.profile) r.profile = structuredClone(i.profile);
  return r;
}
