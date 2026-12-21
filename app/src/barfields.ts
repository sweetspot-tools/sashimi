// Scrivere i campi di battuta che il lettore e l'esportazione già leggono: rampe e unità del tempo, battute in levare, segnaposto.
// Ogni funzione dice se ha scritto: `null` se sì, altrimenti la chiave del messaggio che spiega perché no. Se rifiuta, non scrive nulla.
import { MAX_BPM, MIN_BPM, type TempoUnit, tempoSegments, unitGlyph } from "./automation";
import type { TranslationKey } from "./i18n";
import type { Song } from "./model";

export { unitGlyph };
export type FieldError = string | null;

const isBar = (song: Song, i: number) => Number.isInteger(i) && i >= 0 && i < song.bars.length;
const isQuarter = (u?: TempoUnit) => (u?.d ?? 4) === 4 && !u?.dots;

/** Le unità che il pannello offre: quelle in cui si scrivono i tempi di tutti i giorni. */
export const UNITS: { id: string; unit: TempoUnit; key: TranslationKey }[] = [
  { id: "4", unit: { d: 4 }, key: "barfield.unit.quarter" },
  { id: "4.", unit: { d: 4, dots: 1 }, key: "barfield.unit.dottedQuarter" },
  { id: "2", unit: { d: 2 }, key: "barfield.unit.half" },
  { id: "2.", unit: { d: 2, dots: 1 }, key: "barfield.unit.dottedHalf" },
  { id: "8", unit: { d: 8 }, key: "barfield.unit.eighth" },
  { id: "8.", unit: { d: 8, dots: 1 }, key: "barfield.unit.dottedEighth" },
];
export const unitId = (u?: TempoUnit) => `${u?.d ?? 4}${u?.dots === 1 ? "." : ""}`;
/** L'unità di una scelta del pannello; la semiminima e ciò che non si conosce sono "nessuna unità". */
export const unitFromId = (id: string): TempoUnit | undefined => { const u = UNITS.find(x => x.id === id)?.unit; return u && !isQuarter(u) ? { ...u } : undefined; };

const UNIT_DURATIONS = new Set([1, 2, 4, 8, 16, 32, 64]);

/**
 * Una rampa lineare dal tempo in vigore alla battuta `from` fino a `target` alla fine della battuta `to`. Il modello ha la rampa per battuta,
 * quindi su più battute si scrivono tappe uguali, arrotondate a intero, con l'ultima esattamente sul valore. Dopo `to` il tempo resta quello d'arrivo.
 * Un `target` uguale al tempo di partenza toglie le rampe di quelle battute.
 */
export function setTempoRamp(song: Song, from: number, to: number, target: number): FieldError {
  if (!isBar(song, from) || !isBar(song, to) || to < from) return "barfield.bars";
  if (!Number.isFinite(target) || target < MIN_BPM || target > MAX_BPM) return "barfield.bpmRange";
  for (let i = from + 1; i <= to; i++) if (song.bars[i].tempo !== undefined) return "barfield.rampTempo";
  // se la rampa sostituisce una più lunga che partiva dalla stessa battuta, le battute che restano oltre la nuova fine perdono la loro: sarebbero un pezzo orfano
  let replaces = true;
  for (let i = from; i <= to; i++) if (song.bars[i].tempoRamp === undefined) replaces = false;
  const seg = tempoSegments(song.bars).find(x => x.fromBar <= from && from <= x.toBar)!, unit = seg.unit, count = to - from + 1, end = Math.round(target);
  for (let k = 1; k <= count; k++) {
    const b = song.bars[from + k - 1];
    if (end === seg.bpm) delete b.tempoRamp;
    else b.tempoRamp = k === count ? end : Math.round(seg.bpm + ((end - seg.bpm) * k) / count);
    if (unit && b.tempoRamp !== undefined) b.tempoUnit = { ...unit };
    else if (b.tempo === undefined) delete b.tempoUnit; // senza tempo proprio e senza rampa l'unità sarebbe un dato morto
  }
  if (replaces) for (let i = to + 1; i < song.bars.length && song.bars[i].tempoRamp !== undefined && song.bars[i].tempo === undefined; i++) { delete song.bars[i].tempoRamp; delete song.bars[i].tempoUnit; }
  return null;
}

/** L'unità in cui si leggono il tempo e la rampa di una battuta. Senza unità o con la semiminima si toglie il campo. */
export function setTempoUnit(song: Song, bar: number, unit: TempoUnit | undefined): FieldError {
  if (!isBar(song, bar)) return "barfield.bars";
  const b = song.bars[bar];
  if (unit === undefined) { delete b.tempoUnit; return null; }
  if (!UNIT_DURATIONS.has(unit.d) || (unit.dots !== undefined && unit.dots !== 0 && unit.dots !== 1)) return "barfield.unitInvalid";
  if (isQuarter(unit)) { delete b.tempoUnit; return null; }
  if (b.tempo === undefined && b.tempoRamp === undefined) return "barfield.unitNeedsTempo";
  b.tempoUnit = { d: unit.d, ...(unit.dots === 1 ? { dots: 1 as const } : {}) };
  return null;
}

/** Le battute dentro un ritornello, senza la prima: lì non si può cominciare in levare, ogni passaggio lo ripeterebbe. */
function insideRepeat(song: Song, bar: number): boolean {
  let open: number | null = null;
  for (let i = 0; i < song.bars.length; i++) {
    const b = song.bars[i];
    if (b.repeatStart) open = i;
    if (b.repeatEnd) { if (open === null) open = 0; if (open < bar && bar <= i) return true; open = null; }
  }
  return false;
}

/** Battuta in levare: solo la prima del brano o la prima di una sezione, e mai nel mezzo di un ritornello. Toglierla si può sempre. */
export function setPickup(song: Song, bar: number, on: boolean): FieldError {
  if (!isBar(song, bar)) return "barfield.bars";
  const b = song.bars[bar];
  if (!on) { delete b.pickup; return null; }
  if (bar !== 0 && !b.section) return "barfield.pickupPlace";
  if (insideRepeat(song, bar)) return "barfield.pickupRepeat";
  b.pickup = true;
  return null;
}

export const MARKER_MAX = 80;

/** Segnaposto con nome su una battuta, o su un intervallo fino a `endBar`. Un nome vuoto lo toglie. */
export function setMarker(song: Song, bar: number, name: string, endBar?: number): FieldError {
  if (!isBar(song, bar)) return "barfield.bars";
  const text = name.replace(/\s+/g, " ").trim(), b = song.bars[bar];
  if (!text) { delete b.marker; delete b.markerEnd; return null; }
  if (text.length > MARKER_MAX) return "barfield.markerLong";
  if (endBar !== undefined && (!Number.isInteger(endBar) || endBar < bar || endBar >= song.bars.length)) return "barfield.markerEnd";
  b.marker = text;
  if (endBar === undefined || endBar === bar) delete b.markerEnd; else b.markerEnd = endBar;
  return null;
}
