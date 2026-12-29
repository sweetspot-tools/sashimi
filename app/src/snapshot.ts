// Fotografie immutabili del brano che condividono tutto ciò che non è cambiato.
// Una battuta con lo stesso riferimento ha lo stesso contenuto: ci si appoggiano
// l'annulla (pochi byte a passo) e il disegno (si rifà solo ciò che ha un riferimento nuovo).
import { Beat, Note, Song, Track } from "./model";

type Cell = Beat[][];
const twin = new WeakMap<object, object>(); // oggetto vivo -> sua ultima copia

/** Uguaglianza profonda; un campo `undefined` vale quanto uno assente. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  let n = 0;
  for (const k in x) if (x[k] !== undefined) { if (!same(x[k], y[k])) return false; n++; }
  for (const k in y) if (y[k] !== undefined) n--;
  return n === 0;
}
/* Confronto diretto dei campi: è il passo che si ripete su tutto il brano a ogni modifica.
   Il tipo obbliga a elencare ogni campo: aggiungerne uno a Note o Beat senza metterlo qui non compila. */
export const NOTE: Record<keyof Note, 1> = { id: 1, s: 1, f: 1, tie: 1, dead: 1, ghost: 1, accent: 1, staccato: 1, letRing: 1, palmMute: 1, hopo: 1, slide: 1, bend: 1, vibrato: 1, harmonic: 1, trill: 1, flip: 1, unassigned: 1 };
export const BEAT: Record<Exclude<keyof Beat, "notes" | "tup">, 1> = { id: 1, d: 1, dots: 1, dyn: 1, text: 1, chord: 1, stroke: 1, hand: 1, tremolo: 1, grace: 1, fermata: 1, hairpin: 1, rest: 1 };
const noteDiffers = (a: Note, b: Note) => a.id !== b.id || a.s !== b.s || a.f !== b.f || a.tie !== b.tie || a.dead !== b.dead || a.ghost !== b.ghost || a.accent !== b.accent || a.staccato !== b.staccato || a.letRing !== b.letRing
  || a.palmMute !== b.palmMute || a.hopo !== b.hopo || a.slide !== b.slide || a.bend !== b.bend || a.vibrato !== b.vibrato || a.harmonic !== b.harmonic || a.trill !== b.trill || a.flip !== b.flip || a.unassigned !== b.unassigned;
const beatDiffers = (a: Beat, b: Beat) => a.id !== b.id || a.d !== b.d || a.dots !== b.dots || a.dyn !== b.dyn || a.text !== b.text || a.chord !== b.chord || a.stroke !== b.stroke || a.hand !== b.hand || a.tremolo !== b.tremolo
  || a.grace !== b.grace || a.fermata !== b.fermata || a.hairpin !== b.hairpin || a.rest !== b.rest;
for (const k in NOTE) if (!noteDiffers({ [k]: 1 } as unknown as Note, {} as Note)) throw new Error(`Confronto delle note senza «${k}»`);
for (const k in BEAT) if (!beatDiffers({ [k]: 1 } as unknown as Beat, {} as Beat)) throw new Error(`Confronto dei movimenti senza «${k}»`);
function sameCell(a: Cell, b: Cell): boolean {
  if (a.length !== b.length) return false;
  for (let v = 0; v < a.length; v++) {
    const x = a[v], y = b[v];
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) {
      const p = x[i], q = y[i], n = p.notes, m = q.notes;
      if (n.length !== m.length || beatDiffers(p, q) || p.tup?.[0] !== q.tup?.[0] || p.tup?.[1] !== q.tup?.[1]) return false;
      for (let k = 0; k < n.length; k++) if (noteDiffers(n[k], m[k])) return false;
    }
  }
  return true;
}
function copy<T>(v: T): T {
  if (typeof v !== "object" || !v) return v;
  if (Array.isArray(v)) return v.map(copy) as T;
  const o: Record<string, unknown> = {};
  for (const k in v) if (v[k] !== undefined) o[k] = copy(v[k]);
  return o as T;
}
function share<T extends object>(live: T, equal: (a: T, b: T) => boolean = same): T {
  const old = twin.get(live) as T | undefined;
  if (old && equal(live, old)) return old;
  const c = copy(live);
  twin.set(live, c);
  return c;
}
const sameRefs = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Fotografa il brano. Se nulla è cambiato restituisce la stessa fotografia di prima. */
export function snapshot(song: Song, prev: Song | null): Song {
  const bars = song.bars.map(b => share(b)), tracks = song.tracks.map(t => {
    const old = twin.get(t) as Track | undefined, cells = t.bars.map(c => share(c, sameCell)), { bars: _b, ...head } = t;
    if (old) {
      const { bars: was, ...oldHead } = old, still = sameRefs(cells, was);
      if (still && same(head, oldHead)) return old;
      const c = { ...copy(head), bars: still ? was : cells } as Track;
      twin.set(t, c);
      return c;
    }
    const c = { ...copy(head), bars: cells } as Track;
    twin.set(t, c);
    return c;
  });
  const opaque = prev?.opaque && same(prev.opaque, song.opaque) ? prev.opaque : song.opaque && copy(song.opaque);
  // un archivio senza thread vale quanto nessun archivio
  const live = song.comments?.threads.length ? song.comments : undefined;
  const comments = prev?.comments && same(prev.comments, live) ? prev.comments : live && copy(live);
  // la struttura (insieme o a gruppi) è del documento: cambiarla è una modifica che si annulla
  const groups = prev?.groups && same(prev.groups, song.groups) ? prev.groups : song.groups && copy(song.groups);
  const structure = song.structure, note = song.note || undefined;
  const print = prev?.print && same(prev.print, song.print) ? prev.print : song.print && copy(song.print);
  const anchors = prev?.anchors && same(prev.anchors, song.anchors) ? prev.anchors : song.anchors && copy(song.anchors);
  if (prev && prev.title === song.title && prev.artist === song.artist && sameRefs(prev.bars, bars) && sameRefs(prev.tracks, tracks) && prev.opaque === opaque && prev.comments === comments && prev.structure === structure && prev.groups === groups && prev.anchors === anchors && prev.print === print && prev.note === note) return prev;
  return { title: song.title, artist: song.artist, bars: prev && sameRefs(prev.bars, bars) ? prev.bars : bars, tracks, ...(opaque ? { opaque } : {}), ...(comments ? { comments } : {}), ...(structure ? { structure } : {}), ...(groups ? { groups } : {}), ...(anchors ? { anchors } : {}), ...(print ? { print } : {}), ...(note ? { note } : {}) };
}

/** Brano modificabile da una fotografia. `now` dev'essere appena stato fotografato: se ne riusa ciò che coincide. */
export function restore(snap: Song, now: Song): Song {
  const live = new Map<object, object>();
  const know = (o: object) => { const c = twin.get(o); if (c) live.set(c, o); };
  now.bars.forEach(know);
  now.tracks.forEach(t => t.bars.forEach(know));
  const thaw = <T extends object>(c: T): T => {
    const o = live.get(c) as T | undefined;
    if (o) { live.delete(c); return o; }
    const n = copy(c);
    twin.set(n, c);
    return n;
  };
  return {
    title: snap.title, artist: snap.artist, bars: snap.bars.map(thaw), ...(snap.opaque ? { opaque: copy(snap.opaque) } : {}), ...(snap.comments ? { comments: copy(snap.comments) } : {}),
    ...(snap.structure ? { structure: snap.structure } : {}), ...(snap.groups ? { groups: copy(snap.groups) } : {}), ...(snap.anchors ? { anchors: copy(snap.anchors) } : {}), ...(snap.print ? { print: copy(snap.print) } : {}), ...(snap.note ? { note: snap.note } : {}),
    tracks: snap.tracks.map(t => { const { bars, ...head } = t, n = { ...copy(head), bars: bars.map(b => thaw<Cell>(b)) } as Track; twin.set(n, t); return n; }),
  };
}
