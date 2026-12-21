// L'elenco degli avvisi di un file importato, raggruppato per effetto sulla musica. Il filtro è solo di vista:
// vive in memoria finché l'app è aperta, non si salva e non toglie nulla dal conteggio.
import { IMPACTS, Impact, badgeCount, groupIssues, impactLabel } from "./compat";
import { h } from "./dialogs";
import type { Issue } from "./state";

let shownImpacts: Impact[] = [...IMPACTS];
export const shownNow = (): readonly Impact[] => shownImpacts;
export function toggleImpact(i: Impact): void {
  shownImpacts = shownImpacts.includes(i) ? shownImpacts.filter(x => x !== i) : IMPACTS.filter(x => x === i || shownImpacts.includes(x));
}
export function resetImpacts(): void { shownImpacts = [...IMPACTS]; }

const kind = (x: Issue) => (x.level === "missing" ? "Non mostrato" : "Semplificato");

/** Gli avvisi come elenco navigabile: ogni voce porta il suo gruppo nel nome accessibile, ogni filtro dice se è attivo. */
export function issuesHtml(issues: Issue[]): string {
  if (!issues.length) return "<p>Tutto il contenuto riconosciuto è stato importato.</p>";
  const groups = groupIssues(issues, { impacts: [...shownImpacts] });
  const filters = IMPACTS.map(i => `<button type="button" data-impact="${i}" aria-pressed="${shownImpacts.includes(i)}">${h(impactLabel(i))}</button>`).join("");
  const shown = groups.reduce((n, g) => n + g.items.length, 0);
  const list = groups.map(g => `<h4>${h(impactLabel(g.impact))}</h4><ul class="issues">${g.items.map(x => {
    const n = issues.indexOf(x);
    return `<li><button type="button" data-issue="${n}" aria-label="${h(`${impactLabel(g.impact)}: ${x.what}, ${x.count}`)}" title="Vai alla prossima occorrenza"><b>${kind(x)}</b><span>${h(x.what)}</span><small>${x.count}</small></button></li>`;
  }).join("")}</ul>`).join("");
  return `<p>Il file originale non viene modificato. Questi elementi non sono riprodotti fedelmente:</p>`
    + `<div class="issuefilters" role="group" aria-label="Mostra per effetto">${filters}</div>`
    + `<p class="issuecount" role="status">Mostrati ${shown} di ${issues.length}</p>${list}`;
}

/** Il numero sulla scheda del documento, o niente se nulla incide sulla musica. */
export function badgeHtml(issues: Issue[]): string {
  const n = badgeCount(issues);
  return n ? `<button type="button" data-tab="review" title="Alcuni elementi del file non sono riprodotti fedelmente">${n} avvisi</button>` : "";
}
