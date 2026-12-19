import { type Command, commands, enabled, keyLabel, keyName, rebindKey, resetKeys, tip } from "./commands";
import { t } from "./i18n";
import type { ExportReport } from "./exportmidi";

export interface Field { id: string; label: string; value: string; type?: "text" | "number"; min?: number; max?: number; options?: [string, string][] }
const dlg = () => document.getElementById("dialog") as HTMLDialogElement;
/** La finestra condivisa, per chi la compone da sé. */
export const dialogHost = dlg;
export const h = (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const back = () => document.getElementById("score-scroll")!.focus({ preventScroll: true });

export function form(title: string, fields: Field[], done: (v: Record<string, string>) => void, ok = "Applica") {
  const d = dlg();
  d.className = "";
  d.innerHTML = `<form method="dialog"><h2>${h(title)}</h2>${fields.map(f => `<label>${h(f.label)}${f.options
    ? `<select name="${f.id}">${f.options.map(([v, l]) => `<option value="${h(v)}"${v === f.value ? " selected" : ""}>${h(l)}</option>`).join("")}</select>`
    : `<input name="${f.id}" type="${f.type ?? "text"}" value="${h(f.value)}"${f.min !== undefined ? ` min="${f.min}" max="${f.max}"` : ""}>`}</label>`).join("")}
    <div class="actions"><button type="button" data-cancel>Annulla</button><button type="submit" class="primary">${h(ok)}</button></div></form>`;
  const fm = d.querySelector("form")!;
  d.querySelector("[data-cancel]")!.addEventListener("click", () => d.close());
  fm.addEventListener("submit", e => {
    e.preventDefault();
    const v = Object.fromEntries(fields.map(f => [f.id, (fm.elements.namedItem(f.id) as HTMLInputElement).value]));
    d.close();
    done(v);
  });
  d.onclose = back;
  d.showModal();
  const first = fm.querySelector<HTMLInputElement>("input,select")!;
  first.focus();
  if (first instanceof HTMLInputElement) first.select();
}

function box(title: string, text: string, actions: string) {
  const d = dlg();
  d.className = "";
  d.innerHTML = `<h2>${h(title)}</h2><p>${h(text)}</p><div class="actions">${actions}</div>`;
  d.onclose = back;
  d.querySelectorAll("button").forEach(b => b.addEventListener("click", () => d.close()));
  if (!d.open) d.showModal();
  return d;
}
export const message = (title: string, text: string) => void box(title, text, `<button type="button" class="primary">Chiudi</button>`);
/** Una finestra con più scelte. Si chiude con una scelta o con Esc, che dà `fallback`. `onBody` riceve i clic nel corpo senza chiuderla. */
export function choiceDialog<T extends string>(title: string, body: string, actions: [T, string, boolean?][], fallback: T, onBody?: (e: Event) => void): Promise<T> {
  return new Promise(resolve => {
    const d = dlg();
    d.className = "";
    d.innerHTML = `<h2>${h(title)}</h2><div class="body">${body}</div><div class="actions">${actions.map(([v, label, primary]) => `<button type="button" data-v="${h(v)}"${primary ? ' class="primary"' : ""}>${h(label)}</button>`).join("")}</div>`;
    let value = fallback;
    d.querySelector(".body")!.addEventListener("click", e => onBody?.(e));
    d.querySelectorAll<HTMLButtonElement>(".actions button").forEach(b => b.addEventListener("click", () => { value = b.dataset.v as T; d.close(); }));
    d.onclose = () => { back(); resolve(value); };
    d.showModal();
  });
}
/** Le perdite sostanziali dell'esportazione, da confermare. Senza perdite sostanziali non si apre nulla e si prosegue. */
export async function confirmExport(report: ExportReport): Promise<boolean> {
  if (report.materialCount === 0) return true;
  const rows = report.items.map(i => `<li${i.material ? ' class="material"' : ""}>${h(i.text)}</li>`).join("");
  const go = await choiceDialog<"go" | "cancel">(t("export.confirm.title"), `<p>${h(t("export.confirm.lead"))}</p><ul>${rows}</ul>`, [["cancel", t("export.confirm.cancel")], ["go", t("export.confirm.go"), true]], "cancel");
  return go === "go";
}
export function confirmDialog(title: string, text: string, ok: string, yes: () => void) {
  box(title, text, `<button type="button">Annulla</button><button type="button" class="primary" data-yes>${h(ok)}</button>`).querySelector("[data-yes]")!.addEventListener("click", yes);
}

/** Chi sa disegnare l'icona di un comando la dà qui, così la ricerca la mostra accanto al nome. */
let searchIcon: (c: Command) => string = () => "";
export const setSearchIcon = (fn: (c: Command) => string) => { searchIcon = fn; };
export function openSearch() {
  const d = dlg();
  d.className = "search";
  d.innerHTML = `<input type="search" placeholder="${h(t("search.command"))}" aria-label="${h(t("search.command"))}"><ul></ul>`;
  const input = d.querySelector("input")!, ul = d.querySelector("ul")!;
  let sel = 0, hits = commands;
  const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const go = (i: number) => { const c = hits[i]; if (!c || !enabled(c)) return; d.close(); c.run!(); };
  const draw = () => {
    const q = norm(input.value).split(/\s+/);
    hits = commands.filter(c => q.every(w => norm(`${c.label} ${c.group} ${c.words ?? ""}`).includes(w))).slice(0, 60);
    sel = Math.max(0, Math.min(sel, hits.length - 1));
    ul.innerHTML = hits.map((c, i) => `<li data-i="${i}" class="${i === sel ? "sel" : ""}${enabled(c) ? "" : " off"}" title="${h(tip(c))}"><i class="ic" aria-hidden="true">${searchIcon(c)}</i><span><b>${h(c.label)}</b>${c.desc ? `<em>${h(c.desc)}</em>` : ""}</span><small>${h(c.group)}</small><kbd>${h(keyLabel(c.key))}</kbd></li>`).join("") || `<li class="off">Nessun comando trovato</li>`;
    ul.querySelector(".sel")?.scrollIntoView({ block: "nearest" });
  };
  input.oninput = () => { sel = 0; draw(); };
  input.onkeydown = e => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); sel += e.key === "ArrowDown" ? 1 : -1; draw(); }
    if (e.key === "Enter") { e.preventDefault(); go(sel); }
  };
  ul.onclick = e => { const li = (e.target as Element).closest<HTMLElement>("[data-i]"); if (li) go(+li.dataset.i!); };
  d.onclose = back;
  draw();
  d.showModal();
}

export function showShortcuts() {
  const d = dlg();
  d.className = "wide";
  const rows = [["Tasto 0–9", "Inserisci il tasto sulla corda attiva"], ["← →", "Movimento precedente / successivo"], ["↑ ↓", "Cambia corda"], ["Maiusc+← →", "Estendi la selezione"], ["+ / −", "Durata più breve / più lunga"], ["Canc", "Elimina la nota"], ["Tab", "Battuta successiva"]];
  let waiting = "", note = "";
  const draw = () => {
    const own = commands.filter(c => c.key || waiting === c.id).map(c => `<div><dt><button type="button" class="kbd${waiting === c.id ? " wait" : ""}" data-rebind="${c.id}" title="${h(t("keys.change"))}"><kbd>${h(waiting === c.id ? t("keys.press") : keyLabel(c.key))}</kbd></button></dt><dd>${h(c.label.replace("…", ""))}</dd></div>`);
    d.innerHTML = `<h2>Scorciatoie da tastiera</h2><p class="note" role="status">${h(note || t("keys.hint"))}</p><dl>${rows.map(([k, l]) => `<div><dt><kbd>${h(k)}</kbd></dt><dd>${h(l)}</dd></div>`).join("")}${own.join("")}</dl><div class="actions"><button type="button" data-keys-reset>${h(t("keys.reset"))}</button><button type="button" class="primary" data-close>Chiudi</button></div>`;
    d.querySelector<HTMLElement>(".kbd.wait")?.focus();
  };
  d.onclick = e => {
    const el = e.target as Element;
    if (el.closest("[data-close]")) return d.close();
    if (el.closest("[data-keys-reset]")) { resetKeys(); waiting = ""; note = t("keys.resetDone"); return draw(); }
    const b = el.closest<HTMLElement>("[data-rebind]");
    if (b) { waiting = b.dataset.rebind!; note = ""; draw(); }
  };
  d.onkeydown = e => {
    if (!waiting) return;
    if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    if (e.key === "Escape") { waiting = ""; return draw(); }
    const key = e.key === "Delete" || e.key === "Backspace" ? "" : keyName(e), res = rebindKey(waiting, key);
    if (res) {
      const other = commands.find(c => c.id === res.conflict);
      note = other ? t("keys.takenBy").replace("{name}", other.label.replace("…", "")) : t("keys.reserved").replace("{key}", keyLabel(res.conflict));
    } else { note = ""; waiting = ""; }
    draw();
  };
  draw();
  d.onclose = () => { d.onclick = null; d.onkeydown = null; back(); };
  d.showModal();
}
