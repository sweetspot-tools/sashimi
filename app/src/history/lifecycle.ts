// Quando un documento si apre e quando si chiude bene (Spec 003, "editing session"; Spec 005, "Revision history").
// Aprire registra la prima versione; chiudere con modifiche registra una revisione automatica con la durata, una sola per sessione.
import * as S from "../state";
import { prefs } from "../state";
import { appRecovery } from "./appRecovery";
import type { Revision, StoredRevision } from "./revisions";
import { docHistory, resetHistory } from "./session";

/**
 * Un documento è stato aperto o creato: la sua cronologia riparte vuota e il suo stato è la prima versione.
 * Un file che porta la sua cronologia la passa in `stored`: si riprende da quella.
 */
export const beginHistory = (at = Date.now(), stored?: StoredRevision[]): void => { appRecovery.clear(); resetHistory().begin(S.originalNow(), prefs.author, at, stored); };

/** Il documento si chiude bene, o si sostituisce con un altro: ciò che è cambiato diventa una revisione. */
export const closeHistory = (at = Date.now()): Revision | null => { const r = docHistory().close(S.originalNow(), prefs.author, at); appRecovery.clear(); return r; };
