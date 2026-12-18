// La cronologia nel file: che cosa si manda al contenitore a ogni salvataggio e come si rilegge (Spec 005, "Revision history"; Spec 003, "versioned").
// Il contenitore è il lavoro di `crates/formats` (`History::sync_with`, `History::export`): qui si traducono solo le revisioni di questa sessione.
import type { Song } from "../model";
import { parseScore, serializeScore } from "../score";
import type { Id } from "./ids";
import type { Revision, RevisionKind, RevisionLog, StoredRevision } from "./revisions";

type KindName = "automatic" | "named" | "safety" | "recovered" | "technical";

/** Una revisione come la riceve il contenitore. `id` è quello dell'applicazione: i commenti si agganciano a quello, quindi non cambia mai. */
export interface Incoming {
  id: string; kind: KindName; name: string | null; description: string | null; important: boolean; offlinePinned: boolean;
  sessionMs: number | null; email: string | null; author: string; at: number; state: string;
}
/** Una revisione come la restituisce il contenitore. `state` manca per chi vive solo sul server. */
export interface Exported {
  id: string; kind: KindName; stateHash: string; synced: boolean; offlinePinned: boolean; local: boolean; name: string | null; category: "musical" | "technical";
  author: string; at: number; technical: string | null; description: string | null; important: boolean; sessionMs: number | null; email: string | null;
  appId: string | null; state: string | null;
}

const TO_FILE: Record<Exclude<RevisionKind, "technical">, KindName> = { auto: "automatic", named: "named", safety: "safety", recovered: "recovered" };
const FROM_FILE: Record<Exclude<KindName, "technical">, RevisionKind> = { automatic: "auto", named: "named", safety: "safety", recovered: "recovered" };

// La fotografia di una revisione non cambia mai: il suo testo si calcola una volta sola, non a ogni salvataggio.
const texts = new WeakMap<Song, string>();
const textOf = (s: Song): string => { let t = texts.get(s); if (t === undefined) texts.set(s, (t = serializeScore(s))); return t; };

const toIncoming = (r: Revision): Incoming => ({
  id: r.id, kind: TO_FILE[r.kind as Exclude<RevisionKind, "technical">], name: r.title ?? null, description: r.description ?? null, important: !!r.important, offlinePinned: !!r.offlinePinned,
  sessionMs: r.sessionMs ?? null, email: r.author.email ?? null, author: r.author.name, at: r.at, state: textOf(r.song),
});

/** Le revisioni da scrivere, dalla più vecchia. Quelle tecniche non ci sono: il file tiene le sue registrazioni tecniche a parte. */
export const incomingOf = (log: RevisionLog): Incoming[] => log.list().reverse().filter(r => r.kind !== "technical").map(toIncoming);

/** Gli id che si sono mandati, nello stesso ordine di `incomingOf`: servono a capire quali il contenitore ha tolto. */
export const sentIds = (incoming: Incoming[]): Id[] => incoming.map(i => i.id);

/** Le revisioni di un file aperto, pronte per `RevisionLog.restore`. Quelle che hanno il contenuto solo sul server non si possono mostrare e si saltano. */
export function storedOf(entries: Exported[]): StoredRevision[] {
  const out: StoredRevision[] = [];
  for (const e of entries) {
    if (e.category !== "musical" || e.kind === "technical" || e.state === null) continue;
    let song: Song;
    try { song = parseScore(e.state); } catch (x) { throw new Error(`La cronologia del file non si legge: ${x instanceof Error ? x.message : String(x)}`); }
    out.push({
      id: e.appId ?? e.id, kind: FROM_FILE[e.kind], author: { name: e.author, ...(e.email ? { email: e.email } : {}) }, at: e.at, song,
      ...(e.sessionMs !== null ? { sessionMs: e.sessionMs } : {}), ...(e.name !== null ? { title: e.name } : {}), ...(e.description !== null ? { description: e.description } : {}),
      ...(e.important ? { important: true } : {}), ...(e.synced ? { synced: true } : {}), ...(e.offlinePinned ? { offlinePinned: true } : {}),
    });
  }
  return out;
}

/** Dopo la scrittura: quali delle revisioni mandate il contenitore non ha tenuto (una per posto, `null` = tolta o mai fatta). */
export const droppedBy = (sent: Id[], kept: (string | null)[]): Id[] => sent.filter((_, i) => kept[i] === null);
