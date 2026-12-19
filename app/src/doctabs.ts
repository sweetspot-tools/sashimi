// La barra delle schede: una per composizione aperta. Mostra il titolo, un punto se ci sono modifiche non salvate, un segno se il file è cambiato fuori
// o se la cronologia sta nel file, e il numero di cose da rivedere. Nessuna parola sul deposito dei file. Non sa nulla della finestra: chi la monta
// le dà le azioni (cambiare scheda, chiuderla, spostarla).
import { h } from "./dialogs";
import { t } from "./i18n";
import { type Workspace, tabLabel } from "./sessions";

const GLYPH = { behind: "⇣", synced: "⇄" } as const;

export function tabsHtml(w: Workspace): string {
  return w.tabs.map(s => {
    const label = tabLabel(s), active = s.id === w.active, title = s.title || t("doctab.untitled"), close = t("doctab.close").replace("{title}", title);
    const sync = s.sync === "local" ? "" : `<span class="sync ${s.sync}" aria-hidden="true">${GLYPH[s.sync]}</span>`;
    return `<div class="doctab${active ? " on" : ""}" role="presentation"><button type="button" role="tab" id="tab-${h(s.id)}" data-doctab="${h(s.id)}" aria-selected="${active}" tabindex="${active ? 0 : -1}" aria-label="${h(label)}" title="${h(label)}">${sync}<span class="ttl">${h(title)}</span>${s.dirty ? '<i class="dot" aria-hidden="true"></i>' : ""}${s.pendingReview > 0 ? `<b class="badge" aria-hidden="true">${s.pendingReview}</b>` : ""}</button><button type="button" class="tabx" data-doctabx="${h(s.id)}" tabindex="-1" aria-label="${h(close)}" title="${h(close)}">×</button></div>`;
  }).join("");
}

/** Dove va una scheda trascinata: tra le altre, contando quante hanno il centro a sinistra del puntatore. */
export const tabDropIndex = (mids: number[], from: number, x: number): number => mids.filter((m, i) => i !== from && m < x).length;

export interface TabIo { activate(id: string): void; close(id: string): void; move(id: string, to: number): void }

/** Collega la barra ai suoi comandi: clic, clic centrale per chiudere, frecce, Canc, trascinamento. La barra si ridisegna da sé, qui non si tiene nulla. */
export function bindTabs(root: HTMLElement, io: TabIo): void {
  let suppress = false;
  const idOf = (e: Event, attr: "doctab" | "doctabx"): string | undefined => (e.target as Element).closest<HTMLElement>(`[data-${attr}]`)?.dataset[attr];
  const focusTab = (id: string) => root.querySelector<HTMLElement>(`[data-doctab="${CSS.escape(id)}"]`)?.focus();
  root.addEventListener("click", e => {
    if (suppress) { suppress = false; return; }
    const close = idOf(e, "doctabx"), tab = idOf(e, "doctab");
    if (close) io.close(close);
    else if (tab) io.activate(tab);
  });
  root.addEventListener("mousedown", e => { if (e.button === 1) e.preventDefault(); });
  root.addEventListener("auxclick", e => {
    if (e.button !== 1) return;
    const id = (e.target as Element).closest<HTMLElement>(".doctab")?.querySelector<HTMLElement>("[data-doctab]")?.dataset.doctab;
    if (id) { e.preventDefault(); io.close(id); }
  });
  root.addEventListener("keydown", e => {
    const tab = (e.target as Element).closest<HTMLElement>("[data-doctab]");
    if (!tab) return;
    const list = [...root.querySelectorAll<HTMLElement>("[data-doctab]")], i = list.indexOf(tab);
    const to = e.key === "ArrowRight" ? (i + 1) % list.length : e.key === "ArrowLeft" ? (i - 1 + list.length) % list.length : e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : -1;
    if (to >= 0) { e.preventDefault(); const id = list[to].dataset.doctab!; io.activate(id); focusTab(id); }
    else if (e.key === "Delete") { e.preventDefault(); io.close(tab.dataset.doctab!); }
  });
  root.addEventListener("pointerdown", e => {
    const tab = (e.target as Element).closest<HTMLElement>("[data-doctab]");
    if (!tab || e.button !== 0) return;
    const rects = [...root.querySelectorAll<HTMLElement>("[data-doctab]")].map(x => x.getBoundingClientRect()), mids = rects.map(r => (r.left + r.right) / 2);
    const from = [...root.querySelectorAll<HTMLElement>("[data-doctab]")].indexOf(tab), id = tab.dataset.doctab!, x0 = e.clientX;
    let moved = false;
    const move = (ev: PointerEvent) => { if (Math.abs(ev.clientX - x0) > 6) { moved = true; root.classList.add("dragging"); } };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      root.classList.remove("dragging");
      if (!moved) return;
      suppress = true;
      setTimeout(() => { suppress = false; }, 0);
      if (ev.type === "pointerup") io.move(id, tabDropIndex(mids, from, ev.clientX));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  });
}
