import { cmd } from "./commands";
import { prefs, savePrefs } from "./state";
import { resetTools, toggleCustomize } from "./customize";
import { dialogHost, h } from "./dialogs";
import { LOCALE_CONFIG, getLocalePref, t, type LocalePref } from "./i18n";

const seg = (opts: [string, string][]) => `<div class="segmented" role="radiogroup">${opts.map(([id, label]) => `<button type="button" role="radio" data-run="${id}" aria-checked="${!!cmd(id).on?.()}">${h(label)}</button>`).join("")}</div>`;
const row = (label: string, hint: string, control: string) => `<div class="setting-row"><div class="setting-text"><strong>${h(label)}</strong>${hint ? `<small>${h(hint)}</small>` : ""}</div>${control}</div>`;

/** Tema, lingua, disposizione e scelta dei pulsanti delle barre: tutto in un posto. */
export function openSettings(setLang: (locale: LocalePref) => void) {
  const d = dialogHost();
  const draw = () => {
    d.className = "settings";
    d.innerHTML = `<h2>Impostazioni</h2>
      ${row("Tema", "", seg([["themeAuto", "Sistema"], ["themeLight", "Chiaro"], ["themeDark", "Scuro"]]))}
      ${row("Lingua", "", `<select data-lang aria-label="Lingua">${(["system", ...LOCALE_CONFIG.supported] as LocalePref[]).map(l => `<option value="${l}"${l === getLocalePref() ? " selected" : ""}>${h(l === "system" ? t("settings.languageSystem") : LOCALE_CONFIG.labels[l])}</option>`).join("")}</select>`)}
      ${row("Vista della partitura", "A tutto spazio oppure a pagine", seg([["layWide", "Estesa"], ["layPage", "Pagina"]]))}
      ${row("Pannello dei pulsanti", "Laterale oppure in alto", seg([["profSide", "Laterale"], ["profTop", "Orizzontale"]]))}
      ${row(t("settings.independent"), t("settings.independentHint"), `<input type="checkbox" data-do="independent" aria-label="${h(t("settings.independent"))}"${prefs.allowIndependent ? " checked" : ""}>`)}
      ${row("Pulsanti delle barre", "Mostra, nascondi e sposta i pulsanti direttamente sull'app", `<span class="pair"><button type="button" data-do="edit">Personalizza…</button><button type="button" data-do="reset">Ripristina</button></span>`)}
      ${row("Scorciatoie da tastiera", "Elenco dei tasti (F1)", `<button type="button" class="pair-btn" data-do="keys">Mostra…</button>`)}
      <div class="actions"><span class="grow"></span><button type="button" class="primary" data-do="ok">Chiudi</button></div>`;
  };
  draw();
  d.onclick = e => {
    const t = e.target as Element, run = t.closest<HTMLElement>("[data-run]"), act = t.closest<HTMLElement>("[data-do]")?.dataset.do;
    if (run) { cmd(run.dataset.run!).run!(); draw(); }
    if (act === "ok") d.close();
    if (act === "edit") { d.close(); toggleCustomize(); }
    if (act === "reset") { resetTools(); draw(); }
    if (act === "keys") { d.close(); cmd("shortcuts").run!(); }
  };
  d.onchange = e => {
    const c = e.target as HTMLInputElement;
    if (c.matches("[data-do=independent]")) { prefs.allowIndependent = c.checked; savePrefs(); return; }
    const s = e.target as HTMLSelectElement; if (s.matches("[data-lang]")) { setLang(s.value as LocalePref); draw(); d.querySelector<HTMLElement>("[data-lang]")?.focus(); }
  };
  d.onclose = () => { d.onclick = null; d.onchange = null; document.getElementById("score-scroll")!.focus({ preventScroll: true }); };
  if (!d.open) d.showModal();
}
