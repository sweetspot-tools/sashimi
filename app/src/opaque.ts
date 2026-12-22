// Dati di una sorgente che Sashimi non sa interpretare ancora: si tengono per rimandarli indietro uguali nello stesso formato,
// finché la battuta a cui sono legati non cambia. Nel prototipo non ci sono identità musicali stabili (Specifica 001):
// il legame è (traccia, battuta) più l'impronta del contenuto di quella battuta all'apertura.
import { Song } from "./model";
import { canonical } from "./score";

export interface OpaqueBlock {
  /** Formato e versione di provenienza, per esempio "gp5@5.10". */
  source: string;
  track: number;
  /** Identità della traccia al momento del legame: il blocco segue la traccia anche se cambia posto. Assente nei blocchi più vecchi. */
  trackId?: string;
  bar: number;
  /** Impronta della battuta (tempo, tonalità e contenuto della traccia) quando il blocco è stato legato. */
  barHash: string;
  /** Contenuto originale, in base64. */
  payload: string;
  valid: boolean;
}
/** Formato di arrivo di una scrittura. */
export interface TargetFormat { family: string; version: string }

function fnv(text: string): string {
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < text.length; i++) { a = Math.imul(a ^ text.charCodeAt(i), 0x01000193); b = Math.imul(b ^ text.charCodeAt(i), 0x85ebca6b); }
  return ((a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0"));
}
/** L'identità non è contenuto: l'impronta di un file già scritto non cambia. */
function hashAt(song: Song, track: number, bar: number): string {
  const t = song.tracks[track], b = song.bars[bar];
  return t && b && t.bars[bar] ? fnv(JSON.stringify(canonical({ ts: b.ts, key: b.key, cell: t.bars[bar] }), (k, v) => (k === "id" ? undefined : v))) : "";
}

/** Lega blocchi appena letti alle loro battute: restano validi finché la battuta non cambia. */
export function attachOpaque(song: Song, blocks: Omit<OpaqueBlock, "barHash" | "valid" | "trackId">[]): void {
  song.opaque = [...(song.opaque ?? []), ...blocks.map(b => ({ ...b, ...(song.tracks[b.track]?.id ? { trackId: song.tracks[b.track].id } : {}), barHash: hashAt(song, b.track, b.bar), valid: true }))];
}

/**
 * Dopo una modifica: un blocco la cui battuta è cambiata diventa non valido, per sempre; uno la cui battuta si è solo spostata
 * (battute inserite o tolte prima) la segue. Rende quanti blocchi sono diventati non validi.
 */
export function revalidate(song: Song): number {
  const blocks = song.opaque;
  if (!blocks?.length) return 0;
  const rows = new Map<number, string[]>(); // impronte di ogni battuta di una traccia, calcolate solo se servono
  const row = (t: number) => { let r = rows.get(t); if (!r) rows.set(t, (r = song.bars.map((_, i) => hashAt(song, t, i)))); return r; };
  let invalidated = 0;
  for (const b of blocks) {
    if (b.valid && b.trackId !== undefined) {
      // la traccia ha cambiato posto, o non c'è più
      const at = song.tracks.findIndex(t => t.id === b.trackId);
      if (at < 0) { b.valid = false; invalidated++; continue; }
      b.track = at;
    }
    if (!b.valid || hashAt(song, b.track, b.bar) === b.barHash) continue;
    let best = -1;
    row(b.track).forEach((h, i) => { if (h === b.barHash && h !== "" && (best < 0 || Math.abs(i - b.bar) < Math.abs(best - b.bar))) best = i; });
    if (best >= 0) b.bar = best;
    else { b.valid = false; invalidated++; }
  }
  return invalidated;
}

const major = (v: string) => v.split(".")[0];
/** I blocchi che si possono riscrivere in questo formato: stessa famiglia, versione compatibile, ancora validi. Altrove non si copia nulla. */
export function emit(song: Song, target: TargetFormat): OpaqueBlock[] {
  return (song.opaque ?? []).filter(b => {
    const [family, version = ""] = b.source.split("@");
    return b.valid && family === target.family && major(version) === major(target.version);
  }).map(b => ({ ...b }));
}

/**
 * Che ne è stato dei blocchi di prima: per ognuno, ancora valido oppure no. Un blocco che non c'è più, o che non vale più, conta come non valido:
 * non viene riscritto, e il rapporto dice che cosa si è perso.
 */
export function provenanceLog(before: OpaqueBlock[], after: OpaqueBlock[]): { preserved: number; invalidated: number } {
  let preserved = 0, invalidated = 0;
  for (const b of before) {
    const now = after.find(x => x.source === b.source && x.payload === b.payload && x.track === b.track);
    if (now?.valid) preserved++; else invalidated++;
  }
  return { preserved, invalidated };
}
