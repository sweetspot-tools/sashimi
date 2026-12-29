// Anteprime e conversazioni restano sul dispositivo, associate al brano. Nessun segreto entra qui: le credenziali vivono altrove
// (archivio sicuro del sistema) e ciò che si salva passa da `sanitize`. Nessuna sincronizzazione fra dispositivi.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Conversation } from "./conversation";

export type Identity = { kind: "native"; id: string } | { kind: "external"; fingerprint: string; name: string; format: string };
export interface ExternalEntry { fingerprint: string; name: string; format: string; conversations: Conversation[] }
export interface Store {
  version: 1; native: Record<string, Conversation[]>; external: ExternalEntry[];
  /** Il profilo musicale e se il primo passo è già stato offerto: vivono qui, ma non sono di nessun brano. */
  profile?: unknown; onboarded?: boolean;
}

const KEY = "sashimi.assist";
export const MAX_CONVERSATIONS = 50;
/** Ogni anteprima porta con sé una copia del brano: se ne tengono le ultime. */
export const MAX_PREVIEWS = 20;

/** La chiave della conversazione in corso: un brano senza file è identificato dalla sua scheda, non da un nome che hanno tutti. */
export const sessionKey = (id: Identity | null, tab: string): string => (id ? JSON.stringify(id) : `scheda:${tab}`);
export const emptyStore = (): Store => ({ version: 1, native: {}, external: [] });

/** L'identità con cui un brano aperto si ritrova: nativa se il file ne ha una (Spec 003), altrimenti nome, formato e impronta del contenuto letto. Un brano mai salvato non ne ha. */
export function identityOf(file: { name: string; format: string; source: { identity?: string | null; fingerprint?: string } | null } | null): Identity | null {
  if (!file) return null;
  if (file.source?.identity) return { kind: "native", id: file.source.identity };
  return { kind: "external", fingerprint: file.source?.fingerprint ?? "", name: file.name, format: file.format };
}

type Found = { status: "found"; conversations: Conversation[] } | { status: "none" } | { status: "ambiguous"; candidates: string[] };

/**
 * Cosa si ricorda di questo brano. Un brano nativo si ritrova per identità, ovunque sia finito il file.
 * Un file esterno si ritrova per impronta; se l'impronta non c'è ma ci sono voci con lo stesso nome e formato
 * non si attacca nulla da soli: si chiede.
 */
export function associate(store: Store, id: Identity): Found {
  if (id.kind === "native") {
    const list = store.native[id.id];
    return list?.length ? { status: "found", conversations: list } : { status: "none" };
  }
  const exact = store.external.find(e => e.fingerprint === id.fingerprint);
  if (exact) return { status: "found", conversations: exact.conversations };
  const like = store.external.filter(e => e.name === id.name && e.format === id.format);
  return like.length ? { status: "ambiguous", candidates: like.map(e => e.fingerprint) } : { status: "none" };
}

/** La musicista conferma che il file aperto è quello della voce `candidate`: da ora la storia lo segue. */
export function confirmAssociation(store: Store, id: Identity, candidate: string): Store {
  if (id.kind === "native") return store;
  const next = structuredClone(store), from = next.external.find(e => e.fingerprint === candidate);
  if (!from) throw new Error("La storia da associare non esiste più");
  if (candidate === id.fingerprint) return next;
  if (next.external.some(e => e.fingerprint === id.fingerprint)) throw new Error("Questo file ha già una storia propria");
  from.fingerprint = id.fingerprint; from.name = id.name; from.format = id.format;
  return next;
}

/** Sostituisce le conversazioni di un brano. Passano da `sanitize`; se sono troppe restano le ultime. */
export function remember(store: Store, id: Identity, conversations: Conversation[]): Store {
  const next = structuredClone(store), list = conversations.slice(-MAX_CONVERSATIONS).map(sanitize);
  if (id.kind === "native") { if (list.length) next.native[id.id] = list; else delete next.native[id.id]; return next; }
  const at = next.external.findIndex(e => e.fingerprint === id.fingerprint);
  if (!list.length) { if (at >= 0) next.external.splice(at, 1); return next; }
  const entry: ExternalEntry = { fingerprint: id.fingerprint, name: id.name, format: id.format, conversations: list };
  if (at >= 0) next.external[at] = entry; else next.external.push(entry);
  return next;
}

/* ---------- ciò che sembra una credenziale non si scrive ---------- */
const HIDDEN = "[nascosto]";
const SECRETS: RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\bsk-[A-Za-z0-9_-]{8,}/g,
  /\b(?:xai|gsk|pplx|hf|ghp|gho|github_pat|AKIA|AIza)[A-Za-z0-9_-]{16,}/g,
  /\b(?:api[_-]?key|apikey|token|secret|password|passwd|authorization)\b\s*[:=]\s*["']?[^\s"',;]{6,}/gi,
];
export const redact = (s: string): string => SECRETS.reduce((t, re) => t.replace(re, HIDDEN), s);

/** Una copia della conversazione senza nulla che somigli a una credenziale nei testi che l'utente o il provider hanno scritto. Il brano di base non si tocca. */
export function sanitize(c: Conversation): Conversation {
  const o = structuredClone(c);
  if (o.previews.length > MAX_PREVIEWS) {
    o.previews = o.previews.slice(-MAX_PREVIEWS);
    const left = new Set(o.previews.map(p => p.id));
    for (const p of o.previews) if (p.revises && !left.has(p.revises)) delete p.revises;
    for (const m of o.messages) if (m.preview && !left.has(m.preview)) delete m.preview;
    if (o.auditioning && !left.has(o.auditioning)) o.auditioning = null;
  }
  for (const m of o.messages) {
    m.text = redact(m.text);
    if (m.request) { m.request.instruction = redact(m.request.instruction); m.request.destination = redact(m.request.destination); }
  }
  for (const p of o.previews) {
    p.name = redact(p.name); p.candidate.name = redact(p.candidate.name);
    if (p.candidate.explanation) p.candidate.explanation = redact(p.candidate.explanation);
    for (const ch of p.changes) ch.label = redact(ch.label);
  }
  return o;
}

/* ---------- lettura e scrittura ---------- */
const bad = () => new Error("Il file delle proposte non è leggibile: non lo modifico per non perdere quelle che contiene.");
export function parseStore(text: string | null): Store {
  if (!text) return emptyStore();
  let s: Store;
  try { s = JSON.parse(text); } catch { throw bad(); }
  if (s?.version !== 1 || !s.native || typeof s.native !== "object" || Array.isArray(s.native) || !Array.isArray(s.external)) throw bad();
  if (!Object.values(s.native).every(Array.isArray) || !s.external.every(e => e && Array.isArray(e.conversations) && typeof e.fingerprint === "string")) throw bad();
  return s;
}
export async function loadStore(): Promise<Store> {
  return parseStore(isTauri() ? await invoke<string | null>("assist_load") : localStorage.getItem(KEY));
}
export async function saveStore(s: Store): Promise<void> {
  const text = JSON.stringify(s);
  if (isTauri()) await invoke("assist_save", { text }); else localStorage.setItem(KEY, text);
}
/** Rilegge prima di scrivere, così due finestre aperte non si cancellano la storia a vicenda. */
export async function changeStore(change: (s: Store) => Store): Promise<Store> {
  const next = change(await loadStore());
  await saveStore(next);
  return next;
}
