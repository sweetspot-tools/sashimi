// Mappa globale dei tempi sui segmenti: un evento è (segmento globale, scostamento razionale dall'ancora iniziale, valore).
import { diag, type Diagnostic } from "./diagnostics";
import { expandFlow } from "./flow";
import { performed } from "./measures";
import { ZERO, add, cmp, sub, type Rat } from "./rational";
import { anchorOccurrences } from "./sync";
import type { Id, Score, TempoEvent, ValidationProfile } from "./types";

export type { TempoEvent };
export interface GlobalSegment { start: Rat; len: Rat }

const ratNum = (r: Rat) => r.n / r.d;
/** Secondi per `len` (frazione di semibreve) da `bpmStart` a `bpmEnd`: a gradino senza fine, rampa lineare in bpm con la fine. */
export function secondsFor(len: Rat, bpmStart: number, bpmEnd?: number): number {
  const whole = ratNum(len);
  if (bpmEnd === undefined || bpmEnd === bpmStart) return (whole * 240) / bpmStart;
  return ((240 * whole) / (bpmEnd - bpmStart)) * Math.log(bpmEnd / bpmStart);
}

/** Segmenti globali: tratti tra posizioni in cui tutti i gruppi concordano su un'ancora. */
export function globalSegments(s: Score): GlobalSegment[] {
  const occ = anchorOccurrences(s), lists = s.groups.map(g => occ.get(g.id)!), cuts: Rat[] = [];
  if (!lists.length) return [];
  for (const first of lists[0]) {
    const mates = lists.slice(1).map(l => l.find(o => o.syncId === first.syncId && o.nth === first.nth));
    if (mates.every(m => m && cmp(m.at, first.at) === 0)) cuts.push(first.at);
  }
  cuts.sort(cmp);
  const unique = cuts.filter((c, i) => !i || cmp(c, cuts[i - 1]) !== 0);
  return unique.slice(1).map((c, i) => ({ start: unique[i], len: sub(c, unique[i]) }));
}

/** Posizione globale di un punto locale a una misura di un gruppo. Senza `instancePath` vale la prima occorrenza. */
export function localToGlobal(s: Score, groupId: Id, measureId: Id, local: Rat, instancePath?: Id[]): { segment: number; offset: Rat } | null {
  let pos: Rat = ZERO, found: Rat | null = null;
  for (const inst of s.arrangement) {
    const seg = s.sections.find(d => d.id === inst.defId)?.segments[groupId];
    if (!seg) continue;
    for (const occ of expandFlow(seg.measures).order) {
      const m = seg.measures[occ.index];
      if (!found && m.id === measureId && (!instancePath || instancePath[0] === inst.id)) found = add(pos, local);
      pos = add(pos, performed(m));
    }
  }
  if (!found) return null;
  const segments = globalSegments(s), at = found;
  const k = segments.findIndex(g => cmp(at, g.start) >= 0 && cmp(at, add(g.start, g.len)) < 0);
  return k < 0 ? null : { segment: k, offset: sub(at, segments[k].start) };
}

export interface TempoPiece { from: Rat; to: Rat; bpm: number; toBpm?: number }
export interface TempoMap { seconds: number[]; pieces: TempoPiece[][]; endBpm: number; diagnostics: Diagnostic[] }

/**
 * Secondi per segmento, con i tratti a tempo costante o in rampa di ogni segmento.
 * Il tempo si porta da un segmento al successivo, e parte da 120.
 * Un evento oltre la fine del suo segmento, o in un segmento che non esiste, resta dov'è ed è TEMPO_UNREACHABLE.
 * Due eventi nella stessa posizione con valori diversi sono TEMPO_CONFLICT e vale il primo.
 */
export function resolveTempoMap(segments: { len: Rat }[], events: TempoEvent[], profile: ValidationProfile): TempoMap {
  const diagnostics: Diagnostic[] = [], seconds = segments.map(() => 0), pieces: TempoPiece[][] = segments.map(() => []);
  const flag = (code: "TEMPO_UNREACHABLE" | "TEMPO_CONFLICT" | "TEMPO_INVALID", e: TempoEvent) => diagnostics.push(diag(code, { offset: e.offset }, [e.id], profile));
  let carried = 120;
  segments.forEach((seg, k) => {
    const mine = events.filter(e => e.segment === k).sort((a, b) => cmp(a.offset, b.offset)), valid: TempoEvent[] = [];
    const sound = (x: number) => Number.isFinite(x) && x > 0;
    for (const e of mine) {
      if (!sound(e.bpm) || (e.transition.kind === "ramp" && !sound(e.transition.toBpm))) { flag("TEMPO_INVALID", e); continue; }
      if (cmp(e.offset, ZERO) < 0 || cmp(e.offset, seg.len) >= 0) { flag("TEMPO_UNREACHABLE", e); continue; }
      const same = valid[valid.length - 1];
      if (same && cmp(same.offset, e.offset) === 0) { if (same.bpm !== e.bpm || JSON.stringify(same.transition) !== JSON.stringify(e.transition)) flag("TEMPO_CONFLICT", e); continue; }
      valid.push(e);
    }
    let from: Rat = ZERO, cur = { bpm: carried, to: undefined as number | undefined };
    const close = (until: Rat) => {
      seconds[k] += secondsFor(sub(until, from), cur.bpm, cur.to);
      pieces[k].push({ from, to: until, bpm: cur.bpm, ...(cur.to !== undefined ? { toBpm: cur.to } : {}) });
      carried = cur.to ?? cur.bpm;
    };
    for (const e of valid) {
      if (cmp(e.offset, from) > 0) close(e.offset);
      from = e.offset;
      cur = { bpm: e.bpm, to: e.transition.kind === "ramp" ? e.transition.toBpm : undefined };
    }
    close(seg.len);
  });
  for (const e of events) if (e.segment < 0 || e.segment >= segments.length || !Number.isInteger(e.segment)) flag("TEMPO_UNREACHABLE", e);
  return { seconds, pieces, endBpm: carried, diagnostics };
}

export function resolveTempo(segments: { len: Rat }[], events: TempoEvent[], profile: ValidationProfile): { seconds: number[]; diagnostics: Diagnostic[] } {
  const { seconds, diagnostics } = resolveTempoMap(segments, events, profile);
  return { seconds, diagnostics };
}

/** Secondi dall'inizio del segmento `k` fino a `offset`. Una rampa è lineare nella posizione. */
export function secondsInSegment(map: TempoMap, k: number, offset: Rat): number {
  let total = 0;
  for (const p of map.pieces[k]) {
    if (cmp(offset, p.from) <= 0) break;
    const upTo = cmp(offset, p.to) < 0 ? offset : p.to;
    const frac = ratNum(sub(upTo, p.from)) / ratNum(sub(p.to, p.from));
    total += secondsFor(sub(upTo, p.from), p.bpm, p.toBpm === undefined ? undefined : p.bpm + (p.toBpm - p.bpm) * frac);
  }
  return total;
}
