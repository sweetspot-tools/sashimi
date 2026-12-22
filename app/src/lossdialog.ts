// La finestra che mostra che cosa si perde prima di una scrittura con perdite. La parte che decide è pura: le righe e il loro ordine.
import { choiceDialog, h } from "./dialogs";
import { Category, LossEntry, LossReport } from "./loss";
import { goTo } from "./state";

export type LossChoice = "cancel" | "accept" | "saveNative";
export interface LossRow { label: string; where: string; category: Category; goto: [track: number, bar: number]; count: number }

const SEVERITY: Category[] = ["lost", "invalidated", "omitted", "approximated", "reinterpreted", "preserved"];
const WORD: Record<Category, string> = { lost: "Perso", invalidated: "Non più valido", omitted: "Omesso", approximated: "Approssimato", reinterpreted: "Reinterpretato", preserved: "Conservato" };
const FEATURE: Record<string, string> = {
  string: "note su corde oltre il limite", track: "tracce oltre il limite", hopo: "legati (hammer-on e pull-off)", palmMute: "palm mute", letRing: "let ring",
  repeatStart: "inizio ritornello", repeatEnd: "fine ritornello", ending: "finali di ritornello", link: "sezioni collegate", apart: "tracce tenute a parte",
  frozen: "sezioni bloccate", tup: "gruppi irregolari", dyn: "dinamiche", text: "testi", chord: "accordi", tempo: "cambi di tempo", section: "nomi delle sezioni",
  harmonic: "armonici", bend: "bend", vibrato: "vibrato", slide: "slide",
};
export const featureLabel = (f: string) => FEATURE[f] ?? f;

/** Una riga per caratteristica, la più grave per prima; ogni riga porta al primo punto in cui compare. */
export function lossRows(r: LossReport): LossRow[] {
  const rows = [...r.byFeature()].map(([feature, list]: [string, LossEntry[]]) => {
    const first = list[0], count = list.reduce((n, e) => n + e.count, 0);
    const track = Math.max(0, first.track);
    const where = `batt. ${first.bar + 1}${first.track >= 0 ? `, traccia ${first.track + 1}` : ""}${count > 1 ? ` · ${count} occorrenze` : ""}`;
    return { label: featureLabel(feature), where, category: first.category, goto: [track, first.bar] as [number, number], count };
  });
  return rows.sort((a, b) => SEVERITY.indexOf(a.category) - SEVERITY.indexOf(b.category) || a.label.localeCompare(b.label));
}

/** Mostra le perdite e lascia scegliere: annullare, restare in questo formato, o salvare una copia nativa completa. */
export function reviewLoss(r: LossReport, texts: { title?: string; accept?: string; native?: string } = {}): Promise<LossChoice> {
  const rows = lossRows(r);
  const body = `<p>Questo formato non sa portare tutto. Il file nativo .score non perde nulla.</p><ul class="issues">${rows.map((x, i) =>
    `<li><button type="button" data-row="${i}" title="Vai al primo punto"><b>${WORD[x.category]}</b><span>${h(x.label)}</span><small>${h(x.where)}</small></button></li>`).join("")}</ul>`;
  return choiceDialog<LossChoice>(texts.title ?? "Che cosa si perde salvando", body, [["cancel", "Annulla"], ["saveNative", texts.native ?? "Salva con nome in formato nativo…"], ["accept", texts.accept ?? "Salva comunque", true]], "cancel", e => {
    const b = (e.target as Element).closest<HTMLElement>("[data-row]");
    if (b) goTo(...rows[+b.dataset.row!].goto);
  });
}
