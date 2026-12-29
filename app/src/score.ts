// Il documento nativo come testo: canonico, così lo stesso brano dà sempre gli stessi byte, e riletto senza perdere nulla.
// La validazione controlla la forma, mai il contenuto musicale: uno stato provvisorio non valido deve sopravvivere (Specifica 001).
import { Song } from "./model";
import { checkThreads } from "./history/comments";
import { normalizePrint } from "./printing";

/** Da dove viene il documento aperto e che cosa si può fare con quel file. */
export interface SourceProfile {
  path: string;
  format: string;
  version: string;
  /** Impronta sha256 del contenuto letto, in esadecimale. */
  fingerprint: string;
  /** Identità del documento nativo, se ne ha una. */
  identity: string | null;
  readOnly: boolean;
}

export function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(v).sort()) {
      const x = (v as Record<string, unknown>)[k];
      if (x !== undefined) o[k] = canonical(x);
    }
    return o;
  }
  return v;
}

/** Testo canonico del brano: chiavi ordinate, campi `undefined` omessi. */
/** I dati opachi non fanno parte del testo: stanno a parte nel contenitore, con la loro validità. */
export const serializeScore = (song: Song): string => { const { opaque: _opaque, ...rest } = song; return JSON.stringify(canonical(rest)); };

const BAD = "Il file non è un documento Sashimi valido";
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Rilegge un brano. Controlla solo la forma e dice in italiano dove non torna. */
export function parseScore(text: string): Song {
  let v: unknown;
  try { v = JSON.parse(text); } catch { throw new Error(`${BAD}: il testo non è leggibile.`); }
  if (!isObj(v)) throw new Error(`${BAD}: manca il brano.`);
  if (!Array.isArray(v.bars)) throw new Error(`${BAD}: mancano le battute.`);
  if (!Array.isArray(v.tracks)) throw new Error(`${BAD}: mancano le tracce.`);
  if (v.comments !== undefined) { const why = checkThreads(v.comments); if (why) throw new Error(`${BAD}: i commenti non sono validi, ${why}.`); }
  if (v.structure !== undefined && v.structure !== "shared" && v.structure !== "independent") throw new Error(`${BAD}: la struttura non è né condivisa né indipendente.`);
  if (v.print !== undefined) v.print = normalizePrint(v.print); // un blocco di stampa sbagliato non impedisce di aprire il brano: i campi sbagliati tornano a quelli di partenza
  if (v.note !== undefined && typeof v.note !== "string") delete v.note; // una nota che non è testo non impedisce di aprire il brano
  v.bars.forEach((b, i) => {
    if (!isObj(b) || !Array.isArray(b.ts) || b.ts.length !== 2 || !b.ts.every(n => typeof n === "number")) throw new Error(`${BAD}: la battuta ${i + 1} non ha un tempo valido.`);
  });
  v.tracks.forEach((t, ti) => {
    if (!isObj(t) || !Array.isArray(t.bars)) throw new Error(`${BAD}: la traccia ${ti + 1} non ha battute.`);
    if (t.bars.length !== (v as { bars: unknown[] }).bars.length) throw new Error(`${BAD}: la traccia ${ti + 1} ha un numero di battute diverso dal brano.`);
    t.bars.forEach((voices, bi) => {
      if (!Array.isArray(voices)) throw new Error(`${BAD}: la battuta ${bi + 1} della traccia ${ti + 1} non ha voci.`);
      for (const voice of voices) {
        if (!Array.isArray(voice)) throw new Error(`${BAD}: la battuta ${bi + 1} della traccia ${ti + 1} ha una voce non valida.`);
        for (const b of voice) {
          if (!isObj(b) || typeof b.d !== "number" || !Array.isArray(b.notes) || !b.notes.every(n => isObj(n) && typeof n.s === "number" && typeof n.f === "number"))
            throw new Error(`${BAD}: un movimento della battuta ${bi + 1} della traccia ${ti + 1} non è valido.`);
        }
      }
    });
  });
  return v as unknown as Song;
}
