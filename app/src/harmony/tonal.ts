// Classifica le scale del catalogo contro le note scritte. Nessun'altra fonte: le sigle scritte non entrano nella scelta del contesto.
// Il profilo di altezze è normalizzato, quindi un ritornello già contato una volta in `collectEvents` non gonfia la confidenza.
import { Q } from "../model";
import { SCALES, scalePitchClasses } from "./catalog";
import { Reason } from "./chords";
import { HEvent } from "./events";
import { THRESHOLDS } from "./thresholds";

export interface TonalCandidate { tonic: number; scaleId: string; confidence: number; reasons: Reason[] }
export interface TonalResult { status: "ok" | "insufficient"; candidates: TonalCandidate[] }

const MAX_CANDIDATES = 8;
const FLOOR = 0.005; // sotto questa quota un grado non conta come usato
const W = { inScale: 0.55, cover: 0.1, tonic: 0.15, bass: 0.15, final: 0.05 };

/** La relativa di una scala: stessa armatura, altra tonica. I modi e le scale con alterazioni non ne hanno una. */
const RELATIVE: Record<string, [offset: number, id: string]> = {
  major: [9, "minor-natural"], "minor-natural": [3, "major"], "pentatonic-major": [9, "pentatonic-minor"], "pentatonic-minor": [3, "pentatonic-major"],
};
const RELATIVE_WEIGHT = 0.8; // la relativa vale quasi quanto la tonica: senza un accento chiaro le due letture restano vicine

const pcOf = (n: number) => ((n % 12) + 12) % 12;
const massOf = (e: HEvent) => Math.sqrt(Math.max(e.dur, Q / 4) / Q) * e.weight;
const place = (e: HEvent) => e.bar * 1e9 + e.start;

/** La quota di ciascuna classe di altezza sul peso totale: durata smorzata per accento metrico. Vuota se non c'è peso. */
export function pitchShares(events: HEvent[]): number[] {
  const profile = new Array<number>(12).fill(0);
  let total = 0;
  for (const e of events) { const m = massOf(e); profile[pcOf(e.pc)] += m; total += m; }
  return total > 0 ? profile.map(x => x / total) : profile;
}

/**
 * Candidati ordinati dal migliore. Se le note non bastano (poche, poche altezze diverse, o nessun candidato abbastanza sicuro) non c'è
 * proposta: `insufficient` e nessun candidato. Scale con le stesse altezze (relativa maggiore e minore, modi) restano in lista tutte,
 * ordinate dall'enfasi sulla tonica: non si fondono.
 */
export function rankScales(events: HEvent[]): TonalResult {
  const none: TonalResult = { status: "insufficient", candidates: [] };
  const distinct = new Set(events.map(e => pcOf(e.pc)));
  if (events.length < THRESHOLDS.minEvents || distinct.size < THRESHOLDS.minDistinctPcs) return none;
  const profile = new Array<number>(12).fill(0), bassMass = new Array<number>(12).fill(0);
  let total = 0, bassTotal = 0;
  for (const e of events) {
    const m = massOf(e), k = pcOf(e.pc);
    profile[k] += m;
    total += m;
    if (e.bass) { bassMass[k] += m; bassTotal += m; }
  }
  if (total <= 0) return none;
  const share = profile.map(x => x / total);
  const bassShare = bassMass.map(x => (bassTotal > 0 ? x / bassTotal : 0));
  const lastAt = Math.max(...events.map(place));
  const finalPcs = new Set(events.filter(e => place(e) === lastAt).map(e => pcOf(e.pc)));
  const lowestFinal = Math.min(...events.filter(e => place(e) === lastAt).map(e => e.midi));
  const finalBass = pcOf(lowestFinal);
  // note che compaiono solo in certe volte: la quota di ogni altezza fuori scala dice se è un caso d'uscita o del brano
  const endingsOf = (k: number): number[] | null => {
    const set = new Set<number>();
    for (const e of events) {
      if (pcOf(e.pc) !== k) continue;
      if (!e.ending) return null;
      for (const n of e.ending) set.add(n);
    }
    return [...set].sort((a, b) => a - b);
  };
  const out: TonalCandidate[] = [];
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const def of SCALES) {
      const members = new Set(scalePitchClasses(tonic, def.id));
      let inMass = 0;
      for (const k of members) inMass += share[k];
      const cover = [...members].filter(k => share[k] >= FLOOR).length / members.size;
      const rel = RELATIVE[def.id], relPc = rel ? (tonic + rel[0]) % 12 : -1;
      const tonicShare = Math.max(share[tonic], rel ? RELATIVE_WEIGHT * share[relPc] : 0), tonicBass = Math.max(bassShare[tonic], rel ? RELATIVE_WEIGHT * bassShare[relPc] : 0);
      const score = W.inScale * inMass ** 3 + W.cover * cover + W.tonic * Math.min(1, tonicShare * 3) + W.bass * tonicBass + W.final * (finalPcs.has(tonic) ? 1 : 0) * (finalBass === tonic ? 1 : 0.5);
      const reasons: Reason[] = [];
      for (let k = 0; k < 12; k++) {
        if (members.has(k) || profile[k] <= 0) continue;
        const ends = endingsOf(k);
        reasons.push({ code: "outside-scale", detail: ends ? { pc: k, endings: ends } : { pc: k } });
      }
      if (bassShare[tonic] >= 0.3) reasons.push({ code: "tonic-bass", detail: { pc: tonic } });
      if (finalBass === tonic) reasons.push({ code: "tonic-final", detail: { pc: tonic } });
      out.push({ tonic, scaleId: def.id, confidence: Math.max(0, Math.min(1, score)), reasons });
    }
  }
  const order = new Map(SCALES.map((s, i) => [s.id, i]));
  out.sort((a, b) => b.confidence - a.confidence || a.tonic - b.tonic || order.get(a.scaleId)! - order.get(b.scaleId)!);
  // le scale con le stesse altezze del vincitore (relative, modi) restano sempre in lista, anche oltre il limite
  const key = (c: TonalCandidate) => scalePitchClasses(c.tonic, c.scaleId).join(",");
  const winnerKey = key(out[0]);
  const top = out.filter((c, i) => i < MAX_CANDIDATES || key(c) === winnerKey);
  if (top[0].confidence < THRESHOLDS.reliable) return none;
  return { status: "ok", candidates: top };
}
