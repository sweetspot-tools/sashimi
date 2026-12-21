// Come si presentano le incompatibilità di un file importato: per effetto sulla musica, mai per colore. I filtri sono solo di vista:
// non tolgono nulla dall'elenco, non si ricordano e non esiste un modo di far tacere un avviso.
import type { Issue } from "./state";

/** `musical`: cambia ciò che si suona o si legge. `nonMusical`: impaginazione, audio esterno. `silent`: noto e senza effetto. */
export type Impact = "musical" | "nonMusical" | "silent";
export const IMPACTS: readonly Impact[] = ["musical", "nonMusical", "silent"];

const LABEL: Record<Impact, string> = { musical: "Incide sulla musica", nonMusical: "Non musicale", silent: "Senza effetto" };
export const impactLabel = (i: Impact): string => LABEL[i];

/** Argomenti che non toccano né suono né notazione. L'adattatore non li etichetta: si riconoscono dal testo. */
const NON_MUSICAL = /layout|impaginaz|pagina|audio esterno|external audio|mixer|stampa/i;

export function classify(i: Issue): Impact {
  // un avviso senza certezza (file letto da un adattatore più vecchio) conta come non sicuro
  const c = i.certainty;
  // una parte rovinata non si declassa mai: è musica che manca
  if (c === "damaged") return "musical";
  if (c === "exact" || c === "interpreted") return "silent";
  return NON_MUSICAL.test(i.what) ? "nonMusical" : "musical";
}

/** I gruppi in ordine fisso, quelli vuoti omessi. Un filtro restringe la vista, non l'elenco. */
export function groupIssues(issues: Issue[], filter: { impacts?: Impact[] }): { impact: Impact; items: Issue[] }[] {
  return IMPACTS.filter(m => !filter.impacts || filter.impacts.includes(m))
    .map(impact => ({ impact, items: issues.filter(i => classify(i) === impact) }))
    .filter(g => g.items.length > 0);
}

/** Dove la partitura porta un segno: solo le battute con elementi che incidono sulla musica. Chiave `"traccia:battuta"`, valore quanti avvisi. */
export function indicatorBars(issues: Issue[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const i of issues) {
    if (classify(i) !== "musical") continue;
    for (const key of new Set(i.at.map(([t, b]) => `${t}:${b}`))) out.set(key, (out.get(key) ?? 0) + 1);
  }
  return out;
}

/** Il numero sulla scheda del documento: resta finché ci sono elementi che incidono sulla musica, danneggiati compresi. */
export const badgeCount = (issues: Issue[]): number => issues.filter(i => classify(i) === "musical").length;
