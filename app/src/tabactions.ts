// Le azioni della barra delle schede come le vede l'utente: cambiare scheda, chiuderla (con conferma se ci sono modifiche), passare alla successiva.
// Ridisegnare e rimettere lo scorrimento spetta a chi monta la finestra (`onSwapped`): qui non c'è nulla di grafico.
import { hasConsolidation, settleClose } from "./closecheck";
import { confirmDialog } from "./dialogs";
import { closeDoc, moveDoc, switchTo, tabs } from "./docs";
import { t } from "./i18n";
import { closeTab } from "./sessions";
import * as S from "./state";
import { st } from "./state";

let swapped: () => void = () => S.refresh(true);
/** Chi monta la finestra dice che cosa fare dopo ogni cambio di documento: ridisegnare e rimettere il punto di scorrimento. */
export const onSwapped = (f: () => void): void => { swapped = f; };

/** Ridisegna come dopo un cambio di scheda: serve a chi ha messo davanti un altro documento da sé. */
export const afterSwap = (): void => swapped();

const refused = () => { st.hint = t("doctab.busy"); S.refresh(); };

export function activateTab(id: string): void {
  if (id === tabs().active) return;
  if (switchTo(id)) swapped(); else refused();
}

/** Chiude la scheda. Con modifiche non salvate chiede prima, e il documento resta com'è finché non si conferma. */
export function requestClose(id: string): void {
  const tab = tabs().tabs.find(x => x.id === id);
  if (!tab) return;
  const run = () => { if (closeDoc(id)) swapped(); else refused(); };
  const unsaved = () => {
    if (!closeTab(tabs(), id, false).needsSave) return run();
    confirmDialog("Modifiche non salvate", `Chiudendo «${tab.title || t("doctab.untitled")}» perderai le modifiche non salvate. Per tenerle, annulla, apri la scheda e salvala.`, "Chiudi lo stesso", run);
  };
  // una sessione su un formato esterno controlla prima che il file tenga tutto ciò che il documento dice
  if (!hasConsolidation(id)) return unsaved();
  void settleClose("closeTab", id).then(r => { if (r === "close") unsaved(); else if (r !== "stay") run(); });
}

/** La scheda dopo (o prima, con -1), tornando all'inizio in fondo. */
export function stepTab(delta: number): void {
  const { tabs: list, active } = tabs(), i = list.findIndex(x => x.id === active);
  const next = list[(i + delta + list.length) % list.length];
  if (next) activateTab(next.id);
}

export function moveTabTo(id: string, to: number): void {
  moveDoc(id, to);
  S.refresh();
}
