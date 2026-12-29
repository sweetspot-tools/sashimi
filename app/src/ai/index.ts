// L'unico punto da cui l'assistente entra nel programma. Senza questa registrazione non esiste nessun comando che inizia per "ai",
// e nulla qui parte da solo: ogni richiesta nasce da un comando scelto dall'utente.
import type { Command } from "../commands";
import { configured } from "./config";

const NO_CONNECTION = "Aggiungi una connessione in Impostazioni assistente";
const GROUP = "Assistente";

export function registerAssistant(commands: Command[]): void {
  const off = () => !configured();
  const base: Pick<Command, "group" | "off"> = { group: GROUP, off };
  const open = (opts?: { mode?: "wholeSong" }) => () => void import("./assistant").then(m => m.openAssistant(opts));
  commands.push(
    { ...base, id: "ai", label: "Assistente…", key: "Ctrl+Shift+i", run: open(), words: "ia intelligenza artificiale arrangia correggi completa proposta modello", desc: "Chiede una proposta a un modello: la si ascolta e si applica solo se la si approva", get soon() { return off() ? NO_CONNECTION : undefined; } },
    { ...base, id: "aiWholeSong", label: "Revisione dell'intero brano…", run: open({ mode: "wholeSong" }), words: "ia assistente struttura sezioni ordine intero brano", desc: "Chiede un parere sulla struttura del brano, con le modifiche mostrate prima", get soon() { return off() ? NO_CONNECTION : undefined; } },
    { group: GROUP, id: "aiSettings", label: "Impostazioni assistente…", run: () => void import("./settings-ui").then(m => m.openAssistSettings()), words: "ia assistente connessione chiave modello preset", desc: "Connessioni, chiavi nell'archivio sicuro del sistema e preset personali" },
  );
}
