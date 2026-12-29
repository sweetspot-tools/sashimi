// La scala dell'assistente è un fatto scritto dall'autore, come l'armatura ma separato da essa: l'analisi non lo sposta né lo cancella.
import { Bar } from "../model";
import { scaleById } from "./catalog";

export { soundingMidi } from "../model";

export interface ScaleDecl { tonic: number; id: string } // tonic è una classe di altezza 0..11

const valid = (d: ScaleDecl) => Number.isInteger(d.tonic) && d.tonic >= 0 && d.tonic <= 11 && !!scaleById(d.id);

/** La scala in vigore alla battuta `i`: quella dell'ultimo evento a quella battuta o prima, con la battuta da cui vale. Nessun evento: nessuna scala. */
export function activeScale(bars: Bar[], i: number): { decl: ScaleDecl; from: number } | null {
  for (let k = Math.min(i, bars.length - 1); k >= 0; k--) {
    const d = bars[k].scale;
    if (d) return { decl: { tonic: d.tonic, id: d.id }, from: k };
  }
  return null;
}

/** Le battute in cui comincia un'armatura: la prima e ogni battuta la cui armatura differisce da quella prima di lei. */
export function keyBoundaries(bars: Bar[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < bars.length; i++) if (i === 0 || bars[i].key !== bars[i - 1].key) out.push(i);
  return out;
}

/** Scrive (o con `null` toglie) l'evento di scala alla battuta `at`. Una dichiarazione che il catalogo non conosce si rifiuta: non si rimappa. */
export function setScaleDecl(bars: Bar[], at: number, decl: ScaleDecl | null): void {
  if (!Number.isInteger(at) || at < 0 || at >= bars.length) throw new RangeError(`battuta ${at} fuori dal brano`);
  if (decl === null) { delete bars[at].scale; return; }
  if (!valid(decl)) throw new RangeError(`scala non valida: ${decl.tonic} ${decl.id}`);
  bars[at].scale = { tonic: decl.tonic, id: decl.id };
}
