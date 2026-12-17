// I recuperi protetti del documento aperto: una copia in memoria per la sessione e, come può, la stessa scrittura di recupero del documento,
// che resta finché un salvataggio verificato non la rende inutile. Si svuotano quando il documento si chiude o si sostituisce.
import { recovery } from "../recoverysession";
import { SessionRecovery } from "./unversioned";

export const appRecovery = new SessionRecovery((text, opaque) => void recovery.captureText(text, opaque));
