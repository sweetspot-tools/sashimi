// Scrive la cronologia nel file senza toccare la musica: alla chiusura, quando si sostituisce il documento e dopo "Dai un nome alla versione".
// Il salvataggio normale la scrive insieme alla musica (`savefile.ts`).
import { invoke, isTauri } from "@tauri-apps/api/core";
import { saveSettled, session } from "../savefile";
import { exclusive } from "../writequeue";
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
 * Il documento e il suo file si prendono subito: il documento può cambiare mentre si aspetta. La scrittura va in coda dopo il salvataggio
 * e le scritture già chieste, e l'impronta e le revisioni si leggono quando tocca a lei: sono quelle che hanno lasciato gli altri.
 */
export async function persistHistory(io?: HistoryIo): Promise<boolean> {
  const dh = docHistory(), source = st.file?.source;
  if (!dh.versioned || !source || source.format !== "score" || source.readOnly) return false;
  if (session.externalChanged || session.lockedReadOnly || session.recoveryLevel) return false;
  if (!io && !isTauri()) return false;
  return exclusive(async () => {
    const history = incomingOf(dh.log), sent = sentIds(history);
    const done = await (io ?? tauriIo).save({ path: source.path, expected: source.fingerprint || null, history });
    source.fingerprint = done.fingerprint;
    // lo stesso file può essere aperto con un altro profilo (riaperto durante la scrittura): anche quello parte da questa impronta
    const open = st.file?.source;
    if (open && open !== source && open.path === source.path) open.fingerprint = done.fingerprint;
    dh.log.drop(droppedBy(sent, done.history));
    return true;
  });
}

/**
 * Come `persistHistory`, ma il documento si prende dopo il salvataggio in corso: un "Salva con nome" può averlo spostato su un altro file.
 * Per ciò che non ha un ordine da rispettare (dopo "Dai un nome", dopo l'attivazione); chiudere e sostituire il documento prendono ciò che serve subito.
 */
export const persistWhenIdle = (io?: HistoryIo): Promise<boolean> => saveSettled().then(() => persistHistory(io));

/**
 * Il documento si chiude o si sostituisce con un altro. Pulito: la sessione diventa una revisione e poi si scrive il file. Con modifiche non salvate
 * non si scrive nulla: le revisioni fatte prima (un pacchetto mandato, una proposta applicata, un "Torna qui") portano musica che l'utente sta
 * scartando, e non devono entrare nel file. In memoria la sessione si chiude comunque.
 * Un errore di scrittura non ferma la chiusura: la cronologia del file resta com'era.
 */
export async function closeAndKeep(io?: HistoryIo): Promise<void> {
  const dirty = st.dirty;
  closeHistory();
  if (dirty) return;
  try { await persistHistory(io); } catch (e) { console.warn("cronologia nel file", e); }
}
