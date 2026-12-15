// Pacchetti di modifiche portatili (Spec 005, "Portable change packages"). Qui si costruiscono; `crates/changes` li scrive, li legge e li valida.
// Un pacchetto è una proposta: una o più revisioni consecutive di un autore, le modifiche semantiche tra lo stato da cui partono e l'ultimo,
// i commenti collegati e il contenuto minimo della base, quanto basta per confrontare e ascoltare ogni battuta toccata senza la base e senza il server.
// Non contiene mai credenziali: l'autore è quello dichiarato, la fiducia la decide chi riceve.
import type { Song } from "../model";
import { blocks } from "../sections";
import { serializeScore } from "../score";
import { Thread, stripForExport } from "./comments";
import { Change, diffSongs } from "./diff";
import type { Id } from "./ids";
import type { Author, Revision } from "./revisions";

export type PackageBase = { revision: Id } | { fingerprint: string };
/** Una revisione del pacchetto: chi e quando, senza la musica, che sta nelle modifiche. */
export interface RevisionRef { id: Id; parent: Id | null; at: number; author: Author; summary: string }
/** La risposta a una proposta: le decisioni per gruppo, le note, quanto è stato applicato e la revisione che ne è nata. Mai il brano intero. */
export interface ScorecReply {
  /** La proposta a cui risponde. */
  to: Id;
  decisions: Record<string, "accepted" | "rejected" | "undecided">;
  notes: Record<string, string>;
  applied: string[];
  revision?: RevisionRef;
}
export interface ScorecPackage {
  /** L'identità della composizione a cui si riferisce. */
  identity: string;
  /** La revisione da cui parte la proposta, o l'impronta del contenuto per chi non ne ha una. */
  base: PackageBase;
  revisions: RevisionRef[];
  changes: Change[];
  comments: Thread[];
  /** Dichiarato dal pacchetto, mai verificato. */
  author: Author;
  /** `fingerprint` è quella del brano da cui parte la proposta: chi non ha la revisione base la confronta con la sua. */
  context: { fingerprint: string; song: Song };
  /** Presente solo in un pacchetto che risponde a una proposta. */
  reply?: ScorecReply;
  /**
   * La firma, se il pacchetto è firmato: chiave pubblica e firma in esadecimale. Un pacchetto letto da un file l'ha già avuta controllata
   * contro il proprio contenuto da `crates/changes`: se c'è, è valida. Se chi la firma sia qualcuno che si conosce lo decide `trustOf`.
   */
  signature?: { key: string; sig: string };
}

/* SHA-256. Le costanti sono le parti frazionarie delle radici dei primi numeri primi, calcolate qui e provate con i vettori di prova pubblicati. */
const primes = (n: number): number[] => { const out: number[] = []; for (let p = 2; out.length < n; p++) if (out.every(q => p % q)) out.push(p); return out; };
const frac32 = (x: number) => Math.floor((x - Math.floor(x)) * 2 ** 32) >>> 0;
const K = primes(64).map(p => frac32(Math.cbrt(p)));
const H0 = primes(8).map(p => frac32(Math.sqrt(p)));
const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

/** SHA-256 del testo in UTF-8, in esadecimale minuscolo. Sincrono, perché l'impronta serve dove non si può attendere. */
export function sha256Hex(text: string): string {
  const msg = new TextEncoder().encode(text), len = msg.length, total = ((len + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(total); buf.set(msg); buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(total - 8, Math.floor(len / 0x20000000)); dv.setUint32(total - 4, (len << 3) >>> 0);
  const h = H0.slice(), w = new Uint32Array(64);
  for (let at = 0; at < total; at += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(at + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3), s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    [a, b, c, d, e, f, g, hh].forEach((x, i) => { h[i] = (h[i] + x) >>> 0; });
  }
  return h.map(x => x.toString(16).padStart(8, "0")).join("");
}

/** L'impronta del contenuto musicale: il testo canonico del brano, senza dati opachi e senza commenti. */
export const fingerprint = (song: Song): string => sha256Hex(serializeScore(stripForExport(song)));

/**
 * Il minimo della base che serve per confrontare e ascoltare le battute toccate: quelle battute con tutte le tracce, la prima battuta della
 * sezione che le contiene, tutte le occorrenze di una sezione collegata, la battuta che ha fissato il tempo in vigore e, per una battuta
 * aggiunta, quella che la precede. La tonalità e il tempo in chiave stanno su ogni battuta. Senza identità le posizioni non dicono nulla in un
 * brano ridotto, quindi il brano viaggia intero. Le posizioni di inserimento delle modifiche sono quelle del brano intero: nel contesto vengono
 * limitate alla fine, perché il contesto serve a vedere e ascoltare, e l'applicazione vera si fa sulla base.
 */
export function minimumContext(base: Song, after: Song, changes: Change[]): Song {
  const whole = base.bars.length === 0 || base.bars.some(b => !b.id);
  const at = new Map<string, number>(base.bars.map((b, i) => [b.id!, i]));
  const keep = new Set<number>();
  if (whole) base.bars.forEach((_, i) => keep.add(i));
  else {
    const add = (id: string | undefined, n = 1) => { const i = id === undefined ? undefined : at.get(id); if (i !== undefined) for (let k = 0; k < n && i + k < base.bars.length; k++) keep.add(i + k); };
    for (const c of changes) {
      add(c.barId);
      if (c.scope === "bar" || (c.scope === "meta" && c.field === "position")) add(c.target, c.span ?? 1);
      if (c.scope === "bar" && c.kind === "add" && c.field === undefined) add(after.bars[(c.place?.index ?? 0) - 1]?.id);
    }
    // the section a touched bar sits in, and every occurrence of its link
    const sections = blocks(base);
    for (const i of [...keep]) {
      const b = sections.find(x => x.from <= i && i <= x.to);
      if (!b) continue;
      keep.add(b.from);
      if (b.link) for (const o of sections) if (o.link === b.link) for (let k = o.from; k <= o.to; k++) keep.add(k);
    }
    // the tempo in force at each kept bar was set by an earlier bar
    for (const i of [...keep]) for (let j = i; j >= 0; j--) if (base.bars[j].tempo !== undefined) { keep.add(j); break; }
  }
  const order = [...keep].sort((a, b) => a - b);
  return {
    title: base.title, artist: base.artist,
    bars: order.map(i => structuredClone(base.bars[i])),
    tracks: base.tracks.map(t => ({ ...structuredClone({ ...t, bars: [] }), bars: order.map(i => structuredClone(t.bars[i])) })),
  };
}

export const declared = (a: Author): Author => ({ name: a.name, ...(a.email !== undefined ? { email: a.email } : {}) });

/**
 * Una proposta: le revisioni consecutive `revisions` (dalla più vecchia), a partire da `base`, lo stato che è il genitore della prima.
 * `identity` è l'identità della composizione; senza, vale l'impronta della base.
 */
export function buildPackage(base: Song, revisions: Revision[], comments: Thread[], author: Author, identity?: string): ScorecPackage {
  if (!revisions.length) throw new Error("A package needs at least one revision");
  for (let i = 1; i < revisions.length; i++) if (revisions[i].parent !== revisions[i - 1].id) throw new Error("The revisions of a package must be consecutive");
  const first = revisions[0], last = revisions[revisions.length - 1], print = fingerprint(base);
  const changes = diffSongs(base, last.song);
  return {
    identity: identity ?? print,
    base: first.parent !== null ? { revision: first.parent } : { fingerprint: print },
    revisions: revisions.map(r => ({ id: r.id, parent: r.parent, at: r.at, author: declared(r.author), summary: r.summary })),
    changes,
    comments: structuredClone(comments),
    author: declared(author),
    context: { fingerprint: print, song: minimumContext(base, last.song, changes) },
  };
}
