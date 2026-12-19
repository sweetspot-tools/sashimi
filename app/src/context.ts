// Menu contestuali: comandi dell'app, azioni proprie e sottomenu.
import { byGroup, cmd, enabled, keyLabel } from "./commands";
import { h } from "./dialogs";

/** Id di un comando, "-" per un divisorio, un sottomenu, oppure un'azione. */
export type Item = string | { sub: string; items: Item[] } | { label: string; run: () => void; off?: boolean };

const ids = (g: string) => byGroup(g).map(c => c.id);
const barItems = (many: boolean): Item[] => ["insBar", "insBarAfter", "delBar", "-", "ts", "key", "tempo", "tempoRamp", "pickup", "marker", "-", "repStart", "repEnd", "ending", "double", "section", "-", many ? "loop" : "loopBar"];
export const MENU = {
  note: (many: boolean): Item[] => ["cut", "copy", "copyAll", "paste", "delNote", "-",
    { sub: "Durata", items: ids("Durata") }, { sub: "Nota", items: ids("Nota") }, { sub: "Tecniche", items: ids("Tecniche") }, { sub: "Dinamica", items: ids("Dinamica") }, "-",
    "chord", "text", "mkSection", "-", "insBeat", "delBeat", { sub: "Battuta", items: barItems(many) }],
  bar: (many: boolean): Item[] => ["cut", "copy", "copyAll", "paste", "-", "mkSection", ...barItems(many)],
  track: (): Item[] => ["trackSettings", "-", "muteTrack", "soloTrack", "showTrack", "-", "dupTrack", "trackUp", "trackDown", "-", "newTrack", "delTrack"],
  section: (): Item[] => ["selSection", "copy", "copyAll", "-", "loopSection", "-", "dupSection", "varSection", "detachSection", "arrange", "-", "renSection", "rmSection", "delSection"],
};

let close = () => {};
export const closeContext = () => close();

export function openContext(title: string, items: Item[], x: number, y: number) {
  close();
  const actions: (() => void)[] = [];
  const row = (o: { on?: boolean; off?: boolean; label: string; key?: string; tip?: string }, attrs: string, tail = "") =>
    `<button type="button" role="menuitem" ${attrs}${o.off ? " disabled" : ""} title="${h(o.tip ?? "")}"><i>${o.on ? "✓" : ""}</i><span>${h(o.label)}</span>${tail || `<kbd>${h(keyLabel(o.key))}</kbd>`}</button>`;
  const html = (list: Item[]): string => list.map(i => {
    if (i === "-") return "<hr>";
    if (typeof i === "string") { const c = cmd(i); return row({ on: c.on?.(), off: !enabled(c), label: c.label, key: c.key, tip: c.soon }, `data-run="${i}"`); }
    if ("sub" in i) return `<div class="subwrap">${row({ label: i.sub }, `data-sub aria-haspopup="true" aria-expanded="false"`, "<kbd>▸</kbd>")}<div class="menu sub" role="menu" hidden>${html(i.items)}</div></div>`;
    return row(i, `data-act="${actions.push(i.run) - 1}"`);
  }).join("");
  const el = document.createElement("div");
  el.className = "menu ctx"; el.setAttribute("role", "menu");
  el.innerHTML = `<header>${h(title)}</header>${html(items)}`;
  document.body.append(el);
  const fit = (m: HTMLElement, left: number, top: number, other = left) => {
    const r = m.getBoundingClientRect();
    m.style.left = `${Math.max(4, left + r.width > innerWidth - 4 ? other - r.width : left)}px`; m.style.top = `${Math.max(4, Math.min(top, innerHeight - r.height - 8))}px`;
  };
  fit(el, x, y);
  const openSub = (wrap: Element | null, focus = false) => {
    el.querySelectorAll<HTMLElement>(".subwrap").forEach(w => { const on = w === wrap; w.querySelector<HTMLElement>(".sub")!.hidden = !on; w.firstElementChild!.setAttribute("aria-expanded", String(on)); });
    if (!wrap) return;
    const m = wrap.querySelector<HTMLElement>(".sub")!, r = wrap.getBoundingClientRect();
    fit(m, r.right - 2, r.top - 6, r.left + 2);
    if (focus) m.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
  };
  const score = document.getElementById("score-scroll")!;
  const out = (e: Event) => { if (!el.contains(e.target as Node)) close(); };
  close = () => { el.remove(); removeEventListener("pointerdown", out, true); removeEventListener("wheel", out, true); removeEventListener("blur", close); close = () => {}; };
  addEventListener("pointerdown", out, true); addEventListener("wheel", out, true); addEventListener("blur", close);
  el.addEventListener("pointerover", e => { const b = (e.target as Element).closest<HTMLElement>("button"); if (b && !b.closest(".sub")) openSub(b.closest(".subwrap")); });
  el.addEventListener("click", e => {
    const b = (e.target as Element).closest<HTMLElement>("button");
    if (!b) return;
    if ("sub" in b.dataset) return openSub(b.parentElement, e.detail === 0);
    close();
    if (b.dataset.run) cmd(b.dataset.run).run!(); else actions[+b.dataset.act!]();
    if (!document.querySelector("dialog[open]")) score.focus({ preventScroll: true });
  });
  el.addEventListener("keydown", e => {
    e.stopPropagation();
    const now = document.activeElement as HTMLElement, sub = now.closest<HTMLElement>(".sub"), level = sub ?? el;
    const list = [...level.querySelectorAll<HTMLElement>("button:not(:disabled)")].filter(b => sub || !b.closest(".sub")), k = list.indexOf(now);
    if (e.key === "Escape") { close(); score.focus({ preventScroll: true }); }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") list[k < 0 ? 0 : (k + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus();
    if (e.key === "ArrowRight" && "sub" in now.dataset) openSub(now.parentElement, true);
    if (e.key === "ArrowLeft" && sub) { openSub(null); (sub.previousElementSibling as HTMLElement).focus(); }
    if (e.key !== "Enter" && e.key !== " ") e.preventDefault();
  });
  el.tabIndex = -1;
  el.focus({ preventScroll: true });
}
