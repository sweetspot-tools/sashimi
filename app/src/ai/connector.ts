// Il cliente delle connessioni: costruisce ciò che parte, dice dove va e lo manda, senza mai toccare una chiave.
// Le chiavi stanno nell'archivio sicuro del sistema e passano da qui solo verso il backend, in un senso solo.
import { invoke } from "@tauri-apps/api/core";
import { ComposedRequest } from "./context";
import { ProfileBlock } from "./modes";

export interface ConnectorConfig { id: string; kind: "local" | "anthropic"; label: string; baseUrl?: string; model: string }
export interface Destination { id: string; label: string; host: string; local: boolean }

const INVALID = "indirizzo non valido";
const ACCOUNT = /^[A-Za-z0-9_-]{1,64}$/;

const isLocalHost = (hostname: string) => {
  const h = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return h === "localhost" || h === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
};

/** Dove va la richiesta, come lo si mostra accanto a Invia: solo host e porta, mai percorso né credenziali. */
export function destinationOf(c: ConnectorConfig): Destination {
  if (c.kind === "anthropic") return { id: c.id, label: c.label, host: "api.anthropic.com", local: false };
  let u: URL;
  try { u = new URL((c.baseUrl ?? "").trim()); } catch { return { id: c.id, label: c.label, host: INVALID, local: false }; }
  if (!/^https?:$/.test(u.protocol) || !u.hostname) return { id: c.id, label: c.label, host: INVALID, local: false };
  return { id: c.id, label: c.label, host: u.host, local: isLocalHost(u.hostname) };
}

const profileText = (p: ProfileBlock): string => [
  p.genres.length ? `Genres: ${p.genres.join(", ")}` : "",
  p.artists.length ? `Artist references: ${p.artists.map(a => (a.why ? `${a.name} (${a.why})` : a.name)).join(", ")}` : "",
  p.notes ? `Notes: ${p.notes}` : "",
].filter(Boolean).join("\n");

/**
 * Ciò che parte davvero: solo materiale approvato. Le note escluse non ci sono; il contesto è già costruito dalle sole fonti approvate;
 * il materiale delle richieste precedenti, mostrato e approvato, viaggia accanto al contesto. Nessun campo può portare una credenziale.
 */
export function toProviderRequest(r: ComposedRequest): unknown {
  const context: Record<string, unknown> = { ...r.context };
  delete context.refs; // da T1 alla posizione vera: serve qui per convalidare, al modello non serve
  if (r.reused.length) context.earlier = [...r.reused];
  return {
    contract: r.contract,
    mode: r.mode,
    preset: r.preset ? `${r.preset.name}\n${r.preset.instructions}` : null,
    instruction: r.instruction,
    context,
    notes: r.notes.filter(n => n.included).map(n => `${n.label}\n${n.text}`),
    profile: r.profile ? profileText(r.profile) || null : null,
  };
}

const reason = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : "errore sconosciuto");

/** Invia la richiesta alla destinazione che la musicista ha confermato: `confirmed` è l'id che ha visto accanto a Invia. */
export async function send(c: ConnectorConfig, r: ComposedRequest, confirmed: string): Promise<{ candidates: unknown; explanation?: string }> {
  if (!confirmed || confirmed !== c.id) throw new Error("La destinazione non è stata confermata");
  if (c.kind === "local" && destinationOf(c).host === INVALID) throw new Error("L'indirizzo del modello non è valido");
  let out: unknown;
  try {
    out = await invoke("assist_send", { config: { id: c.id, kind: c.kind, ...(c.baseUrl ? { baseUrl: c.baseUrl } : {}), model: c.model }, request: toProviderRequest(r) });
  } catch (e) { throw new Error(reason(e)); }
  if (!out || typeof out !== "object" || Array.isArray(out) || !("candidates" in out)) throw new Error("La risposta del servizio non ha la forma attesa");
  const o = out as { candidates: unknown; explanation?: string | null };
  return typeof o.explanation === "string" ? { candidates: o.candidates, explanation: o.explanation } : { candidates: o.candidates };
}

const account = (id: string) => { if (!ACCOUNT.test(id)) throw new Error("Nome della connessione non valido"); return id; };

/** Salva la chiave nell'archivio sicuro del sistema. Non resta in nessun'altra forma e non torna mai indietro. */
export async function setSecret(id: string, secret: string): Promise<void> {
  const acct = account(id), key = secret.trim();
  if (!key || key.length > 512 || /[\u0000-\u001f\u007f]/.test(key)) throw new Error("La chiave non è valida: dev'essere una sola riga di testo");
  try { await invoke("assist_secret_set", { account: acct, secret: key }); } catch (e) { throw new Error(reason(e).split(key).join("[nascosto]")); }
}
export async function hasSecret(id: string): Promise<boolean> { return (await invoke<boolean>("assist_secret_has", { account: account(id) })) === true; }
export async function deleteSecret(id: string): Promise<void> { await invoke("assist_secret_delete", { account: account(id) }); }
