// L'anteprima: la proposta come cambiamenti che si possono scegliere uno a uno, con ciò che ciascuno richiede, e il brano che ne risulta.
// Non tocca mai il brano di base e non passa dall'editor: è un brano a parte, locale, su cui si ascolta e si confronta.
import { realize } from "../fretting";
import { Beat, Note, Song, TRACK_COLORS, Track, newTrack } from "../model";
import { Candidate, NoteSpec, Op } from "./proposal";
import { sections } from "../sections";
import { moveSections } from "./structure";

export interface Change { id: string; label: string; ops: number[]; needs: string[] } // `needs`: id dei cambiamenti richiesti
export interface Preview {
  id: string; name: string;
  /** Il brano da cui la proposta è nata: resta con l'anteprima, così si può riascoltare dopo aver modificato il brano. */
  base: Song;
  /** I riferimenti T1... del momento della richiesta, validi per `base`. */
  refs: Record<string, number>;
  candidate: Candidate; changes: Change[]; revises?: string;
}

let counter = 0;
const newId = () => `p${Date.now().toString(36)}${(++counter).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Un nome che non coincide con nessuno di quelli già presi: "Basso essenziale", poi "Basso essenziale 2". */
export function uniqueName(name: string, taken: readonly string[]): string {
  const base = name.trim() || "Proposta", set = new Set(taken);
  if (!set.has(base)) return base;
  for (let n = 2; ; n++) if (!set.has(`${base} ${n}`)) return `${base} ${n}`;
}

const ranges = (bars: number[]): string => {
  const sorted = [...new Set(bars)].sort((a, b) => a - b), out: string[] = [];
  for (let i = 0; i < sorted.length;) { let j = i; while (sorted[j + 1] === sorted[j] + 1) j++; out.push(i === j ? `${sorted[i] + 1}` : `${sorted[i] + 1}-${sorted[j] + 1}`); i = j + 1; }
  return out.join(", ");
};

/**
 * I cambiamenti di una proposta: le operazioni dello stesso tipo sulla stessa traccia stanno insieme; ogni scrittura su una traccia nuova
 * richiede la creazione della traccia, quindi si approvano insieme. `c` deve contenere solo operazioni già convalidate.
 */
/** Ciò che il modello non vede e non sa scrivere: riscrivere una battuta lo toglie. */
const EXPRESSIONS: [keyof Beat, string][] = [["dyn", "dinamica"], ["hairpin", "crescendo"], ["stroke", "colpo"], ["hand", "tecnica della mano"], ["tremolo", "tremolo"], ["grace", "acciaccatura"], ["fermata", "fermata"]];
function lostOf(cell?: Beat[][]): string[] {
  if (!cell) return [];
  const out: string[] = [];
  for (const [k, name] of EXPRESSIONS) if (cell.some(v => v.some(b => b[k] !== undefined && b[k] !== false))) out.push(name);
  if (cell.filter(v => v.length).length > 1) out.push("seconda voce");
  return out;
}
/** Quale sezione si sposta e dove va: `to` è la posizione davanti a cui si inserisce, il numero di sezioni vale "in fondo". */
function moveLabel(base: Song, op: Extract<Op, { op: "moveSection" }>): string {
  const list = sections(base), name = list[op.from]?.name;
  return `Sposta ${name ? `«${name}» (sezione ${op.from + 1})` : `la sezione ${op.from + 1}`} ${op.to >= list.length ? "in fondo" : `prima della sezione ${op.to + 1}`}`;
}
const suffix = (s?: Set<string>) => (s && s.size ? ` (sostituisce: ${[...s].join(", ")})` : "");

export function buildPreview(base: Song, c: Candidate, refs: Record<string, number>, name: string, revises?: string, taken: readonly string[] = []): Preview {
  const changes: Change[] = [], byKey = new Map<string, Change>(), trackName = new Map<string, string>(), added = new Map<string, string>(); // id di addTrack -> id del cambiamento
  const bars = new Map<string, number[]>(), lostIn = new Map<string, Set<string>>();
  c.ops.forEach((op, i) => {
    if (op.op === "addTrack") {
      const ch: Change = { id: `c${changes.length + 1}`, label: `Nuova traccia «${op.name}»`, ops: [i], needs: [] };
      changes.push(ch); added.set(op.id, ch.id); trackName.set(op.id, op.name);
      return;
    }
    if (op.op === "moveSection") {
      changes.push({ id: `c${changes.length + 1}`, label: moveLabel(base, op), ops: [i], needs: [] });
      return;
    }
    const key = `${op.op}:${op.track}`;
    const nm = trackName.get(op.track) ?? base.tracks[refs[op.track]]?.name ?? op.track;
    let ch = byKey.get(key);
    if (!ch) {
      ch = { id: `c${changes.length + 1}`, label: "", ops: [], needs: added.has(op.track) ? [added.get(op.track)!] : [] };
      byKey.set(key, ch); changes.push(ch);
    }
    ch.ops.push(i);
    const list = bars.get(key) ?? [];
    for (let b = op.from; b <= op.to; b++) list.push(b);
    bars.set(key, list);
    const at = refs[op.track];
    if (op.op === "setBars" && at !== undefined && base.tracks[at]) {
      const set = lostIn.get(key) ?? new Set<string>();
      for (let b = op.from; b <= op.to; b++) for (const w of lostOf(base.tracks[at].bars[b])) set.add(w);
      lostIn.set(key, set);
    }
    ch.label = `${op.op === "setBars" ? "Note su" : "Svuota"} «${nm}», battute ${ranges(list)}${suffix(lostIn.get(key))}`;
  });
  return { id: newId(), name: uniqueName(name, taken), base: structuredClone(base), refs: { ...refs }, candidate: structuredClone(c), changes, ...(revises ? { revises } : {}) };
}

/** I cambiamenti scelti più tutti quelli che richiedono, a cascata, nell'ordine della proposta. Un id che non esiste si ignora. */
export function closure(p: Preview, picked: string[]): string[] {
  const byId = new Map(p.changes.map(c => [c.id, c])), out = new Set<string>();
  const visit = (id: string) => { if (out.has(id)) return; const c = byId.get(id); if (!c) return; out.add(id); c.needs.forEach(visit); };
  picked.forEach(visit);
  return p.changes.map(c => c.id).filter(id => out.has(id));
}

const beatOf = (g: NoteSpec): Beat => {
  const b: Beat = { d: g.d, notes: [] };
  if (g.dots) b.dots = g.dots;
  if (g.tup) b.tup = [...g.tup];
  if (g.text) b.text = g.text;
  if (g.chord) b.chord = g.chord;
  if (!g.pitches.length) { b.rest = true; return b; }
  return b;
};

/** Scrive un gruppo di note sullo strumento: corda e tasto fissati si rispettano, il resto lo sceglie l'editor. */
function writeBeat(t: Track, g: NoteSpec, near: number): { beat: Beat; near: number } {
  const beat = beatOf(g), used: number[] = [];
  for (const p of g.pitches) {
    const r = realize(t, p, used, near, g.pitches.length === 1 ? { s: g.s, f: g.f } : {});
    if ("error" in r) throw new Error(`L'altezza ${p} non si può suonare su ${t.name}`);
    used.push(r.s); near = r.f;
    const n: Note = { s: r.s, f: r.f, ...(g.tech ?? {}) };
    beat.notes.push(n);
  }
  return { beat, near };
}

/** Il brano che si ottiene con i cambiamenti scelti (e quelli richiesti) applicati alla base. Non cambia mai la base. */
export function resultOf(p: Preview, picked: string[]): Song {
  const song = structuredClone(p.base), want = new Set(closure(p, picked));
  const idx = new Set<number>();
  for (const c of p.changes) if (want.has(c.id)) c.ops.forEach(i => idx.add(i));
  const created = new Map<string, number>(); // id di addTrack -> posizione nel brano
  const moves: Op[] = [];
  p.candidate.ops.forEach((op: Op, i) => {
    if (!idx.has(i)) return;
    if (op.op === "addTrack") {
      const t = newTrack(op.kind, op.name, song.bars.length, TRACK_COLORS[song.tracks.length % TRACK_COLORS.length]);
      t.id = `ai-${p.id}-${op.id}`; // la stessa anteprima dà sempre la stessa traccia
      created.set(op.id, song.tracks.push(t) - 1);
      return;
    }
    if (op.op === "moveSection") { moves.push(op); return; } // le sezioni si spostano alla fine, con `structure.ts`
    const ti = created.get(op.track) ?? p.refs[op.track];
    const t = song.tracks[ti];
    if (!t) return;
    if (op.op === "clearBars") { for (let b = op.from; b <= op.to; b++) t.bars[b] = [[]]; return; }
    let near = 3;
    op.bars.forEach((groups, k) => {
      const voice: Beat[] = [];
      for (const g of groups) { const w = writeBeat(t, g, near); voice.push(w.beat); near = w.near; }
      t.bars[op.from + k] = [voice];
    });
  });
  if (moves.length) moveSections(song, moves);
  return song;
}
