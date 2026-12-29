// Dalle note alle regioni tonali proposte. Niente qui scrive nel brano: una proposta resta un dato derivato finché l'autore non la conferma.
import { Song } from "../model";
import { activeScale } from "./authored";
import { compatibleKey, scaleById, scalePitchClasses } from "./catalog";
import { Reason } from "./chords";
import { HEvent, collectEvents } from "./events";
import { hash } from "./hash";
import { AnalysisScope, declaredStarts } from "./scope";
import { THRESHOLDS } from "./thresholds";
import { TonalCandidate, pitchShares, rankScales } from "./tonal";

export interface TonalProposal { id: string; from: number; to: number; best: TonalCandidate; alternatives: TonalCandidate[]; governedBy: "key" | "scale" | null; conflicts: boolean; reasons: Reason[] }

/** Stabile finché non cambia il contenuto della regione: stesso intervallo, stessa scala, stessa revisione, stesso id. */
export const proposalId = (p: Pick<TonalProposal, "from" | "to" | "best">, revision: string): string =>
  `tp-${hash(`${p.from}:${p.to}:${p.best.tonic}:${p.best.scaleId}:${revision}`)}`;

/** Revisione del contenuto che la regione legge: le sue note e le dichiarazioni dell'autore. Una modifica altrove non la tocca. */
function revisionOf(song: Song, events: HEvent[], from: number, to: number): string {
  const parts: string[] = [];
  for (let b = from; b <= to; b++) { const bar = song.bars[b]; parts.push(`${bar.key}|${bar.scale ? `${bar.scale.tonic}${bar.scale.id}` : ""}|${bar.ending?.join(",") ?? ""}`); }
  for (const e of events) parts.push(`${e.midi},${e.bar},${e.start},${e.dur},${e.track},${e.voice}`);
  return hash(parts.join(";"));
}

/** Le altezze che l'autore ha dichiarato per la regione: la scala assistente se c'è, altrimenti la maggiore dell'armatura. */
function authoredPcs(song: Song, from: number): { governedBy: "key" | "scale"; pcs: Set<number> } {
  const decl = activeScale(song.bars, from);
  if (decl && scaleById(decl.decl.id)) return { governedBy: "scale", pcs: new Set(scalePitchClasses(decl.decl.tonic, decl.decl.id)) };
  const tonic = (((song.bars[from].key * 7) % 12) + 12) % 12;
  return { governedBy: "key", pcs: new Set(scalePitchClasses(tonic, "major")) };
}

/** Quante valutazioni di una regione passano tra due cessioni del controllo a chi chiama. */
const STEP = 24;

const outsideShare = (shares: number[], pcs: Set<number>) => shares.reduce((a, x, k) => (pcs.has(k) ? a : a + x), 0);

/** Taglia [a,b] in regioni di almeno `minRegionBars` battute; ogni confine costa `boundaryPenalty` e deve guadagnare più di tanto in confidenza. */
function* split(byBar: HEvent[][], a: number, b: number): Generator<void, [number, number][]> {
  const n = b - a + 1, M = THRESHOLDS.minRegionBars;
  if (n < 2 * M) return [[a, b]];
  const cache = new Map<number, number>();
  const conf = (i: number, j: number) => {
    const k = i * 100000 + j;
    let v = cache.get(k);
    if (v === undefined) {
      const r = rankScales(byBar.slice(i, j + 1).flat());
      v = r.status === "ok" ? r.candidates[0].confidence : 0;
      cache.set(k, v);
      fresh++;
    }
    return v;
  };
  let fresh = 0;
  // best[j]: miglior valore per le battute a..j-1 divise in regioni valide; from[j] la partenza dell'ultima
  const best = new Array<number>(b + 2).fill(-Infinity), from = new Array<number>(b + 2).fill(-1);
  best[a] = 0;
  for (let j = a; j <= b; j++) {
    for (let i = Math.max(a, j + 1 - THRESHOLDS.maxRegionBars); j - i + 1 >= M; i++) {
      if (best[i] === -Infinity) continue;
      const v = best[i] + (j - i + 1) * conf(i, j) - (i > a ? THRESHOLDS.boundaryPenalty : 0);
      if (v > best[j + 1]) { best[j + 1] = v; from[j + 1] = i; }
      if (fresh >= STEP) { fresh = 0; yield; }
    }
  }
  const out: [number, number][] = [];
  for (let j = b + 1; j > a;) { const i = from[j]; out.unshift([i, j - 1]); j = i; }
  return out;
}

/**
 * Le regioni tonali che il materiale scritto nell'ambito sostiene. Una nota locale non fa un confine; un cambio sostenuto sì, alla prima
 * battuta della regione nuova. Le dichiarazioni dell'autore (armatura, scala) dividono l'analisi: nessuna regione le attraversa.
 * Vuoto se le note non bastano.
 */
export function* proposeRegionsSteps(song: Song, scope: AnalysisScope): Generator<void, TonalProposal[]> {
  const from = Math.max(0, scope.from), to = Math.min(song.bars.length - 1, scope.to);
  if (to < from) return [];
  const byBar: HEvent[][] = Array.from({ length: song.bars.length }, () => []);
  for (const e of collectEvents(song, { bars: [from, to], tracks: scope.tracks })) byBar[e.bar].push(e);
  const starts = [from, ...declaredStarts(song).filter(s => s > from && s <= to)];
  const out: TonalProposal[] = [];
  for (let k = 0; k < starts.length; k++) {
    const a = starts[k], b = k + 1 < starts.length ? starts[k + 1] - 1 : to;
    // il tetto sulla lunghezza della ricerca può spezzare un passaggio fermo: le regioni vicine con la stessa lettura si riuniscono
    const ranges: [number, number][] = [];
    for (const [i, j] of yield* split(byBar, a, b)) {
      const last = ranges[ranges.length - 1];
      const same = (x: [number, number], y: [number, number]) => {
        const p = rankScales(byBar.slice(x[0], x[1] + 1).flat()), q = rankScales(byBar.slice(y[0], y[1] + 1).flat());
        return p.status === "ok" && q.status === "ok" && p.candidates[0].tonic === q.candidates[0].tonic && p.candidates[0].scaleId === q.candidates[0].scaleId;
      };
      if (last && last[1] + 1 === i && same(last, [i, j])) last[1] = j;
      else ranges.push([i, j]);
    }
    for (const [i, j] of ranges) {
      const events = byBar.slice(i, j + 1).flat();
      const r = rankScales(events);
      if (r.status !== "ok") continue;
      const [best, ...alternatives] = r.candidates;
      const { governedBy, pcs } = authoredPcs(song, i);
      const shares = pitchShares(events);
      const outsideAuthored = outsideShare(shares, pcs), outsideBest = outsideShare(shares, new Set(scalePitchClasses(best.tonic, best.scaleId)));
      // sotto la sola armatura, una lettura che porta quella stessa armatura (minore, pentatonica o blues del suo relativo) non è un cambio: le sue alterazioni sono suo
      const sameKey = governedBy === "key" && compatibleKey(best.tonic, best.scaleId) === song.bars[i].key;
      const conflicts = !sameKey && outsideAuthored - outsideBest >= THRESHOLDS.conflictMass;
      const reasons: Reason[] = [...best.reasons, { code: "region", detail: { bars: j - i + 1 } }];
      if (conflicts) reasons.push({ code: "conflict-authored", detail: { governedBy, outside: Math.round(outsideAuthored * 1000) / 1000 } });
      out.push({ id: proposalId({ from: i, to: j, best }, revisionOf(song, events, i, j)), from: i, to: j, best, alternatives, governedBy, conflicts, reasons });
    }
  }
  return out;
}

/** Come `proposeRegionsSteps`, di corsa. */
export function proposeRegions(song: Song, scope: AnalysisScope): TonalProposal[] {
  const it = proposeRegionsSteps(song, scope);
  for (let r = it.next(); ; r = it.next()) if (r.done) return r.value;
}

/** La prima regione il cui materiale non sta nell'armatura o nella scala dichiarate; `null` se tutto torna. Non muove nulla. */
export function possibleTonalChange(song: Song, scope: AnalysisScope): TonalProposal | null {
  return proposeRegions(song, scope).find(p => p.conflicts) ?? null;
}
