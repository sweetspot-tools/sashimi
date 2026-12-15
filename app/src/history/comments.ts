// Commenti e discussioni (Spec 005, "Comments and discussions"). I thread stanno nel brano e viaggiano con le fotografie, ma non sono musica:
// non entrano nella differenza semantica, né in una revisione musicale, né in nessuna esportazione. Annullare una modifica musicale non li tocca.
// Il contesto che cambia non sposta mai un commento: si dice che cosa è cambiato dalla revisione a cui era agganciato.
import { Song, newId } from "../model";
import { blocks } from "../sections";
import { Change, diffSongs } from "./diff";
import type { Id } from "./ids";
import type { Author } from "./revisions";

export type Anchor =
  | { kind: "note" | "beat" | "bar" | "track" | "section" | "change" | "revision"; target: Id; revision: Id }
  | { kind: "range"; from: Id; to: Id; revision: Id } | { kind: "composition"; revision: Id };
export interface Comment { id: Id; author: Author; at: number; text: string; parent?: Id; removed?: "author" | "owner" }
export interface AuditEntry { at: number; author: Author; op: "edit" | "resolve" | "reopen" | "delete" | "tombstone"; comment?: Id; /** Il testo prima di una modifica. */ before?: string }
export interface Thread { id: Id; anchor: Anchor; comments: Comment[]; state: "open" | "resolved" | "reopened"; audit: AuditEntry[] }
export interface ThreadStore { threads: Thread[] }

const sameAuthor = (a: Author, b: Author) => a.name === b.name && a.email === b.email;
const find = (t: Thread, id: Id) => t.comments.find(c => c.id === id) ?? (() => { throw new Error(`Commento sconosciuto ${id}`); })();

export function addThread(s: ThreadStore, a: Anchor, c: Comment): Thread {
  const t: Thread = { id: newId(), anchor: a, comments: [c], state: "open", audit: [] };
  s.threads.push(t);
  return t;
}
export function reply(t: Thread, c: Comment): void {
  if (c.parent !== undefined) find(t, c.parent);
  if (t.comments.some(x => x.id === c.id)) throw new Error(`Commento già presente ${c.id}`);
  t.comments.push(c);
}
/** Chi può scrivere risolve e riapre. Chiedere lo stato che il thread ha già non cambia né registra nulla. */
export function setState(t: Thread, state: "resolved" | "reopened", by: Author, at: number): void {
  if (state === "resolved" ? t.state === "resolved" : t.state !== "resolved") return;
  t.state = state;
  t.audit.push({ at, author: by, op: state === "resolved" ? "resolve" : "reopen" });
}
/** Solo l'autore modifica il proprio commento; il testo di prima resta nella verifica. */
export function editComment(t: Thread, id: Id, text: string, by: Author, at: number): void {
  const c = find(t, id);
  if (c.removed) throw new Error("Un commento rimosso non si modifica");
  if (!sameAuthor(c.author, by)) throw new Error("Solo l'autore modifica un commento");
  if (c.text === text) return;
  t.audit.push({ at, author: by, op: "edit", comment: id, before: c.text });
  c.text = text;
}
/**
 * Il commento resta al suo posto senza testo, perché le risposte non perdano il genitore. L'autore lascia una voce "delete", il proprietario
 * una "tombstone". Chi non è né l'uno né l'altro non può rimuovere.
 */
export function removeComment(t: Thread, id: Id, by: Author, at: number, owner: boolean): void {
  const c = find(t, id);
  if (c.removed) throw new Error("Il commento è già rimosso");
  if (!owner && !sameAuthor(c.author, by)) throw new Error("Solo l'autore o il proprietario rimuove un commento");
  c.text = ""; c.removed = owner ? "owner" : "author";
  t.audit.push({ at, author: by, op: owner ? "tombstone" : "delete", comment: id });
}

interface Index { bars: Map<Id, number>; tracks: Set<Id>; beats: Map<Id, Id[]>; notes: Set<Id>; bar: Map<Id, number> }
/** Dove sta ogni identità del brano. */
function index(song: Song): Index {
  const x: Index = { bars: new Map(), tracks: new Set(), beats: new Map(), notes: new Set(), bar: new Map() };
  song.bars.forEach((b, i) => { if (b.id) x.bars.set(b.id, i); });
  for (const t of song.tracks) {
    x.tracks.add(t.id);
    t.bars.forEach((cell, i) => cell.forEach(v => v.forEach(b => {
      if (b.id) { x.beats.set(b.id, b.notes.map(n => n.id!).filter(Boolean)); x.bar.set(b.id, i); }
      for (const n of b.notes) if (n.id) { x.notes.add(n.id); x.bar.set(n.id, i); }
    })));
  }
  return x;
}
/** La battuta che contiene un'identità: una battuta, un movimento o una nota. */
const barOf = (x: Index, id: Id) => x.bars.get(id) ?? x.bar.get(id);
const exists = (a: Anchor, x: Index): boolean => {
  switch (a.kind) {
    case "note": return x.notes.has(a.target);
    case "beat": return x.beats.has(a.target);
    case "bar": case "section": return x.bars.has(a.target);
    case "track": return x.tracks.has(a.target);
    case "range": return barOf(x, a.from) !== undefined && barOf(x, a.to) !== undefined;
    default: return true;
  }
};

/**
 * Che cosa è successo al bersaglio del commento. Non lo sposta: `found` dice se c'è ancora, `removed` se è stato tolto dopo che c'era,
 * `changedSince` le differenze che lo riguardano tra la revisione a cui è agganciato e quella di adesso. `songAt` rende il brano di una
 * revisione, se la si ha: senza, non si possono elencare le differenze.
 */
export function anchorStatus(t: Thread, song: Song, currentRevision: Id, songAt?: (revision: Id) => Song | undefined): { found: boolean; removed: boolean; changedSince: Change[] } {
  const a = t.anchor, now = index(song), found = exists(a, now), old = a.revision === currentRevision ? undefined : songAt?.(a.revision);
  const was = old && index(old);
  const removed = !found && (!was || exists(a, was));
  if (!old || !was) return { found, removed, changedSince: [] };
  const all = diffSongs(old, song);
  const span = (from: Id, to: Id): [number, number] | null => {
    const p = barOf(now, from) ?? barOf(was, from), q = barOf(now, to) ?? barOf(was, to);
    return p === undefined || q === undefined ? null : [Math.min(p, q), Math.max(p, q)];
  };
  let pick: (c: Change) => boolean = () => false;
  switch (a.kind) {
    case "note": pick = c => c.target === a.target; break;
    case "beat": { const inside = new Set([...(now.beats.get(a.target) ?? []), ...(was.beats.get(a.target) ?? [])]); pick = c => c.target === a.target || inside.has(c.target); break; }
    case "bar": pick = c => c.barId === a.target || c.target === a.target; break;
    case "track": pick = c => c.trackId === a.target || (c.scope === "track" && c.target === a.target); break;
    case "section": {
      // il blocco che comincia dalla battuta agganciata, nel brano di adesso o, se è stata tolta, in quello vecchio
      const here = now.bars.get(a.target), from = here ?? was.bars.get(a.target), block = from === undefined ? undefined : blocks(here !== undefined ? song : old).find(b => b.from === from);
      const r: [number, number] | null = block ? [block.from, block.to] : from === undefined ? null : [from, from];
      pick = c => !!r && c.bar >= r[0] && c.bar <= r[1]; break;
    }
    case "range": { const r = span(a.from, a.to); pick = c => !!r && c.bar >= r[0] && c.bar <= r[1]; break; }
    case "composition": pick = () => true; break;
  }
  return { found, removed, changedSince: all.filter(pick) };
}

/** Il brano com'è per un'esportazione musicale: senza commenti. Se non ce ne sono rende lo stesso brano. */
export function stripForExport(song: Song): Song {
  if (!song.comments) return song;
  const { comments: _c, ...rest } = song;
  return rest;
}

const KINDS = ["note", "beat", "bar", "track", "section", "change", "revision", "range", "composition"];
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isAuthor = (v: unknown) => isObj(v) && isStr(v.name) && (v.email === undefined || isStr(v.email));
/** La forma dei commenti letti da un file, o il motivo per cui non va. Non guarda a che cosa i commenti si riferiscono. */
export function checkThreads(v: unknown): string | null {
  if (!isObj(v) || !Array.isArray(v.threads)) return "manca l'elenco dei thread";
  for (const [i, t] of v.threads.entries()) {
    const where = `il thread ${i + 1}`;
    if (!isObj(t) || !isStr(t.id)) return `${where} non ha un'identità`;
    const a = t.anchor;
    if (!isObj(a) || !isStr(a.kind) || !KINDS.includes(a.kind) || !isStr(a.revision)) return `${where} non ha un aggancio valido`;
    if (a.kind === "range" ? !isStr(a.from) || !isStr(a.to) : a.kind !== "composition" && !isStr(a.target)) return `${where} ha un aggancio senza bersaglio`;
    if (t.state !== "open" && t.state !== "resolved" && t.state !== "reopened") return `${where} non ha uno stato valido`;
    if (!Array.isArray(t.audit) || !t.audit.every(e => isObj(e) && typeof e.at === "number" && isAuthor(e.author) && ["edit", "resolve", "reopen", "delete", "tombstone"].includes(e.op as string))) return `${where} ha una verifica non valida`;
    if (!Array.isArray(t.comments) || !t.comments.every(c => isObj(c) && isStr(c.id) && isStr(c.text) && typeof c.at === "number" && isAuthor(c.author) && (c.parent === undefined || isStr(c.parent)) && (c.removed === undefined || c.removed === "author" || c.removed === "owner"))) return `${where} ha un commento non valido`;
  }
  return null;
}
