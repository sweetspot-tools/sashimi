// La scheda Traccia della barra laterale (Spec 006): strumento, accordatura, capotasto, suono e come si vede la traccia.
// Le impostazioni che cambiano le note (strumento, corde, accordatura) restano nella finestra delle impostazioni della traccia.
import { t } from "./i18n";
import { type Show, type Track, fretted, pitchName } from "./model";
import { instrumentOf } from "./track";

const esc = (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const tone = (m: number) => `${pitchName(m)}${Math.floor(m / 12) - 1}`;
const SHOW_COMMANDS: [Show, string][] = [["both", "showBoth"], ["staff", "showStaff"], ["tab", "showTab"]];
/** `labels` dà il nome dei tre modi di mostrare una traccia, nella lingua di chi legge. */
export function trackPaneHtml(tr: Track | undefined, shown: Show, supports: Show[], labels: Record<Show, string>): string {
  if (!tr) return `<div class="pane"><p>${esc(t("track.none"))}</p></div>`;
  const rows: [string, string][] = [[t("track.instrument"), instrumentOf(tr).label]];
  if (fretted(tr)) {
    rows.push([t("track.strings"), String(tr.strings.length)], [t("track.tuning"), tr.strings.map(tone).join(" ")], [t("track.capo"), tr.capo ? String(tr.capo) : t("track.capoNone")]);
  }
  rows.push([t("track.sound"), t(`sound.${tr.kind}`)]);
  const seg = SHOW_COMMANDS.map(([v, id]) => `<button type="button" data-cmd="${id}" aria-pressed="${v === shown}"${supports.includes(v) ? "" : " disabled"}>${esc(labels[v])}</button>`).join("");
  return `<div class="pane"><section class="card"><h3>${esc(tr.name)}</h3><div class="kv">${rows.map(([k, v]) => `<span>${esc(k)}</span><b>${esc(v)}</b>`).join("")}</div>
    <button type="button" class="wbtn" data-cmd="trackSettings">${esc(t("track.settings"))}</button></section>
    <section class="card"><h3>${esc(t("track.display"))}</h3><div class="seg wide">${seg}</div><p class="note">${esc(t("track.displayNote"))}</p></section></div>`;
}
