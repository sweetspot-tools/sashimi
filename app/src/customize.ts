// Barre degli strumenti componibili: in modifica si trascinano barre e pulsanti e si nasconde ciò che non serve.
import * as S from "./state";
import { prefs } from "./state";
import { byGroup, cmd, commands } from "./commands";
import { h } from "./dialogs";

const FAV = "Preferiti";
export const GROUPS = [FAV, "Durata", "Voce", "Nota", "Tecniche", "Dinamica", "Battuta", "Testo"];
const known = (id: string) => commands.some(c => c.id === id);
export const pinned = () => prefs.pinned.filter(known);

/** Righe di barre: quelle scelte dall'utente, più le barre che ancora non vi compaiono. Nel pannello laterale conta solo l'ordine. */
function rows(): string[][] {
  const out = prefs.rows.map(r => r.filter(g => GROUPS.includes(g))).filter(r => r.length), has = new Set(out.flat());
  const rest = GROUPS.filter(g => !has.has(g));
  if (!out.length) return [rest];
  if (rest[0] === FAV) { rest.shift(); out[0].unshift(FAV); }
  out[out.length - 1].push(...rest);
  return out;
}
/** Pulsanti di una barra, nell'ordine scelto: quelli mai spostati restano nella barra di origine. */
function toolsOf(group: string): string[] {
  if (group === FAV) return pinned();
  const moved = new Set(Object.values(prefs.tools).flat()), mine = (prefs.tools[group] ?? []).filter(known);
  return [...mine, ...byGroup(group).map(c => c.id).filter(id => !moved.has(id))];
}

let editing = false;
export const customizing = () => editing;
export function toggleCustomize() {
  editing = !editing;
  if (editing && prefs.profile === "sidebar") { prefs.sidebarOpen = true; prefs.tab = "notation"; }
  save();
}
export function resetTools() { Object.assign(prefs, { pinned: [], hidden: [], closed: [], rows: [], tools: {} }); save(); }

export function paletteHtml(btns: (...ids: string[]) => string) {
  const tool = (g: string, id: string) => { const off = g !== FAV && prefs.hidden.includes(id); return `<span class="tool${off ? " off" : ""}" data-tool="${id}" title="${h(cmd(id).label.replace("…", ""))}. Trascina per spostare, clic per ${g === FAV ? "togliere" : off ? "mostrare" : "nascondere"}">${iconOf(id)}</span>`; };
  const bar = (g: string) => {
    const ids = toolsOf(g).filter(id => editing || g === FAV || !prefs.hidden.includes(id));
    if (editing) return `<section class="grp" data-group="${g}"><h3 data-grip title="Trascina per spostare la barra">${g}</h3><div>${ids.map(id => tool(g, id)).join("") || `<em>Trascina qui</em>`}</div></section>`;
    const shut = prefs.closed.includes(g);
    return ids.length ? `<section class="grp${shut ? " shut" : ""}" data-group="${g}"><h3><button type="button" data-fold="${g}" aria-expanded="${!shut}">${g}</button></h3><div>${btns(...ids)}</div></section>` : "";
  };
  return rows().map(r => r.map(bar).join("")).filter(Boolean).map(r => `<div class="row">${r}</div>`).join("");
}

const save = () => { S.savePrefs(); S.refresh(); };
const toggle = (list: "pinned" | "hidden" | "closed", id: string) => { prefs[list] = prefs[list].includes(id) ? prefs[list].filter(x => x !== id) : [...prefs[list], id]; };
const move = <T,>(a: T[], i: number, d: number) => { const b = [...a]; if (i < 0 || !(i + d in b)) return b; [b[i], b[i + d]] = [b[i + d], b[i]]; return b; };
export const fold = (g: string) => { toggle("closed", g); save(); };

/** Porta una barra accanto a un'altra, oppure su una riga nuova prima della riga `row`. */
function moveBar(g: string, to: { by: string; after: boolean } | { row: number }) {
  const all = rows();
  if ("row" in to) all.splice(to.row, 0, ["+"]);
  const out = all.map(r => r.filter(x => x !== g));
  if ("row" in to) out[to.row] = [g];
  else { const r = out.find(r => r.includes(to.by)); r?.splice(r.indexOf(to.by) + (to.after ? 1 : 0), 0, g); }
  prefs.rows = out.filter(r => r.length);
}
/** Porta un pulsante in una barra, prima di `before` o in fondo. Nei preferiti ne va una copia. */
function moveTool(id: string, from: string, to: string, before: string | null) {
  const put = (list: string[]) => { const a = list.filter(x => x !== id), i = before ? a.indexOf(before) : -1; a.splice(i < 0 ? a.length : i, 0, id); return a; };
  if (to === FAV) { prefs.pinned = put(pinned()); return; }
  if (from === FAV) { prefs.pinned = pinned().filter(x => x !== id); return; }
  const next = put(toolsOf(to)), tools: typeof prefs.tools = {};
  for (const g of GROUPS) if (g !== FAV && (prefs.tools[g] || g === to)) tools[g] = g === to ? next : prefs.tools[g].filter(x => x !== id);
  prefs.tools = tools;
}

/** Trascinamento in modifica: un'ombra segue il puntatore e una linea mostra dove si finisce. */
export function initCustomize(roots: HTMLElement[]) {
  for (const root of roots) root.addEventListener("pointerdown", e => {
    const t = e.target as Element, tool = t.closest<HTMLElement>("[data-tool]"), bar = t.closest<HTMLElement>("[data-group]");
    if (!editing || e.button || !bar || !(tool || t.closest("[data-grip]"))) return;
    e.preventDefault();
    const from = bar.dataset.group!, id = tool?.dataset.tool, x0 = e.clientX, y0 = e.clientY, box = (tool ?? bar).getBoundingClientRect();
    const flat = root.id === "palette-top", scroll = root.querySelector<HTMLElement>(".body");
    let ghost: HTMLElement | null = null, drop: (() => void) | null = null;
    const line = document.createElement("i"); line.className = "dropline";
    const mark = (x: number, y: number, w: number, hh: number) => { line.hidden = false; Object.assign(line.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${hh}px` }); };
    const near = (els: HTMLElement[], x: number, y: number) => els.map(el => { const r = el.getBoundingClientRect(); return { el, r, d: Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom) * 3) }; }).sort((a, b) => a.d - b.d)[0];
    const aim = (x: number, y: number) => {
      drop = null; line.hidden = true;
      const R = root.getBoundingClientRect();
      if (x < R.left - 40 || x > R.right + 40 || y < R.top - 30 || y > R.bottom + 40) return;
      const bars = [...root.querySelectorAll<HTMLElement>("[data-group]")];
      if (id) {
        const g = near(bars, x, y), to = g.el.dataset.group!, n = near([...g.el.querySelectorAll<HTMLElement>("[data-tool]")].filter(b => b.dataset.tool !== id || to !== from), x, y);
        if (!n) { mark(g.r.left, g.r.bottom - 2, g.r.width, 2); drop = () => moveTool(id, from, to, null); return; }
        const after = x > n.r.left + n.r.width / 2, nx = after ? n.el.nextElementSibling as HTMLElement | null : n.el, skip = nx?.dataset.tool === id && to === from ? nx.nextElementSibling as HTMLElement | null : nx;
        mark((after ? n.r.right : n.r.left) - 1, n.r.top, 2, n.r.height);
        drop = () => moveTool(id, from, to, skip?.dataset.tool ?? null);
        return;
      }
      const lines = [...root.querySelectorAll<HTMLElement>(".row")].map(r => r.getBoundingClientRect());
      if (flat) {
        // vicino al bordo di una riga: riga nuova
        for (let i = 0; i <= lines.length; i++) {
          const edge = i < lines.length ? lines[i].top : lines[i - 1].bottom;
          if (Math.abs(y - edge) < 6 || (i === lines.length && y > edge)) { mark(R.left + 8, edge - 1, R.width - 16, 2); drop = () => moveBar(from, { row: i }); return; }
        }
      }
      const g = near(bars, x, y), by = g.el.dataset.group!, after = flat ? x > g.r.left + g.r.width / 2 : y > g.r.top + g.r.height / 2;
      if (by === from) return;
      if (flat) mark((after ? g.r.right : g.r.left) - 1, g.r.top, 2, g.r.height); else mark(g.r.left, (after ? g.r.bottom : g.r.top) - 1, g.r.width, 2);
      drop = () => moveBar(from, { by, after });
    };
    const mv = (ev: PointerEvent) => {
      if (!ghost) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
        ghost = (tool ?? bar).cloneNode(true) as HTMLElement;
        ghost.classList.add("ghost"); ghost.style.width = `${Math.ceil(box.width) + (tool ? 0 : 4)}px`;
        document.body.append(ghost, line);
        (tool ?? bar).classList.add("lifted");
      }
      ghost.style.transform = `translate(${box.left + ev.clientX - x0}px,${box.top + ev.clientY - y0}px)`;
      if (scroll) { const r = scroll.getBoundingClientRect(); if (ev.clientY > r.bottom - 24) scroll.scrollTop += 12; else if (ev.clientY < r.top + 24) scroll.scrollTop -= 12; }
      aim(ev.clientX, ev.clientY);
    };
    const end = (ev: Event) => {
      removeEventListener("pointermove", mv); removeEventListener("pointerup", end); removeEventListener("pointercancel", end); removeEventListener("keydown", esc, true);
      ghost?.remove(); line.remove(); (tool ?? bar).classList.remove("lifted");
      if (ev.type !== "pointerup") return;
      if (ghost) drop?.(); else if (id) toggle(from === FAV ? "pinned" : "hidden", id);
      save();
    };
    const esc = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.stopPropagation(); end(ev); } };
    addEventListener("pointermove", mv); addEventListener("pointerup", end); addEventListener("pointercancel", end); addEventListener("keydown", esc, true);
  });
}

/** Menu del tasto destro su uno strumento. */
export function toolMenu(id: string, x: number, y: number) {
  document.querySelector(".menu")?.remove();
  const el = document.createElement("div"), pin = prefs.pinned.includes(id), hid = prefs.hidden.includes(id), i = pinned().indexOf(id);
  el.className = "menu ctx"; el.setAttribute("role", "menu");
  const it = (a: string, l: string, off = false) => `<button type="button" role="menuitem" data-act="${a}"${off ? " disabled" : ""}><i></i><span>${l}</span></button>`;
  el.innerHTML = `<header>${h(cmd(id).label.replace("…", ""))}</header>${it("pin", pin ? "Togli dai preferiti" : "Fissa tra i preferiti")}${pin ? it("left", "Sposta prima", i < 1) + it("right", "Sposta dopo", i === pinned().length - 1) : ""}${it("hide", hid ? "Mostra nel suo gruppo" : "Nascondi dal suo gruppo")}<hr>${it("all", "Modifica strumenti")}`;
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
    if (a === "all") toggleCustomize(); else document.getElementById("score-scroll")!.focus({ preventScroll: true });
  };
}

let iconOf: (id: string) => string = () => "";
export const setIcons = (f: typeof iconOf) => (iconOf = f);
