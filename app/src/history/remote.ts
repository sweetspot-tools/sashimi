// Il server condiviso: che cosa si può fare quando lo stato principale è andato avanti per conto suo (Spec 005, "Remote collaboration modes").
// Qui c'è solo ciò che decide il significato: la rete e le credenziali non ci sono. Chi parla con il server (il core, `crates/changes/src/remote.rs`)
// legge, e solo dopo che l'utente ha riguardato ciò che è arrivato il documento aperto cambia.
import type { Song } from "../model";
import { Action, Policy, Role, authorize } from "./permissions";
import { T } from "./strings";
import { RevertPlan, commitRevert, planRevert } from "./revert";
import { Author, Revision, RevisionLog } from "./revisions";

/**
 * Lo stato principale del server e quello locale sono lo stesso solo se l'ultima revisione che il server ha confermato per questa linea è proprio la sua punta.
 * Finché l'utente non fa nulla resta "divergent": lasciare il locale com'è non riconcilia niente. Gli id sono quelli del server.
 */
export function divergence(local: string | null, primary: string): "in-sync" | "divergent" {
  return local === primary ? "in-sync" : "divergent";
}

/**
 * "Tieni la mia versione": mostra che cosa cambierebbe per far tornare lo stato principale come il mio, come una nuova modifica semantica
 * (l'inversa di ciò che ha fatto il server). Non crea nulla: la revisione nasce solo con `confirmKeepMyVersion`.
 */
export function keepMyVersion(local: Song, fetchedPrimary: Song): { preview: RevertPlan } {
  return { preview: planRevert(fetchedPrimary, local, { kind: "composition" }) };
}

/**
 * Dopo la conferma: lo stato principale come l'ho ricevuto resta come revisione di sicurezza, poi viene la mia versione come revisione nuova.
 * Niente si cancella e niente si riscrive. Pubblicarla è un passo a parte, dopo questo.
 */
export function confirmKeepMyVersion(preview: RevertPlan & { ok: true }, log: RevisionLog, author: Author, at: number): Revision {
  // lo stato principale arriva senza chi l'ha fatto: la revisione di sicurezza non porta il nome di chi sta decidendo
  return commitRevert(log, preview, author, at, { name: T.remoteAuthor });
}

const HINT = "This change is already in the main version, so it cannot be rejected. To put your version back, use Keep my version: it adds a new version and keeps everything else.";

/** Rifiutare vale solo per una proposta che non è ancora nello stato principale; per ciò che c'è già si offre "Tieni la mia versione". */
export function rejectAvailability(role: Role, who: string, integrated: boolean, policy: Policy): { ok: true } | { ok: false; why: string; hint?: "keep-my-version" } {
  if (integrated) return { ok: false, why: HINT, hint: "keep-my-version" };
  const action: Action = "close-proposal";
  return authorize(role, who, action, policy);
}
