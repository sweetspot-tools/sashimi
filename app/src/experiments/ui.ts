// Il quadratino degli esperimenti e il selettore temporaneo (Spec 004, Contextual interface). Il modello sta in selector.ts.
import { cmd, enabled } from "../commands";
import { player } from "../player";
import * as S from "../state";
import { st } from "../state";
import type { ScoreView } from "../view";
import { switchTo } from "./actions";
import { focusAfter, groupsAt, indicator, queuedNote, selectorItems, type SelectorItem } from "./selector";
import { ex } from "./store";

let square: HTMLButtonElement, list: HTMLElement | null = null, host: ScoreView, items: SelectorItem[] = [], groupId = "";

const label = (text: string) => `Esperimento ${text === "O" ? "Originale" : text}`;

/** Aggiorna il quadratino: visibile solo dentro un ambito, accanto alla battuta del cursore. */
export function updateSquare(): void {
  if (!square) return;
  const song = S.workingSong(), at = indicator(song, ex.exp, st.cur), b = at.visible ? host.box(st.cur.track, st.cur.bar) : undefined;
  if (!at.visible || !b) { square.hidden = true; closeSelector(false); return; }
  const p = host.screen(b.x1 - 4, (b.staffTop ?? b.tabTop!) - 26);
  square.hidden = false; square.textContent = at.text;
  square.style.left = `${Math.round(p.x - 22)}px`; square.style.top = `${Math.round(p.y)}px`;
  const note = queuedNote(ex.exp, player.queued); // che cosa è in coda e perché aspetta
  square.title = note; square.classList.toggle("queued", !!note);
  square.setAttribute("aria-label", `${label(at.text)}. ${note ? `${note} ` : ""}Apri il selettore`);
  square.setAttribute("aria-expanded", String(!!list));
}

export function closeSelector(refocus = true): void {
  if (!list) return;
  const gone = list;
  list = null; // prima di toglierla: togliere l'elemento col fuoco scatena un focusout che richiama questa funzione
  gone.remove();
  square?.setAttribute("aria-expanded", "false");
  if (refocus) document.getElementById("score-scroll")?.focus({ preventScroll: true });
}

function run(i: SelectorItem): void {
  closeSelector();
  if (i.kind === "action") { const c = cmd(i.id); if (c && enabled(c)) c.run!(); return; }
  switchTo(groupId, i.id);
}

export function openSelector(): void {
  const g = groupsAt(S.workingSong(), ex.exp, st.cur)[0];
  if (!g || !square || square.hidden) return;
  closeSelector(false);
  groupId = g.id;
  items = selectorItems(ex.exp, g.id, player.queued?.groupId === g.id ? player.queued.altId : null);
  list = document.createElement("div");
  list.setAttribute("role", "listbox"); list.setAttribute("aria-label", `Alternative di ${g.name}`); list.dataset.expList = "";
  list.className = "exp-list";
  items.forEach((it, k) => {
    const o = document.createElement("button");
    o.type = "button"; o.setAttribute("role", "option"); o.dataset.expItem = it.id; o.dataset.kind = it.kind;
    o.setAttribute("aria-selected", String(it.active)); o.tabIndex = -1;
    const off = it.kind === "action" && !enabled(cmd(it.id));
    o.disabled = off;
    o.className = `${it.active ? "on " : ""}${it.queued ? "queued " : ""}${it.kind}`;
    o.textContent = `${it.label}${it.queued ? " (in coda)" : ""}`;
    o.addEventListener("click", () => run(it));
    if (k === 0 || (it.kind === "action" && items[k - 1].kind !== "action")) o.classList.add("first");
    list!.append(o);
  });
  const r = square.getBoundingClientRect();
  list.style.left = `${Math.round(r.left)}px`; list.style.top = `${Math.round(r.bottom + 4)}px`;
  document.body.append(list);
  const start = Math.max(0, items.findIndex(i => i.active));
  const focusAt = (k: number) => list!.querySelectorAll<HTMLElement>("button")[k]?.focus();
  let at = start;
  list.addEventListener("keydown", e => {
    const key = (e.shiftKey && e.key === "Tab" ? "Shift+" : "") + e.key, r2 = focusAfter(key, items, at);
    e.stopPropagation();
    if (!["Escape", "Enter", "Tab", "ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    if (e.key !== "Tab") e.preventDefault();
    if (e.key === "Enter" && !(e.target as HTMLButtonElement).disabled) return void run(items[at]);
    if (r2.close) return closeSelector(e.key !== "Tab");
    at = r2.at;
    for (let n = 0; n < items.length && (list?.querySelectorAll<HTMLButtonElement>("button")[at]?.disabled); n++) at = focusAfter(e.key === "ArrowUp" || e.key === "End" ? "ArrowUp" : "ArrowDown", items, at).at;
    focusAt(at);
  });
  list.addEventListener("focusout", e => { if (list && !list.contains(e.relatedTarget as Node | null) && e.relatedTarget !== square) closeSelector(false); });
  focusAt(start);
}

/** Crea il quadratino. `view` dà la posizione della battuta del cursore. */
export function initExperimentUi(view: ScoreView): void {
  host = view;
  square = document.createElement("button");
  square.type = "button"; square.hidden = true; square.className = "exp-square"; square.dataset.expSquare = "";
  square.addEventListener("click", () => (list ? closeSelector() : openSelector()));
  square.addEventListener("keydown", e => { if (e.key === "ArrowDown" && !list) { e.preventDefault(); e.stopPropagation(); openSelector(); } });
  document.body.append(square);
}

/** L'indicazione discreta di dove vanno le modifiche: una linea sotto le battute dell'ambito, solo con il cursore dentro. */
export function drawScopeCue(c: CanvasRenderingContext2D, bottomOf: (track: number, bar: number) => { x0: number; x1: number; y: number } | undefined, visible: [number, number]): void {
  const g = groupsAt(S.workingSong(), ex.exp, st.cur)[0];
  if (!g) return;
  const song = S.workingSong(), from = song.bars.findIndex(b => b.id === g.scope.fromBar), to = song.bars.findIndex(b => b.id === g.scope.toBar);
  c.fillStyle = "#6140b066";
  for (let m = Math.max(from, visible[0]); m <= Math.min(to, visible[1]); m++) {
    const b = bottomOf(st.cur.track, m);
    if (b) c.fillRect(b.x0 + 2, b.y, b.x1 - b.x0 - 4, 2);
  }
}
