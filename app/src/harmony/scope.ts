// Dove guarda l'analisi: prima la struttura scritta, poi il numero di battute (Spec 010, Choosing the analysis range).
import { Song } from "../model";
import { keyBoundaries } from "./authored";
import { collectEvents } from "./events";
import { THRESHOLDS } from "./thresholds";

export const DEFAULT_MAX_MEASURES = 8;

export interface AnalysisScope { from: number; to: number; reason: "selection" | "section" | "repeat" | "expanded" | "capped" | "whole"; tracks?: number[] }
export interface ScopeOptions { selection?: { from: number; to: number; tracks?: number[] }; maxMeasures?: number }

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/** Le battute dove comincia una regione dichiarata: la prima, ogni cambio di armatura, ogni scala dichiarata. */
export function declaredStarts(song: Song): number[] {
  const set = new Set(keyBoundaries(song.bars));
  song.bars.forEach((b, i) => { if (b.scale) set.add(i); });
  return [...set].sort((a, b) => a - b);
}

/** La regione tra dichiarazioni che contiene la battuta: l'analisi implicita non esce da qui. */
function declaredRegion(song: Song, bar: number): [number, number] {
  const starts = declaredStarts(song);
  let from = 0, to = song.bars.length - 1;
  for (const s of starts) {
    if (s <= bar) from = s;
    else { to = s - 1; break; }
  }
  return [from, to];
}

function sectionRegion(song: Song, bar: number): [number, number] | null {
  let from = bar;
  while (from > 0 && !song.bars[from].section) from--;
  if (!song.bars[from].section) return null;
  let to = bar;
  while (to + 1 < song.bars.length && !song.bars[to + 1].section) to++;
  return [from, to];
}

function repeatRegion(song: Song, bar: number): [number, number] | null {
  let open: number | null = null;
  for (let i = 0; i < song.bars.length; i++) {
    const b = song.bars[i];
    if (b.repeatStart) open = i;
    if (b.repeatEnd) {
      const from = open ?? 0;
      if (from <= bar && bar <= i) return [from, i];
      open = null;
    }
  }
  return null;
}

/**
 * La finestra per l'analisi immediata. Una selezione esplicita vince. Altrimenti si parte dalla ripresa o dalla sezione attorno al
 * cursore, senza mai uscire dalla regione tra due dichiarazioni dell'autore; se ha poche note si allarga ai vicini, e si ferma al tetto.
 * La finestra può includere battute dopo il cursore.
 */
export function chooseScope(song: Song, cursorBar: number, opts: ScopeOptions = {}): AnalysisScope {
  const last = song.bars.length - 1;
  if (opts.selection) {
    const a = clamp(Math.min(opts.selection.from, opts.selection.to), 0, last), b = clamp(Math.max(opts.selection.from, opts.selection.to), 0, last);
    return opts.selection.tracks ? { from: a, to: b, reason: "selection", tracks: opts.selection.tracks } : { from: a, to: b, reason: "selection" };
  }
  const max = Math.max(1, Math.floor(opts.maxMeasures ?? DEFAULT_MAX_MEASURES));
  const cursor = clamp(cursorBar, 0, last);
  const [lo, hi] = declaredRegion(song, cursor);
  const perBar = new Array<number>(song.bars.length).fill(0);
  for (const e of collectEvents(song)) perBar[e.bar]++;
  const count = (a: number, b: number) => { let n = 0; for (let i = a; i <= b; i++) n += perBar[i]; return n; };

  const rep = repeatRegion(song, cursor), sec = sectionRegion(song, cursor);
  const cands: { r: [number, number]; reason: "repeat" | "section" }[] = [];
  if (rep) cands.push({ r: rep, reason: "repeat" });
  if (sec) cands.push({ r: sec, reason: "section" });
  cands.sort((x, y) => x.r[1] - x.r[0] - (y.r[1] - y.r[0]));
  const pick = cands[0];
  // senza ripresa né sezione la finestra è il tratto dichiarato attorno al cursore (un solo battuto non basta a dire una tonalità); il tetto lo accorcia
  let from = pick ? Math.max(lo, pick.r[0]) : lo, to = pick ? Math.min(hi, pick.r[1]) : hi;
  let reason: AnalysisScope["reason"] = pick ? pick.reason : "expanded";

  if (to - from + 1 > max) {
    // più larga del tetto: la finestra segue il cursore
    from = clamp(cursor - (max >> 1), from, to - max + 1);
    to = from + max - 1;
    return { from, to, reason: "capped" };
  }
  while (count(from, to) < THRESHOLDS.minEvents && to - from + 1 < max) {
    if (to < hi) to++;
    else if (from > lo) from--;
    else break;
    reason = "expanded";
  }
  if (count(from, to) < THRESHOLDS.minEvents && to - from + 1 >= max) reason = "capped";
  return { from, to, reason };
}

/** Il comando separato: tutto il brano, senza tetto e oltre le dichiarazioni. */
export function wholeScope(song: Song): AnalysisScope {
  return { from: 0, to: Math.max(0, song.bars.length - 1), reason: "whole" };
}
