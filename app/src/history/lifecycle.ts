// Quando un documento si apre e quando si chiude bene (Spec 003, "editing session"; Spec 005, "Revision history").
// Aprire registra la prima versione; chiudere con modifiche registra una revisione automatica con la durata, una sola per sessione.
import * as S from "../state";
import { prefs } from "../state";
import type { Revision } from "./revisions";
import { docHistory, resetHistory } from "./session";

/** Un documento è stato aperto o creato: la sua cronologia riparte vuota e il suo stato è la prima versione. */
export const beginHistory = (at = Date.now()): void => resetHistory().begin(S.originalNow(), prefs.author, at);

/** Il documento si chiude bene, o si sostituisce con un altro: ciò che è cambiato diventa una revisione. */
export const closeHistory = (at = Date.now()): Revision | null => docHistory().close(S.originalNow(), prefs.author, at);
