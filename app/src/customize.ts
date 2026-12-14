// Personalizzazione degli strumenti: preferiti, pulsanti nascosti, ordine e gruppi chiusi.
import * as S from "./state";
import { prefs } from "./state";
import { byGroup, cmd, commands, tip } from "./commands";
import { h } from "./dialogs";

export const GROUPS = ["Durata", "Voce", "Nota", "Tecniche", "Dinamica", "Battuta", "Testo"];
const known = (id: string) => commands.some(c => c.id === id);
export const groupOrder = () => [...prefs.groupOrder.filter(g => GROUPS.includes(g)), ...GROUPS.filter(g => !prefs.groupOrder.includes(g))];
export const pinned = () => prefs.pinned.filter(known);

export function paletteHtml(btns: (...ids: string[]) => string) {
  const sec = (name: string, ids: string[]) => {
    const shut = prefs.closed.includes(name);
    return `<section class="grp${shut ? " shut" : ""}" data-group="${name}"><h3><button type="button" data-fold="${name}" aria-expanded="${!shut}">${name}</button></h3><div>${btns(...ids)}</div></section>`;
  };
  const fav = pinned();
  return (fav.length ? sec("Preferiti", fav) : "") + groupOrder().map(g => {
    const ids = byGroup(g).map(c => c.id).filter(id => !prefs.hidden.includes(id));
    return ids.length ? sec(g, ids) : "";
  }).join("") + `<button type="button" class="custom" data-cmd="customize" title="Personalizza strumenti">Personalizza…</button>`;
}

const save = () => { S.savePrefs(); S.refresh(); };
const toggle = (list: "pinned" | "hidden" | "closed", id: string) => { prefs[list] = prefs[list].includes(id) ? prefs[list].filter(x => x !== id) : [...prefs[list], id]; };
const move = <T,>(a: T[], i: number, d: number) => { const b = [...a]; if (i < 0 || !(i + d in b)) return b; [b[i], b[i + d]] = [b[i + d], b[i]]; return b; };
export const fold = (g: string) => { toggle("closed", g); save(); };

/** Menu del tasto destro su uno strumento. */
export function toolMenu(id: string, x: number, y: number) {
  document.querySelector(".menu")?.remove();
  const el = document.createElement("div"), pin = prefs.pinned.includes(id), hid = prefs.hidden.includes(id), i = pinned().indexOf(id);
  el.className = "menu ctx"; el.setAttribute("role", "menu");
  const it = (a: string, l: string, off = false) => `<button type="button" role="menuitem" data-act="${a}"${off ? " disabled" : ""}><i></i><span>${l}</span></button>`;
  el.innerHTML = `<header>${h(cmd(id).label.replace("…", ""))}</header>${it("pin", pin ? "Togli dai preferiti" : "Fissa tra i preferiti")}${pin ? it("left", "Sposta prima", i < 1) + it("right", "Sposta dopo", i === pinned().length - 1) : ""}${it("hide", hid ? "Mostra nel suo gruppo" : "Nascondi dal suo gruppo")}<hr>${it("all", "Personalizza strumenti…")}`;
  document.body.append(el);
  el.style.left = `${Math.min(x, innerWidth - el.offsetWidth - 8)}px`; el.style.top = `${Math.min(y, innerHeight - el.offsetHeight - 8)}px`;
  el.querySelector<HTMLElement>("button")!.focus();
  const close = () => { el.remove(); removeEventListener("pointerdown", out, true); };
  const out = (e: Event) => { if (!el.contains(e.target as Node)) close(); };
  addEventListener("pointerdown", out, true);
  el.onkeydown = e => {
    const items = [...el.querySelectorAll<HTMLElement>("button:not(:disabled)")], k = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") close();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") items[(k + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
    if (e.key !== "Enter" && e.key !== " ") e.preventDefault();
    e.stopPropagation();
  };
  el.onclick = e => {
    const a = (e.target as Element).closest<HTMLElement>("[data-act]")?.dataset.act;
    if (!a) return;
    close();
    if (a === "pin") toggle("pinned", id);
    if (a === "hide") toggle("hidden", id);
    if (a === "left" || a === "right") prefs.pinned = move(pinned(), i, a === "left" ? -1 : 1);
    save();
    if (a === "all") openCustomize(); else document.getElementById("score-scroll")!.focus({ preventScroll: true });
  };
}

let iconOf: (id: string) => string = () => "";
export const setIcons = (f: typeof iconOf) => (iconOf = f);

export function openCustomize() {
  const d = document.getElementById("dialog") as HTMLDialogElement;
  d.className = "wide customize";
  const draw = () => {
    const top = d.querySelector(".clist")?.scrollTop ?? 0, fav = pinned();
    const row = (id: string, extra = "") => { const c = cmd(id), p = prefs.pinned.includes(id), v = !prefs.hidden.includes(id); return `<li title="${h(tip(c))}"><span class="ic">${iconOf(id)}</span><span class="nm">${h(c.label.replace("…", ""))}</span>${extra || `<button type="button" data-hide="${id}" aria-pressed="${v}">${v ? "Visibile" : "Nascosto"}</button>`}<button type="button" data-pin="${id}" aria-pressed="${p}" aria-label="${p ? "Togli dai preferiti" : "Fissa tra i preferiti"}" title="${p ? "Togli dai preferiti" : "Fissa tra i preferiti"}">${p ? "★" : "☆"}</button></li>`; };
    const arrows = (k: string, i: number, n: number) => `<button type="button" data-${k}="${i}" data-d="-1" aria-label="Sposta su"${i ? "" : " disabled"}>↑</button><button type="button" data-${k}="${i}" data-d="1" aria-label="Sposta giù"${i < n - 1 ? "" : " disabled"}>↓</button>`;
    d.innerHTML = `<h2>Personalizza strumenti</h2><div class="clist"><h3>Preferiti</h3>${fav.length ? `<ul>${fav.map((id, i) => row(id, arrows("fav", i, fav.length))).join("")}</ul>` : "<p>Nessun preferito. Usa ☆ per fissare qui gli strumenti che usi di più.</p>"}${groupOrder().map((g, i, a) => `<div class="gh"><h3>${g}</h3>${arrows("grp", i, a.length)}</div><ul>${byGroup(g).map(c => row(c.id)).join("")}</ul>`).join("")}</div><div class="actions"><button type="button" data-reset>Ripristina predefiniti</button><span class="grow"></span><button type="button" class="primary" data-ok>Fatto</button></div>`;
    d.querySelector(".clist")!.scrollTop = top;
  };
  d.onclick = e => {
    const b = (e.target as Element).closest<HTMLElement>("button");
    if (!b) return;
    const s = b.dataset;
    if ("ok" in s) return d.close();
    if ("reset" in s) Object.assign(prefs, { pinned: [], hidden: [], closed: [], groupOrder: [] });
    if (s.hide) toggle("hidden", s.hide);
    if (s.pin) toggle("pinned", s.pin);
    if (s.fav) prefs.pinned = move(pinned(), +s.fav, +s.d!);
    if (s.grp) prefs.groupOrder = move(groupOrder(), +s.grp, +s.d!);
    save(); draw();
  };
  d.onclose = () => { d.onclick = null; document.getElementById("score-scroll")!.focus({ preventScroll: true }); };
  draw();
  d.showModal();
}
