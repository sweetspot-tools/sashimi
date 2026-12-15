import { commands, enabled, keyLabel, tip } from "./commands";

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
export function confirmDialog(title: string, text: string, ok: string, yes: () => void) {
  box(title, text, `<button type="button">Annulla</button><button type="button" class="primary" data-yes>${h(ok)}</button>`).querySelector("[data-yes]")!.addEventListener("click", yes);
}

export function openSearch() {
  const d = dlg();
  d.className = "search";
  d.innerHTML = `<input type="search" placeholder="Cerca un comando" aria-label="Cerca un comando"><ul></ul>`;
  const input = d.querySelector("input")!, ul = d.querySelector("ul")!;
  let sel = 0, hits = commands;
  const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const go = (i: number) => { const c = hits[i]; if (!c || !enabled(c)) return; d.close(); c.run!(); };
  const draw = () => {
    const q = norm(input.value).split(/\s+/);
    hits = commands.filter(c => q.every(w => norm(`${c.label} ${c.group} ${c.words ?? ""}`).includes(w))).slice(0, 60);
    sel = Math.max(0, Math.min(sel, hits.length - 1));
    ul.innerHTML = hits.map((c, i) => `<li data-i="${i}" class="${i === sel ? "sel" : ""}${enabled(c) ? "" : " off"}" title="${h(tip(c))}"><span>${h(c.label)}</span><small>${h(c.group)}</small><kbd>${h(keyLabel(c.key))}</kbd></li>`).join("") || `<li class="off">Nessun comando trovato</li>`;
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
  d.innerHTML = `<h2>Scorciatoie da tastiera</h2><dl>${rows.concat(commands.filter(c => c.key).map(c => [keyLabel(c.key), c.label.replace("…", "")])).map(([k, l]) => `<div><dt><kbd>${h(k)}</kbd></dt><dd>${h(l)}</dd></div>`).join("")}</dl><div class="actions"><button type="button" class="primary">Chiudi</button></div>`;
  d.querySelector("button")!.onclick = () => d.close();
  d.onclose = back;
  d.showModal();
}
