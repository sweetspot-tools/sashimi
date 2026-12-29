// Dalla proposta alla musica scritta, in un solo passo. Qui non c'è stato né cronologia: `applyConfirm` muta il brano che riceve e chi la chiama
// (state.ts) la avvolge in `edit`, così annullare, propagare alle occorrenze collegate e controllare i blocchi sono quelli di sempre.
import { Song, midiOf } from "../model";
import { spell } from "../render";
import { blocks, isFrozen } from "../sections";
import { ScaleDecl, activeScale, setScaleDecl } from "./authored";
import { compatibleKey, scalePitchClasses } from "./catalog";
import { Chord, chordSymbol } from "./chords";
import { TonalProposal } from "./segment";

export interface ConfirmOptions { at: number; to?: number; key: boolean; scale: boolean; respell: boolean; overrides?: Record<string, boolean> }
export interface Respelling { track: number; bar: number; voice: number; beat: number; s: number; flip: boolean }
export interface ConfirmPreview {
  key?: { from: number; to: number };
  scale?: ScaleDecl;
  /** Dichiarazioni esistenti che la conferma sostituisce (`key@10`, `scale@12`) o spezza (`split@4`). */
  replaced: string[];
  respellings: Respelling[];
  /** Se non è vuoto la conferma è rifiutata e non cambia nulla. */
  diagnostics: string[];
  /** Le occorrenze collegate che seguono la modifica, battute da..a. */
  linked: { from: number; to: number }[];
  /** Tracce che non si ricopiano: percussioni escluse, parti traspositrici la cui grafia non segue l'armatura di concerto. */
  skippedTracks: number[];
}

const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
const mod12 = (n: number) => ((n % 12) + 12) % 12;
interface Spelling { letter: number; alt: number }
const spellingOf = (midi: number, key: number, flip: boolean): Spelling => { const q = spell(midi, key, flip); return { letter: ((q.diat % 7) + 7) % 7, alt: q.alt }; };
const sameSpelling = (a: Spelling, b: Spelling) => a.letter === b.letter && a.alt === b.alt;
/** Il valore di `flip` che dà la grafia voluta, o `null` se nessuna delle due grafie la dà. */
const flipFor = (midi: number, key: number, target: Spelling): boolean | null =>
  sameSpelling(spellingOf(midi, key, false), target) ? false : sameSpelling(spellingOf(midi, key, true), target) ? true : null;

// grado (0 = tonica) di ciascun intervallo: la quarta aumentata di lidio è un quarto grado, la quinta diminuita altrove è un quinto
const DEGREE = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6];
/** Le grafie che la scala dà alle sue note: una lettera per grado a partire da quella della tonica. */
function scaleSpellings(tonic: number, id: string, key: number): Map<number, Spelling> {
  const out = new Map<number, Spelling>();
  const first = spellingOf(60 + tonic, key, false).letter;
  for (const pc of scalePitchClasses(tonic, id)) {
    const iv = mod12(pc - tonic), degree = iv === 6 && id === "lydian" ? 3 : DEGREE[iv], letter = (first + degree) % 7, d = mod12(pc - LETTER_PC[letter]), alt = d > 6 ? d - 12 : d;
    if (Math.abs(alt) <= 2) out.set(pc, { letter, alt });
  }
  return out;
}

interface Closure { keyBars: Set<number>; atBars: Set<number>; apart: Map<number, Set<string>>; linked: { from: number; to: number }[]; frozen: string[] }

/** Le battute che la conferma tocca: l'intervallo, e le stesse battute di ogni altra occorrenza collegata. */
function closureOf(song: Song, from: number, to: number): Closure {
  const list = blocks(song), keyBars = new Set<number>(), atBars = new Set<number>([from]), apart = new Map<number, Set<string>>();
  const ranges = new Map<string, { from: number; to: number }>(), frozen = new Set<string>();
  for (let b = from; b <= to; b++) {
    keyBars.add(b);
    const x = list.find(k => b >= k.from && b <= k.to);
    if (!x?.link) continue;
    for (const y of list) {
      if (y === x || y.link !== x.link) continue;
      const m = y.from + (b - x.from);
      if (m > y.to) continue;
      keyBars.add(m);
      if (b === from) atBars.add(m);
      const off = song.bars[y.from].apart;
      if (off?.length) apart.set(m, new Set(off));
      const r = ranges.get(`${y.from}`);
      ranges.set(`${y.from}`, r ? { from: Math.min(r.from, m), to: Math.max(r.to, m) } : { from: m, to: m });
    }
  }
  for (const b of keyBars) { const f = isFrozen(song, b); if (f) frozen.add(f.name ?? `battuta ${f.from + 1}`); }
  const inMain = (r: { from: number; to: number }) => r.from < from || r.to > to;
  return { keyBars, atBars, apart, linked: [...ranges.values()].filter(inMain).sort((a, b) => a.from - b.from), frozen: [...frozen] };
}

/** La scala in vigore prima di ogni tratto toccato, da rimettere dove il tratto finisce se lì l'autore non ne ha dichiarata un'altra. */
function restorations(song: Song, cl: Closure): { at: number; decl: ScaleDecl }[] {
  const out: { at: number; decl: ScaleDecl }[] = [], n = song.bars.length, sorted = [...cl.keyBars].sort((a, b) => a - b);
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    if (i > 0 && sorted[i - 1] === a - 1) continue; // dentro un tratto
    let e = a;
    while (cl.keyBars.has(e + 1)) e++;
    const before = a > 0 ? activeScale(song.bars, a - 1) : null;
    if (before && e + 1 < n && !song.bars[e + 1].scale) out.push({ at: e + 1, decl: { ...before.decl } });
  }
  return out;
}

/** Che cosa farebbe la conferma, senza farla. Chi la applica rifiuta se `diagnostics` non è vuoto. */
export function previewConfirm(song: Song, p: TonalProposal, o: ConfirmOptions): ConfirmPreview {
  const out: ConfirmPreview = { replaced: [], respellings: [], diagnostics: [], linked: [], skippedTracks: [] };
  const n = song.bars.length, at = o.at, to = Math.min(o.to ?? p.to, n - 1);
  if (!Number.isInteger(at) || at < 0 || at >= n) { out.diagnostics.push(`La battuta ${at + 1} non c'è nel brano`); return out; }
  if (to < at) { out.diagnostics.push("La fine della regione viene prima dell'inizio"); return out; }
  if (!o.key && !o.scale) return out;
  let newKey = 0;
  try { newKey = compatibleKey(p.best.tonic, p.best.scaleId); } catch { out.diagnostics.push(`Scala sconosciuta: ${p.best.scaleId}`); return out; }
  const decl: ScaleDecl = { tonic: p.best.tonic, id: p.best.scaleId };
  if (o.key) out.key = { from: at, to };
  if (o.scale) out.scale = decl;
  const cl = closureOf(song, at, to);
  out.linked = cl.linked;
  for (const name of cl.frozen) out.diagnostics.push(`La sezione «${name}» è bloccata: la tonalità non si cambia da nessuna occorrenza`);

  // dichiarazioni sostituite o spezzate, lette prima di scrivere
  const bars = song.bars;
  if (o.key) {
    if (at > 0 && bars[at].key !== bars[at - 1].key) out.replaced.push(`key@${at}`);
    for (let i = at + 1; i <= to; i++) if (bars[i].key !== bars[i - 1].key) out.replaced.push(`key@${i}`);
    if (at > 0 && bars[at].key === bars[at - 1].key && bars[at].key !== newKey) out.replaced.push(`split@${at}`);
    if (to + 1 < n && bars[to + 1].key === bars[to].key && bars[to].key !== newKey) out.replaced.push(`split@${to + 1}`);
  }
  if (o.scale) for (let i = at; i <= to; i++) if (bars[i].scale) out.replaced.push(`scale@${i}`);
  if (o.scale) for (const r of restorations(song, cl)) out.replaced.push(`scale-restore@${r.at}`);

  if (!o.key || !o.respell) return out;
  // grafia: le note si riscrivono con `flip`, mai con un cambio di altezza
  const scaleSp = o.scale ? scaleSpellings(decl.tonic, decl.id, newKey) : null;
  const want = (midi: number): Spelling => { const s = scaleSp?.get(mod12(midi)); return s && flipFor(midi, newKey, s) !== null ? s : spellingOf(midi, newKey, false); };
  const keyAfter = (bar: number) => (cl.keyBars.has(bar) ? newKey : bars[bar].key);
  song.tracks.forEach((track, k) => {
    if (track.kind === "drums") return;
    if (((track.transpose ?? 0) % 12) !== 0) { out.skippedTracks.push(k); return; }
    const voices = Math.max(0, ...track.bars.map(c => c.length));
    for (let vi = 0; vi < voices; vi++) {
      // le catene di legature: una nota legata alla precedente sulla stessa corda nel movimento prima, anche oltre la stanghetta
      type Ref = { bar: number; beat: number; note: (typeof track.bars)[number][number][number]["notes"][number]; head: Ref | null; chain: Ref[] };
      const refs = new Map<string, Ref>();
      let prev: Ref[] = [];
      for (let b = 0; b < n; b++) {
        const voice = track.bars[b]?.[vi];
        if (!voice) { prev = []; continue; }
        voice.forEach((bt, bi) => {
          const here: Ref[] = [];
          for (const note of bt.notes) {
            if (note.dead) continue;
            const apartHere = cl.apart.get(b);
            if (apartHere && track.id && apartHere.has(track.id)) continue;
            const before = note.tie ? prev.find(r => r.note.s === note.s) : undefined;
            const ref: Ref = { bar: b, beat: bi, note, head: before ? before.head ?? before : null, chain: [] };
            (ref.head ?? ref).chain.push(ref);
            if (!ref.head) ref.chain = [ref];
            refs.set(`${b}:${bi}:${note.s}`, ref);
            here.push(ref);
          }
          prev = here;
        });
      }
      const heads = [...refs.values()].filter(r => !r.head);
      for (const head of heads) {
        const members = head.chain;
        if (!members.some(m => cl.keyBars.has(m.bar))) continue;
        const id = `${k}:${head.bar}:${vi}:${head.beat}:${head.note.s}`;
        if (o.overrides?.[id] === false) continue;
        const hm = midiOf(track, head.note);
        const target = cl.keyBars.has(head.bar) ? want(hm) : spellingOf(hm, bars[head.bar].key, !!head.note.flip);
        for (const m of members) {
          const need = flipFor(midiOf(track, m.note), keyAfter(m.bar), target);
          if (need === null) { out.diagnostics.push(`Le note legate alla battuta ${m.bar + 1} non possono tenere una sola grafia`); continue; }
          if (need !== !!m.note.flip) out.respellings.push({ track: k, bar: m.bar, voice: vi, beat: m.beat, s: m.note.s, flip: need });
        }
      }
    }
  });
  out.respellings.sort((a, b) => a.track - b.track || a.bar - b.bar || a.voice - b.voice || a.beat - b.beat || a.s - b.s);
  return out;
}

/** Scrive la conferma nel brano, tutta o niente: se l'anteprima ha diagnostiche lancia e non tocca nulla. */
export function applyConfirm(song: Song, p: TonalProposal, o: ConfirmOptions): void {
  const pv = previewConfirm(song, p, o);
  if (pv.diagnostics.length) throw new Error(pv.diagnostics.join("; "));
  if (!pv.key && !pv.scale) return;
  const to = Math.min(o.to ?? p.to, song.bars.length - 1), cl = closureOf(song, o.at, to);
  if (pv.key) {
    const key = compatibleKey(p.best.tonic, p.best.scaleId);
    for (const b of cl.keyBars) song.bars[b].key = key;
  }
  if (pv.scale) {
    const back = restorations(song, cl); // letta prima di scrivere
    for (const b of cl.keyBars) if (!cl.atBars.has(b)) delete song.bars[b].scale;
    for (const r of back) setScaleDecl(song.bars, r.at, r.decl);
    for (const b of cl.atBars) setScaleDecl(song.bars, b, pv.scale);
  }
  for (const r of pv.respellings) {
    const note = song.tracks[r.track].bars[r.bar][r.voice][r.beat].notes.find(x => x.s === r.s)!;
    if (r.flip) note.flip = true;
    else delete note.flip;
  }
}

/** Scrive una sigla ordinaria al posto dato (traccia e voce 0 se non dette). Nessuna sigla dedotta passa da altre strade. */
export function confirmChord(song: Song, at: { bar: number; beat: number; track?: number; voice?: number }, c: Chord): void {
  const beat = song.tracks[at.track ?? 0]?.bars[at.bar]?.[at.voice ?? 0]?.[at.beat];
  if (!beat) throw new RangeError(`Non c'è un movimento alla battuta ${at.bar + 1}, movimento ${at.beat + 1}`);
  beat.chord = chordSymbol(c);
}
