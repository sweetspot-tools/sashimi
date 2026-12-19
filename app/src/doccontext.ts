// Un documento aperto, tenuto da parte quando se ne guarda un altro. Ogni modulo che ha qualcosa di suo per documento dà qui come prenderlo e come
// rimetterlo: lo stato (`state.ts`), la cronologia, le impostazioni della sessione di salvataggio, il recupero. Cambiare documento è solo questo:
// non scrive nulla sul disco e non ridisegna. Chi chiama decide quando salvare, chiudere e ridisegnare.
import { type Song, demoSong } from "./model";
import { appRecovery } from "./history/appRecovery";
import { Session, docHistory, putHistory } from "./history/session";
import { type RecoverySlice, blankRecovery, putRecovery, takeRecovery } from "./recoverysession";
import { type SessionFlags } from "./save";
import { putFlags, takeFlags } from "./savefile";
import { type DocSlice, blankDoc, putDoc, takeDoc } from "./state";

export interface DocContext {
  id: string;
  slice: DocSlice;
  history: Session;
  flags: SessionFlags;
  recovery: RecoverySlice;
  kept: ReturnType<typeof appRecovery.take>;
}

/** Il documento di adesso, com'è: nulla viene copiato, e quel che si prende resta anche al suo posto finché non si mette un altro. */
export const takeContext = (id: string): DocContext => ({ id, slice: takeDoc(), history: docHistory(), flags: takeFlags(), recovery: takeRecovery(), kept: appRecovery.take() });

/** Un documento nuovo: un brano da mostrare, e nessuna cronologia, impostazione o recupero di prima. */
export const blankContext = (id: string, song: Song = demoSong()): DocContext => ({
  id, slice: blankDoc(song), history: new Session(), flags: { lossAccepted: false, externalChanged: false, lockedReadOnly: false, recoveryLevel: false }, recovery: blankRecovery(), kept: [],
});

/** Mette il documento dato al posto di quello di adesso. */
export function putContext(c: DocContext): void {
  putDoc(c.slice);
  putHistory(c.history);
  putFlags(c.flags);
  putRecovery(c.recovery);
  appRecovery.put(c.kept);
}
