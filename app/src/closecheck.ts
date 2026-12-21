// La verifica finale di una sessione su un formato esterno: gira solo quando la scheda o l'applicazione si chiude, mai aprendo un altro
// documento, cambiando scheda, salvando, confrontando o navigando. Se il brano di Sashimi dice più di quanto il file esterno ha tenuto,
// offre di consolidarlo in un file nativo, di tornare a lavorarci, o di chiudere scartando espressamente quella differenza.
import { choiceDialog, h } from "./dialogs";
import type { LossReport } from "./loss";
import { lossRows } from "./lossdialog";
import { compareSongs } from "./lossdiff";
import type { DirectSession } from "./save";
import type { Song } from "./model";

export type CloseEvent = "closeTab" | "closeApp" | "openOther" | "switchTab" | "save" | "compare" | "navigate";
export type CloseOptions = ["saveAsScore", "return", "discard"];
export type CloseOffer = { kind: "close" } | { kind: "offer"; report: LossReport; options: CloseOptions };
export type Consolidation = CloseOptions[number];

const OPTIONS: CloseOptions = ["saveAsScore", "return", "discard"];

/**
 * Che cosa fare davanti a questo evento. Solo la chiusura confronta il brano con il file riletto dall'ultima scrittura verificata; il rapporto
 * comprende anche le differenze già accettate al primo salvataggio. Senza una scrittura verificata non c'è un file di cui consolidare qualcosa.
 */
export function closeCheck(ev: CloseEvent, s: DirectSession | null, current: Song, compare: typeof compareSongs = compareSongs): CloseOffer {
  if (ev !== "closeTab" && ev !== "closeApp") return { kind: "close" };
  if (!s || !s.target || !s.verified) return { kind: "close" };
  const report = compare(current, s.verified);
  return report.material ? { kind: "offer", report, options: [...OPTIONS] as CloseOptions } : { kind: "close" };
}

const WORD = { saveAsScore: "Salva con nome in formato nativo…", return: "Torna al documento", discard: "Chiudi e scarta la differenza" } as const;

/** La finestra di consolidamento. Il tasto predefinito salva il lavoro; scartare è l'ultima voce e non è mai quella scelta da Esc. */
export function askConsolidation(report: LossReport): Promise<Consolidation> {
  const rows = lossRows(report);
  const body = `<p>Il file esterno non contiene tutto ciò che c'è in questo documento. Chiudendo, la differenza si perde.</p><ul class="issues">${rows.map(x =>
    `<li><span><b>${h(x.label)}</b> <small>${h(x.where)}</small></span></li>`).join("")}</ul>`;
  return choiceDialog<Consolidation>("Prima di chiudere", body, OPTIONS.map((o, i): [Consolidation, string, boolean?] => [o, WORD[o], i === 0]), "return");
}

/** Chi sa dove sta la sessione di una scheda e come salvarla in formato nativo. Lo fornisce il salvataggio, quando una sessione esiste. */
export interface ConsolidationHost {
  find(id: string): { session: DirectSession; song: Song } | null;
  saveAsScore(id: string): Promise<boolean>;
}
let host: ConsolidationHost | null = null;
export const setConsolidationHost = (h: ConsolidationHost | null): void => { host = h; };
/** La scheda ha una sessione esterna da controllare alla chiusura. */
export const hasConsolidation = (id: string): boolean => !!host?.find(id);

/**
 * Come va a finire il controllo di chiusura: `close` se non c'era nulla da consolidare, `consolidated` se la scheda è stata salvata in formato nativo,
 * `discarded` se l'utente ha scelto di chiudere perdendo la differenza, `stay` se resta aperta. Dopo le prime tre non serve un'altra conferma.
 */
export type Settled = "close" | "consolidated" | "discarded" | "stay";
export async function settleClose(ev: "closeTab" | "closeApp", id: string, ask: (r: LossReport) => Promise<Consolidation> = askConsolidation): Promise<Settled> {
  const found = host?.find(id);
  if (!found) return "close";
  const offer = closeCheck(ev, found.session, found.song);
  if (offer.kind === "close") return "close";
  const choice = await ask(offer.report);
  if (choice === "discard") return "discarded";
  if (choice === "saveAsScore") return (await host!.saveAsScore(id)) ? "consolidated" : "stay";
  return "stay";
}
