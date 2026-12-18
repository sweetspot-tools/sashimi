// Scrive la cronologia nel file senza toccare la musica: alla chiusura, quando si sostituisce il documento e dopo "Dai un nome alla versione".
// Il salvataggio normale la scrive insieme alla musica (`savefile.ts`).
import { invoke, isTauri } from "@tauri-apps/api/core";
import { saveSettled, session } from "../savefile";
import { st } from "../state";
import { closeHistory } from "./lifecycle";
import { Incoming, droppedBy, incomingOf, sentIds } from "./persist";
import { docHistory } from "./session";

export interface HistoryIo {
  save(a: { path: string; expected: string | null; history: Incoming[] }): Promise<{ fingerprint: string; history: (string | null)[] }>;
}
const tauriIo: HistoryIo = { save: a => invoke("save_history", a) };

/**
 * Porta nel file la cronologia di adesso, se il documento la tiene lì. Rende `false` quando non c'è nulla da fare: il documento non è
 * con cronologia, non ha un file `.score` scrivibile, o il file non è più quello che si era letto. Un errore di scrittura arriva a chi chiama.
 * Quel che serve (file, impronta, revisioni) si prende subito, prima di aspettare il disco: il documento può cambiare mentre si scrive.
 */
export async function persistHistory(io?: HistoryIo): Promise<boolean> {
  const dh = docHistory(), source = st.file?.source;
  if (!dh.versioned || !source || source.format !== "score" || source.readOnly) return false;
  if (session.externalChanged || session.lockedReadOnly || session.recoveryLevel) return false;
  if (!io && !isTauri()) return false;
  const history = incomingOf(dh.log), sent = sentIds(history);
  const done = await (io ?? tauriIo).save({ path: source.path, expected: source.fingerprint || null, history });
  source.fingerprint = done.fingerprint;
  dh.log.drop(droppedBy(sent, done.history));
  return true;
}

let lastWrite: Promise<unknown> = Promise.resolve();
/**
 * Come `persistHistory`, ma dopo il salvataggio in corso e dopo le scritture già chieste: l'impronta che serve è quella che lasciano loro.
 * Per ciò che non ha un ordine da rispettare (dopo "Dai un nome", dopo l'attivazione); chiudere e sostituire il documento prendono ciò che serve subito.
 */
export function persistWhenIdle(io?: HistoryIo): Promise<boolean> {
  const run = lastWrite.catch(() => {}).then(saveSettled).then(() => persistHistory(io));
  lastWrite = run;
  return run;
}

/**
 * Il documento si chiude o si sostituisce con un altro. Pulito: la sessione diventa una revisione e poi si scrive il file. Con modifiche non salvate
 * si scrive prima, così ciò che l'utente ha deciso di scartare non entra nella cronologia del file; in memoria la sessione si chiude comunque.
 * Un errore di scrittura non ferma la chiusura: la cronologia del file resta com'era.
 */
export async function closeAndKeep(io?: HistoryIo): Promise<void> {
  let kept: Promise<boolean>;
  if (st.dirty) { kept = persistHistory(io); closeHistory(); } else { closeHistory(); kept = persistHistory(io); }
  try { await kept; } catch (e) { console.warn("cronologia nel file", e); }
}
