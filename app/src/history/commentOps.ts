// Le operazioni sulle discussioni del documento aperto (Spec 005, "Comments and discussions"). I commenti sono contenuto del brano, ma non musica:
// non passano da `edit`, quindi non entrano tra le modifiche annullabili e annullare la musica non li tocca. Ogni operazione lavora su una copia
// e la mette nel documento solo se riesce: un rifiuto non lascia nulla a metà. Chi chiama controlla il permesso quando ci sarà un ruolo.
import { newId } from "../model";
import * as S from "../state";
import { st } from "../state";
import { Anchor, Thread, ThreadStore, addThread, editComment, removeComment, reply, setState } from "./comments";
import type { Author } from "./revisions";
import { docHistory } from "./session";
import { purgeDiscussion } from "./unversioned";

/** A che cosa si aggancia un commento fatto adesso: la nota sotto il cursore, altrimenti l'accordo, altrimenti la battuta. */
export function anchorHere(): Anchor {
  const head = docHistory().log.list()[0], revision = head?.id ?? "none";
  const note = S.note(), beat = S.beat();
  if (note?.id) return { kind: "note", target: note.id, revision };
  if (beat?.id) return { kind: "beat", target: beat.id, revision };
  const bar = st.song.bars[st.cur.bar];
  return bar?.id ? { kind: "bar", target: bar.id, revision } : { kind: "composition", revision };
}

/** Lavora su una copia della discussione e la mette nel documento solo a operazione riuscita. */
function change<T>(run: (store: ThreadStore) => T): T {
  const store: ThreadStore = structuredClone(st.song.comments ?? { threads: [] });
  const out = run(store);
  st.song.comments = store;
  S.refresh(true);
  return out;
}
const thread = (s: ThreadStore, id: string): Thread => s.threads.find(t => t.id === id) ?? (() => { throw new Error("Unknown discussion"); })();
const clean = (text: string): string => { const t = text.trim(); if (!t) throw new Error("A comment needs some text"); return t; };

export function addComment(text: string, author: Author, at: number): Thread {
  const body = clean(text);
  return change(s => addThread(s, anchorHere(), { id: newId(), author, at, text: body }));
}
export function replyIn(threadId: string, text: string, author: Author, at: number): void {
  const body = clean(text);
  change(s => { const t = thread(s, threadId); reply(t, { id: newId(), author, at, text: body, parent: t.comments[0].id }); });
}
export function setThreadState(threadId: string, state: "resolved" | "reopened", by: Author, at: number): void {
  change(s => setState(thread(s, threadId), state, by, at));
}
export function editOwn(threadId: string, commentId: string, text: string, by: Author, at: number): void {
  const body = clean(text);
  change(s => editComment(thread(s, threadId), commentId, body, by, at));
}
/** L'autore toglie il proprio commento; la moderazione del proprietario aspetta i ruoli. */
export function removeOwn(threadId: string, commentId: string, by: Author, at: number): void {
  change(s => removeComment(thread(s, threadId), commentId, by, at, false));
}
/** Toglie l'intera discussione e la sua verifica. Chi chiama ha già spiegato la perdita e ottenuto la conferma. */
export function purgeAll(): void {
  // lo stesso oggetto brano: chi lo tiene in mano non ne perde il filo
  if (!purgeDiscussion(st.song, { understandsAuditLoss: true }).comments) delete st.song.comments;
  S.refresh(true);
}
