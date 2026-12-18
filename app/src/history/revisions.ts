// Revisioni musicali: chi ha fatto che cosa, quando, e le pietre miliari con un nome (Spec 005, "Revision history").
// Lavora sull'Originale (`originalNow()`): la vista con un'alternativa attiva non è mai una revisione. Gli esperimenti non ne fanno ancora parte.
// La regola di pulizia è quella di `crates/formats/src/history.rs` (`retained`), ripetuta qui con le stesse parole.
import { Song, newId } from "../model";
import { Change, diffSongs } from "./diff";
import type { Id } from "./ids";

export interface Author { name: string; email?: string }
/** `technical`: sincronizzazione, combinazione attiva, manutenzione e impacchettamento; si registra ma la cronologia normale non la mostra. */
export type RevisionKind = "auto" | "named" | "safety" | "recovered" | "technical";
export interface Revision {
  id: Id; parent: Id | null; author: Author; at: number; sessionMs?: number;
  kind: RevisionKind; title?: string; description?: string; important?: boolean;
  /** L'ultimo riferimento dal server si è visto risolvere a questa revisione. */
  synced?: boolean;
  /** L'utente ha chiesto di tenerne il contenuto sempre in locale. */
  offlinePinned?: boolean;
  /** Lo stato musicale: la stessa fotografia immutabile per tutta la vita della revisione. */
  song: Song;
  sections: string[]; tracks: number[]; bars: [number, number][]; summary: string;
}
/** Ciò che il file conserva di una revisione: il resto (genitore, dove, riassunto) si ricava rileggendo la sequenza. */
export type StoredRevision = Pick<Revision, "id" | "author" | "at" | "kind" | "song"> & Partial<Pick<Revision, "sessionMs" | "title" | "description" | "important" | "synced" | "offlinePinned">>;
export interface Filter { author?: string; track?: number; section?: string; from?: number; to?: number }

const ranges = (bars: number[]): [number, number][] => {
  const out: [number, number][] = [];
  for (const b of [...new Set(bars)].sort((x, y) => x - y)) { const last = out[out.length - 1]; if (last && b === last[1] + 1) last[1] = b; else out.push([b, b]); }
  return out;
};
/** Che cosa cambia rispetto alla testa e dove: serve a chi registra una revisione e a chi rilegge quelle di un file. */
function derive(head: Revision | undefined, song: Song) {
  const changes = head ? diffSongs(head.song, song) : [];
  const where = head
    ? { sections: [...new Set(changes.map(c => c.section).filter((s): s is string => !!s))], tracks: [...new Set(changes.filter(c => c.track !== undefined).map(c => c.track!))], bars: ranges(changes.filter(c => c.bar >= 0).map(c => c.bar)) }
    : { sections: [...new Set(song.bars.map(b => b.section).filter((s): s is string => !!s))], tracks: song.tracks.map((_, i) => i), bars: song.bars.length ? [[0, song.bars.length - 1]] as [number, number][] : [] };
  const state = head && !changes.length ? head.song : song;
  return { changes, fields: { song: state, ...where, summary: head ? (changes.length ? summarize(changes, song) : "Same as the previous version") : "First version" } };
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** In inglese, per chi legge la cronologia: "3 notes changed in Chorus, Guitar 1, bars 9-12". */
export function summarize(changes: Change[], song?: Song): string {
  if (!changes.length) return "No changes";
  const what = new Map<string, Set<string>>(), meta: string[] = [];
  for (const c of changes) {
    if (c.scope === "meta" && c.field !== "position") { const t = `${c.field} changed`; if (!meta.includes(t)) meta.push(t); continue; }
    const structural = c.field === undefined || c.field === "position";
    const noun = c.scope === "meta" ? "section" : c.scope === "bar" || c.scope === "track" ? (structural && c.scope !== "bar" || c.field === undefined ? c.scope : `${c.scope} setting`) : c.scope;
    const verb = c.kind === "move" ? "moved" : structural ? (c.kind === "add" ? "added" : c.kind === "remove" ? "removed" : "changed") : "changed";
    const key = `${noun}|${verb}`;
    (what.get(key) ?? what.set(key, new Set()).get(key)!).add(`${c.scope}:${c.target}`);
  }
  const order = ["note", "beat", "bar", "bar setting", "track", "track setting", "section"];
  const parts = [...what].sort(([p], [q]) => order.indexOf(p.split("|")[0]) - order.indexOf(q.split("|")[0])).map(([key, set]) => { const [noun, verb] = key.split("|"); return `${plural(set.size, noun)} ${verb}`; });
  const head = [...parts, ...meta].join(", ");
  const sections = [...new Set(changes.map(c => c.section).filter((s): s is string => !!s))];
  const tracks = [...new Set(changes.filter(c => c.track !== undefined && c.bar >= 0).map(c => c.track!))].sort((a, b) => a - b).map(t => song?.tracks[t]?.name ?? `track ${t + 1}`);
  const bars = ranges(changes.filter(c => c.bar >= 0).map(c => c.bar));
  const where = [...sections, ...tracks];
  if (bars.length) where.push(`${bars.length === 1 && bars[0][0] === bars[0][1] ? "bar" : "bars"} ${bars.map(([a, b]) => (a === b ? `${a + 1}` : `${a + 1}-${b + 1}`)).join(", ")}`);
  return where.length ? `${head} in ${where.join(", ")}` : head;
}

export class RevisionLog {
  /** Dalla più vecchia alla più recente: l'ultima è la testa, la revisione dello stato di adesso. */
  private revs: Revision[] = [];

  /**
   * Registra lo stato `song`. Uno stato uguale a quello della testa non fa una revisione, nemmeno se è stato cambiato e rimesso (restituisce null);
   * una pietra miliare su richiesta si fa comunque e condivide la fotografia della testa.
   */
  commit(song: Song, kind: RevisionKind, author: Author, at: number, sessionMs?: number): Revision | null {
    const head = this.revs[this.revs.length - 1];
    const d = derive(head, song);
    if (head && !d.changes.length && kind !== "named") return null;
    const r: Revision = { id: newId(), parent: head?.id ?? null, author, at, ...(sessionMs !== undefined ? { sessionMs } : {}), kind, ...d.fields };
    this.revs.push(r);
    return r;
  }

  /**
   * Rimette le revisioni lette da un file, dalla più vecchia: ogni genitore, luogo e riassunto si ricava come quando furono fatte.
   * Solo su una cronologia vuota: ciò che c'è già non si sovrascrive.
   */
  restore(items: StoredRevision[]): void {
    if (this.revs.length) throw new Error("La cronologia non è vuota.");
    for (const it of items) {
      const head = this.revs[this.revs.length - 1];
      const { id, author, at, kind, song, sessionMs, title, description, important, synced, offlinePinned } = it;
      const d = derive(head, song);
      this.revs.push({
        id, parent: head?.id ?? null, author, at, kind, ...d.fields,
        ...(sessionMs !== undefined ? { sessionMs } : {}), ...(title !== undefined ? { title } : {}), ...(description !== undefined ? { description } : {}),
        ...(important ? { important: true } : {}), ...(synced ? { synced: true } : {}), ...(offlinePinned ? { offlinePinned: true } : {}),
      });
    }
  }

  /** Il file ha tolto queste revisioni (la finestra di pulizia): spariscono anche qui, mai la testa. Gli id che non si conoscono si ignorano. */
  drop(ids: Id[]): void {
    const head = this.revs[this.revs.length - 1];
    if (!head) return;
    const gone = new Set(ids);
    this.remove(new Set(this.revs.filter(r => r.id === head.id || !gone.has(r.id)).map(r => r.id)));
  }

  /** Tiene solo le revisioni di `stay`, e a chi resta dà per genitore l'antenato più vicino che resta. Restituisce gli id tolti, dalla più vecchia. */
  private remove(stay: Set<Id>): Id[] {
    const gone = this.revs.filter(r => !stay.has(r.id)).map(r => r.id);
    if (!gone.length) return [];
    const parent = new Map(this.revs.map(r => [r.id, r.parent]));
    this.revs = this.revs.filter(r => stay.has(r.id)).map(r => {
      let p = r.parent;
      while (p !== null && !stay.has(p)) p = parent.get(p) ?? null;
      return p === r.parent ? r : { ...r, parent: p };
    });
    return gone;
  }

  private find(id: Id): number {
    const i = this.revs.findIndex(r => r.id === id);
    if (i < 0) throw new Error(`Revisione sconosciuta ${id}`);
    return i;
  }
  /** Titolo e descrizione cambiano, lo stato a cui rimandano no: è la stessa fotografia. */
  rename(id: Id, title: string, description?: string) {
    const i = this.find(id);
    this.revs[i] = { ...this.revs[i], title, ...(description !== undefined ? { description } : {}) };
  }
  markImportant(id: Id, on: boolean) {
    const i = this.find(id), { important: _i, ...rest } = this.revs[i];
    this.revs[i] = on ? { ...rest, important: true } : rest;
  }
  /** Il server ha confermato questa revisione: da qui in poi la finestra può contarla. */
  markSynced(id: Id) { const i = this.find(id); this.revs[i] = { ...this.revs[i], synced: true }; }

  /** Le più recenti per prime. */
  list(f: Filter = {}): Revision[] {
    return this.revs.filter(r =>
      (f.author === undefined || r.author.name === f.author) && (f.track === undefined || r.tracks.includes(f.track)) &&
      (f.section === undefined || r.sections.includes(f.section)) && (f.from === undefined || r.at >= f.from) && (f.to === undefined || r.at <= f.to),
    ).reverse();
  }

  /**
   * Toglie le revisioni che nessuna regola protegge e ne restituisce gli id, dalla più vecchia. Restano: la testa, le pietre miliari con nome,
   * quelle segnate importanti o fissate (`pinned`), quelle tenute in locale, con un server quelle non ancora sincronizzate, e le `keep`
   * più recenti tra le altre, che con un server devono essere sincronizzate. Chi resta riceve per genitore l'antenato più vicino che resta.
   */
  prune(keep: number, pinned: (r: Revision) => boolean, hasRemote = false): Id[] {
    const head = this.revs[this.revs.length - 1];
    if (!head) return [];
    const stay = new Set<Id>([head.id]);
    for (const r of this.revs) if (r.kind === "named" || r.important || r.offlinePinned || pinned(r) || (hasRemote && !r.synced)) stay.add(r.id);
    this.revs.slice(0, -1).reverse().filter(r => r.kind !== "named" && (r.synced || !hasRemote)).slice(0, keep).forEach(r => stay.add(r.id));
    return this.remove(stay);
  }

  /**
   * Prima di un'operazione che può sostituire molto lavoro (ripristino, applicazione di una proposta) si registra lo stato di adesso come
   * revisione di sicurezza. Se la testa lo contiene già non serve nulla di nuovo. L'operazione che fallisce lascia la revisione dov'è.
   */
  guard<T>(current: Song, author: Author, at: number, run: () => T, safetyAuthor: Author = author): T {
    this.commit(current, "safety", safetyAuthor, at);
    return run();
  }
}
