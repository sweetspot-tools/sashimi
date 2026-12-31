// Una conversazione con l'assistente: messaggi, anteprime in ordine di arrivo e le scelte che restano da una richiesta all'altra.
// Tutte le funzioni restituiscono una conversazione nuova: quella ricevuta non cambia.
import { Song } from "../model";
import { ComposedRequest } from "./context";
import { Preview } from "./preview";
import { Scope, Target } from "./scope";

export interface Message {
  id: string; role: "user" | "assistant"; text: string;
  /** L'anteprima che questa risposta ha prodotto. */
  preview?: string;
  /** Com'era la richiesta quando è stata inviata: serve a sapere cosa si può riusare in una richiesta successiva. */
  request?: Pick<ComposedRequest, "mode" | "instruction"> & { destination: string; scope: Scope; target: Target };
}
export interface Conversation {
  id: string; messages: Message[]; previews: Preview[];
  /** L'anteprima che si sta ascoltando, se ce n'è una: è la base predefinita di una revisione. */
  auditioning: string | null;
  trackFilter: number[];
  /** Le stesse tracce per identità: dopo uno spostamento o una cancellazione di tracce il filtro segue le tracce, non le posizioni. */
  trackIds?: string[];
  includeProfile: boolean; included: { project: boolean; song: boolean };
}

let counter = 0;
const newId = (p: string) => `${p}${Date.now().toString(36)}${(++counter).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function newConversation(song: Song): Conversation {
  return { id: newId("v"), messages: [], previews: [], auditioning: null, trackFilter: song.tracks.map((_, i) => i), includeProfile: true, included: { project: true, song: true } };
}

const has = (c: Conversation, id: string | null | undefined): id is string => !!id && c.previews.some(p => p.id === id);

/** La versione da cui parte una revisione: quella indicata, altrimenti quella che si sta ascoltando. Un id che non esiste non è una base. */
export function revisionBase(c: Conversation, explicit?: string): string | null {
  if (has(c, explicit)) return explicit;
  return has(c, c.auditioning) ? c.auditioning : null;
}

/**
 * Aggiunge una proposta come candidato a sé: le precedenti restano, e `revises` dice da quale è nata.
 * Una proposta che dichiara già la propria base la tiene, purché esista. La nuova proposta diventa quella in ascolto.
 */
export function addRevision(c: Conversation, p: Preview): Conversation {
  if (c.previews.some(x => x.id === p.id)) throw new Error(`L'anteprima ${p.id} è già nella conversazione`);
  const base = has(c, p.revises) ? p.revises : revisionBase(c), { revises: _drop, ...rest } = p;
  void _drop;
  const next: Preview = base ? { ...rest, revises: base } : rest;
  return { ...c, previews: [...c.previews, next], auditioning: next.id };
}

/** Le scelte che una richiesta successiva eredita, nello stato in cui la conversazione le ha lasciate. */
export function carryForward(c: Conversation): Pick<Conversation, "trackFilter" | "trackIds" | "includeProfile" | "included"> {
  return { trackFilter: [...c.trackFilter], ...(c.trackIds ? { trackIds: [...c.trackIds] } : {}), includeProfile: c.includeProfile, included: { ...c.included } };
}

/** Si ascolta un'altra anteprima della conversazione; una che non c'è si ignora. */
export function audition(c: Conversation, id: string | null): Conversation {
  return id === null || has(c, id) ? { ...c, auditioning: id } : c;
}

export function addMessage(c: Conversation, m: Omit<Message, "id"> & { id?: string }): Conversation {
  return { ...c, messages: [...c.messages, { ...m, id: m.id ?? newId("m") }] };
}

export function setTrackFilter(c: Conversation, tracks: number[], song?: Song): Conversation {
  const list = [...new Set(tracks)].sort((a, b) => a - b), ids = song ? list.map(i => song.tracks[i]?.id) : [];
  const { trackIds: _old, ...rest } = c; void _old;
  return { ...rest, trackFilter: list, ...(song && ids.every((x): x is string => !!x) ? { trackIds: ids } : {}) };
}

/** Le posizioni delle tracce scelte nel brano di adesso: per identità se la conversazione la conosce, altrimenti come erano. */
export function filterFor(c: Conversation, song: Song): number[] {
  if (!c.trackIds) return c.trackFilter;
  const want = new Set(c.trackIds);
  return song.tracks.map((t, i) => (t.id && want.has(t.id) ? i : -1)).filter(i => i >= 0);
}

const within = (inner: { from: number; to: number }, outer: { from: number; to: number }) => inner.from >= outer.from && inner.to <= outer.to;

/**
 * Il materiale delle richieste precedenti che si può riusare in questa: solo ciò che la richiesta mostrata già comprende,
 * cioè le richieste il cui intervallo letto sta dentro quello mostrato e le cui tracce sono tutte fra quelle mostrate,
 * con la risposta che hanno ricevuto. Il resto non si manda.
 */
export function reusedFor(c: Conversation, scope: Scope): string[] { return reusedIn(reuseHistory(c), scope); }

/** Le richieste passate con l'ambito che avevano e i testi riusabili: abbastanza piccolo da stare nello stato del compositore. */
export interface Reusable { read: { from: number; to: number }; tracks: number[]; texts: string[] }
export function reuseHistory(c: Conversation): Reusable[] {
  const out: Reusable[] = [];
  c.messages.forEach((m, i) => {
    if (m.role !== "user" || !m.request) return;
    const reply = c.messages[i + 1];
    out.push({ read: { ...m.request.scope.read }, tracks: [...m.request.scope.tracks], texts: reply?.role === "assistant" ? [m.text, reply.text] : [m.text] });
  });
  return out;
}
export function reusedIn(history: Reusable[], scope: Scope): string[] {
  return history.filter(r => within(r.read, scope.read) && r.tracks.every(t => scope.tracks.includes(t))).flatMap(r => r.texts);
}
