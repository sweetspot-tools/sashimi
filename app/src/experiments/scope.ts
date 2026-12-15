// Ambiti degli esperimenti: un valore che dice quali battute, quali tracce e quali tick un'alternativa governa (Spec 004, Scope).
// Un ambito è un dato: muovere il cursore non lo cambia e solo `extend` lo allarga.
import { Song, barTicks, beatTicks } from "../model";
import type { Cursor } from "../state";
import { blocks } from "../sections";
import type { BarId, Group, Scope, TrackId } from "./types";

export class ScopeError extends Error {}
const bad = (why: string): never => { throw new ScopeError(why); };

const idAt = (song: Song, i: number): BarId => song.bars[i]?.id ?? bad(`la battuta ${i + 1} non ha identità`);
const indexOf = (song: Song, id: BarId): number => { const i = song.bars.findIndex(b => b.id === id); return i < 0 ? bad(`battuta sconosciuta ${id}`) : i; };

/** Inizio del movimento `beat` nella voce, in tick dall'inizio della battuta; oltre la fine vale la fine. */
function tickAt(song: Song, track: number, bar: number, voice: number, beat: number, end = false): number {
  const v = song.tracks[track]?.bars[bar]?.[voice] ?? song.tracks[track]?.bars[bar]?.[0] ?? [];
  let t = 0;
  for (let i = 0; i < Math.min(beat, v.length); i++) t += beatTicks(v[i]);
  return end && beat < v.length ? t + beatTicks(v[beat]) : t;
}

/** Il blocco di ripetizione, con i suoi finali, che contiene la battuta; null se non è in un blocco. */
function repeatBlockAt(song: Song, bar: number): [number, number] | null {
  const b = song.bars;
  let h = bar;
  while (h > 0 && b[h].ending?.length && b[h - 1].ending?.length) h--; // da un finale si torna al primo
  let start = -1;
  for (let j = h; j >= 0; j--) {
    if (j < h && b[j].repeatEnd) break; // una ripetizione chiusa prima: la battuta non è in un blocco
    if (b[j].repeatStart) { start = j; break; }
  }
  if (start >= 0) {
    for (let k = Math.max(h, start); k < b.length; k++) {
      if (!b[k].repeatEnd) continue;
      let end = k;
      while (end + 1 < b.length && b[end + 1].ending?.length) end++;
      return [start, end];
    }
  }
  return null;
}
/** Estremi del blocco di ripetizione che contiene la battuta, altrimenti della sezione. */
function segmentAt(song: Song, bar: number): [number, number] {
  const block = repeatBlockAt(song, bar) ?? blocks(song).find(x => bar >= x.from && bar <= x.to);
  return block ? (Array.isArray(block) ? block : [block.from, block.to]) : [0, song.bars.length - 1];
}

/** La prima occorrenza di una sezione collegata la rappresenta tutta: l'ambito copre la definizione, non una sola occorrenza. */
function definitionOf(song: Song, bar: number): [number, number] {
  const all = blocks(song), mine = all.find(x => bar >= x.from && bar <= x.to);
  if (!mine) return [0, song.bars.length - 1];
  const first = mine.link ? all.find(x => x.link === mine.link) ?? mine : mine;
  return [first.from, first.to];
}

export function scopeFromSelection(song: Song, cur: Cursor, anchor: { bar: number; beat: number } | null, kind?: Scope["kind"]): Scope {
  const last = song.bars.length - 1;
  const lo = anchor ? Math.min(anchor.bar, cur.bar) : cur.bar, hi = anchor ? Math.max(anchor.bar, cur.bar) : cur.bar;
  const all = (from: number, to: number, k: Scope["kind"]): Scope => ({ kind: k, fromBar: idAt(song, from), toBar: idAt(song, to), tracks: "all" });
  switch (kind) {
    case "song": case "arrangement": return all(0, last, kind);
    case "measures": return all(lo, hi, "measures");
    case "segment": { const [a, b] = segmentAt(song, cur.bar); return all(a, b, "segment"); }
    case "section": { const [a, b] = definitionOf(song, cur.bar); return all(a, b, "section"); }
  }
  // intervallo di movimenti: da `anchor` a `cur`, nell'ordine in cui si leggono
  const a = anchor ?? { bar: cur.bar, beat: cur.beat };
  const [s, e] = a.bar < cur.bar || (a.bar === cur.bar && a.beat <= cur.beat) ? [a, cur] : [{ bar: cur.bar, beat: cur.beat }, a];
  const fromTick = tickAt(song, cur.track, s.bar, cur.voice, s.beat), toTick = tickAt(song, cur.track, e.bar, cur.voice, e.beat, true);
  const scope: Scope = { kind: kind ?? "range", fromBar: idAt(song, s.bar), toBar: idAt(song, e.bar), tracks: kind === "tracks-range" ? "all" : [song.tracks[cur.track]?.id ?? bad("traccia sconosciuta")] };
  if (fromTick > 0) scope.fromTick = fromTick;
  if (toTick < barTicks(song.bars[e.bar])) scope.toTick = toTick;
  return scope;
}

/** `track` è nell'ambito in `bar` (e, se dato, al tick `tick` della battuta)? */
export function contains(song: Song, s: Scope, bar: BarId, track: TrackId, tick?: number): boolean {
  const i = song.bars.findIndex(b => b.id === bar), from = song.bars.findIndex(b => b.id === s.fromBar), to = song.bars.findIndex(b => b.id === s.toBar);
  if (i < 0 || from < 0 || to < 0 || !song.tracks.some(t => t.id === track)) return false;
  if (s.tracks !== "all" && !s.tracks.includes(track)) return false;
  let at = i;
  if (s.kind === "section" && (i < from || i > to)) { // un'altra occorrenza collegata della stessa definizione
    const all = blocks(song), def = all.find(x => from >= x.from && from <= x.to), mine = all.find(x => i >= x.from && i <= x.to);
    if (!def?.link || !mine || mine.link !== def.link || i - mine.from > def.to - def.from) return false;
    at = def.from + (i - mine.from);
  }
  if (at < from || at > to) return false;
  if (tick !== undefined) {
    if (at === from && s.fromTick !== undefined && tick < s.fromTick) return false;
    if (at === to && s.toTick !== undefined && tick >= s.toTick) return false;
  }
  return true;
}

const trackNames = (song: Song, s: Scope) => (s.tracks === "all" ? song.tracks : song.tracks.filter(t => (s.tracks as string[]).includes(t.id))).map(t => t.name);

export function summary(song: Song, s: Scope): { bars: [number, number]; sections: string[]; tracks: string[]; text: string } {
  const from = indexOf(song, s.fromBar), to = indexOf(song, s.toBar);
  const sections = [...new Set(blocks(song).filter(x => x.name && x.to >= from && x.from <= to).map(x => x.name!))];
  const tracks = trackNames(song, s);
  const range = from === to ? `battuta ${from + 1}` : `battute ${from + 1}-${to + 1}`;
  const who = s.tracks === "all" ? "tutte le tracce" : tracks.join(", ");
  return { bars: [from + 1, to + 1], sections, tracks, text: [...sections, range, who].join(" · ") };
}

/** Nome proposto alla creazione: modificabile, mai una domanda. */
export const suggestName = (song: Song, s: Scope): string => summary(song, s).text;

/** Allarga l'ambito: solo aggiungere. Dice che cosa entra, perché il materiale nuovo ha come base il suo stato di adesso. */
export function extend(song: Song, s: Scope, to: Scope): { scope: Scope; added: { bars: BarId[]; tracks: TrackId[] } } {
  const f0 = indexOf(song, s.fromBar), t0 = indexOf(song, s.toBar), f1 = indexOf(song, to.fromBar), t1 = indexOf(song, to.toBar);
  if (f1 > f0 || t1 < t0) bad("estendere non può restringere l'ambito");
  const ids0 = s.tracks === "all" ? song.tracks.map(t => t.id) : s.tracks, ids1 = to.tracks === "all" ? song.tracks.map(t => t.id) : to.tracks;
  if (ids0.some(t => !ids1.includes(t))) bad("estendere non può togliere tracce");
  // un estremo con tick esprime una battuta parziale: l'estensione sulla stessa battuta non può restringerla
  if (f1 === f0 && s.fromTick !== undefined && to.fromTick !== undefined && to.fromTick > s.fromTick) bad("estendere non può restringere l'ambito");
  if (t1 === t0 && s.toTick !== undefined && to.toTick !== undefined && to.toTick < s.toTick) bad("estendere non può restringere l'ambito");
  if (f1 === f0 && s.fromTick === undefined && to.fromTick !== undefined && to.fromTick > 0) bad("estendere non può restringere l'ambito");
  const bars: BarId[] = [];
  for (let i = f1; i <= t1; i++) if (i < f0 || i > t0) bars.push(idAt(song, i));
  const scope: Scope = { kind: to.kind, fromBar: to.fromBar, toBar: to.toBar, tracks: to.tracks === "all" ? "all" : [...to.tracks] };
  if (to.fromTick !== undefined) scope.fromTick = to.fromTick;
  if (to.toTick !== undefined) scope.toTick = to.toTick;
  return { scope, added: { bars, tracks: ids1.filter(t => !ids0.includes(t)) } };
}

/** Una modifica a durata o sincronia non può restare su una traccia: l'ambito diventa tutto il segmento toccato, su ogni traccia, senza perdere ciò che già copriva. */
export function expandForStructural(song: Song, s: Scope, change: { bars: BarId[]; tracks: TrackId[] }): Scope {
  let from = indexOf(song, s.fromBar), to = indexOf(song, s.toBar);
  // il segmento di una struttura è il blocco di ripetizione; fuori da un blocco la modifica tocca solo la sua battuta, ma su ogni traccia
  for (const id of change.bars) { const i = indexOf(song, id), [a, b] = repeatBlockAt(song, i) ?? [i, i]; from = Math.min(from, a); to = Math.max(to, b); }
  return { kind: "segment", fromBar: idAt(song, from), toBar: idAt(song, to), tracks: "all" };
}

/**
 * L'ambito del gruppo letto sul brano che si vede. Se una battuta estrema è stata tolta (da un'alternativa o dall'Originale)
 * l'estremo passa alla battuta più vicina che c'è ancora, nell'ordine della base del gruppo: il gruppo non si perde.
 */
export function liveScope(song: Song, g: Group): Scope {
  const has = (id: BarId) => song.bars.some(b => b.id === id);
  const order = g.base.bars.map(b => b.id!), a = order.indexOf(g.scope.fromBar), z = order.indexOf(g.scope.toBar);
  if (a < 0 || z < a || (has(g.scope.fromBar) && has(g.scope.toBar))) return g.scope;
  let from = g.scope.fromBar, to = g.scope.toBar;
  if (!has(from)) { const k = order.slice(a, z + 1).find(has); if (k) from = k; }
  if (!has(to)) { const k = order.slice(a, z + 1).reverse().find(has); if (k) to = k; }
  return { ...g.scope, fromBar: from, toBar: to };
}
