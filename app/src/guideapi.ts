// Ciò che i comandi del pannello guida possono fare senza toccare il disegno: cambiano le preferenze e chiedono un ridisegno.
// Il pannello (panel.ts) registra qui le poche azioni che hanno bisogno del disegno.
import { prefs, refresh, savePrefs } from "./state";
import type { GuideState } from "./harmony/geometry";

export const guideHooks = {
  /** Tace subito le voci dell'ascolto. */
  release: () => {},
  /** Porta il fuoco sulla maniglia che sposta o ridimensiona. */
  focus: (_what: "move" | "resize") => {},
  /** Passa alla proposta seguente o precedente: sposta solo il cursore. */
  step: (_d: 1 | -1) => {},
  /** Analizza tutta la composizione, a pezzi e interrompibile. */
  whole: () => {},
};

/** Cambia una parte dello stato del pannello, lo salva fra le preferenze personali e ridisegna. Non tocca il brano. */
export function setGuide(patch: Partial<GuideState>): void {
  prefs.guide = { ...prefs.guide, ...patch };
  savePrefs();
  refresh(true);
}
