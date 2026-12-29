// Le proposte tonali come elenco da rivedere e la scala che il pannello mostra. Dati puri: navigare o scartare non scrive mai nel brano.
import { pitchName } from "../model";
import { ScaleDecl } from "./authored";
import { scaleById } from "./catalog";
import { Analysis } from "./engine";
import { ScaleContext } from "./overlay";
import { TonalProposal } from "./segment";
import { THRESHOLDS } from "./thresholds";

export type Confidence = "high" | "medium" | "low";
/** Dalla soglia "affidabile" in su è media; da qui in su è alta (la più debole proposta vera misurata sul corpus sta sopra). */
export const HIGH_CONFIDENCE = 0.75;
export const confidenceOf = (c: number): Confidence => (c >= HIGH_CONFIDENCE ? "high" : c >= THRESHOLDS.reliable ? "medium" : "low");

export interface ReviewItem { id: string; from: number; to: number; label: string; confidence: Confidence; governedBy: "key" | "scale" | null; conflicts: boolean; dismissed: boolean }

const nameOf = (p: TonalProposal) => `${pitchName(p.best.tonic)} ${scaleById(p.best.scaleId)?.names.it ?? p.best.scaleId}`;

/** Le proposte in ordine di battuta d'inizio (a parità, di fine). Le scartate restano, segnate: chi le ha scartate può ripensarci. */
export function reviewList(proposals: TonalProposal[], dismissed: ReadonlySet<string>): ReviewItem[] {
  return [...proposals]
    .sort((a, b) => a.from - b.from || a.to - b.to)
    .map(p => ({
      id: p.id, from: p.from, to: p.to,
      label: `${p.from === p.to ? `Battuta ${p.from + 1}` : `Battute ${p.from + 1}-${p.to + 1}`}: ${nameOf(p)}`,
      confidence: confidenceOf(p.best.confidence), governedBy: p.governedBy, conflicts: p.conflicts, dismissed: dismissed.has(p.id),
    }));
}

/** La proposta seguente (1) o precedente (-1) rispetto alla battuta, senza girare in tondo: `null` alla fine. Le scartate si saltano. */
export function nextProposal(items: ReviewItem[], bar: number, dir: 1 | -1): ReviewItem | null {
  const live = items.filter(i => !i.dismissed);
  return dir === 1 ? live.find(i => i.from > bar) ?? null : [...live].reverse().find(i => i.from < bar) ?? null;
}

/** Stato personale (preferenze, mai il brano): un'altra copia dell'insieme con la proposta in più. L'identità cambia con il contenuto, quindi una proposta modificata torna visibile. */
export function dismiss(set: ReadonlySet<string>, id: string): Set<string> { return new Set(set).add(id); }
export function restore(set: ReadonlySet<string>, id: string): Set<string> { const n = new Set(set); n.delete(id); return n; }

/**
 * La scala che il pannello mostra alla battuta: quella dichiarata vince sempre; altrimenti la migliore proposta della regione che la contiene,
 * solo se affidabile, segnata come derivata; altrimenti nessuna, dichiarato e non indovinato.
 */
export function panelScale(analysis: Analysis, authored: ScaleDecl | null, bar: number = analysis.scope.from): ScaleContext {
  if (authored) return { source: "authored", decl: authored };
  const p = analysis.proposals.find(x => x.from <= bar && bar <= x.to);
  if (!p || p.best.confidence < THRESHOLDS.reliable) return { source: "none" };
  return { source: "derived", decl: { tonic: p.best.tonic, id: p.best.scaleId }, confidence: p.best.confidence };
}
