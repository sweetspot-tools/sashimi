// Il pannello della libreria: elenco dei brani, progetti, ricerche salvate, copie duplicate e eliminazione definitiva.
// Il calcolo di ciò che si mostra sta in catalog.ts; qui solo il disegno e il passaggio dello stato.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { type DeletionReview, type DuplicateGroupView, type ItemView, type ProjectView, deletionSummary, duplicateChoices, occurrenceRows, rowsFor } from "./catalog";
import { dialogHost, h, message } from "./dialogs";

type Tab = "songs" | "projects" | "collections";
interface Answer { total: number; items: ItemView[] }
type Collection = [string, unknown];
interface Projects { projects: ProjectView[]; unreadable: [string, string][] }
const EMPTY_QUERY = { text: null, filters: [], sort: [] };
const err = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Una finestra sopra il pannello. Si chiude con Esc o con un pulsante e, chiudendosi, dà il fuoco a `back`.
 * Il fuoco resta dentro finché è aperta: lo garantisce la finestra modale del browser.
 */
function sub(title: string, body: string, actions: [string, string, boolean?][], back: () => void, onOpen?: (d: HTMLDialogElement) => void): Promise<string> {
  return new Promise(resolve => {
    const d = document.createElement("dialog");
    d.className = "wide library-sub";
    d.setAttribute("aria-labelledby", "lib-sub-title");
    d.innerHTML = `<h2 id="lib-sub-title">${h(title)}</h2><div class="body">${body}</div><div class="actions">${actions.map(([v, l, primary]) => `<button type="button" data-v="${h(v)}"${primary ? ' class="primary"' : ""}>${h(l)}</button>`).join("")}</div>`;
    let value = "";
    d.querySelectorAll<HTMLButtonElement>(".actions button").forEach(b => b.addEventListener("click", () => { value = b.dataset.v!; d.close(); }));
    d.addEventListener("close", () => { d.remove(); back(); resolve(value); });
    document.body.appendChild(d);
    d.showModal();
    onOpen?.(d);
  });
}

export async function openLibrary() {
  if (!isTauri()) return message("Libreria", "La libreria funziona nell'applicazione, non nel browser.");
  const d = dialogHost();
  d.className = "wide library";
  let tab: Tab = "songs";
  let items: ItemView[] = [], total = 0, query = "", duplicates = 0, selected: number | null = null, note = "";
  let projects: Projects = { projects: [], unreadable: [] }, openProject: string | null = null;
  let collections: Collection[] = [];
  // what the catalog was last asked for, and when to ask: a word is looked up in the whole library, not in the page on screen
  let served = "", askTimer: number | undefined;

  const list = () => d.querySelector<HTMLElement>(".lib-list");
  const focusList = () => (list() ?? d.querySelector<HTMLElement>("[role=tab][aria-selected=true]"))?.focus();

  async function load() {
    try {
      const a = await invoke<Answer>("catalog_search", { query: EMPTY_QUERY });
      items = a.items; total = a.total; served = "";
      duplicates = (await invoke<DuplicateGroupView[]>("catalog_duplicates")).length;
      projects = await invoke<Projects>("project_list");
      collections = await invoke<Collection[]>("catalog_collections");
    } catch (e) { note = `Non riesco a leggere la libreria: ${err(e)}`; }
    draw();
  }

  function draw(keepFocus?: string) {
    const rows = rowsFor(items, served === query ? "" : query);
    const tabs = ([["songs", "Brani"], ["projects", "Progetti"], ["collections", "Ricerche salvate"]] as [Tab, string][])
      .map(([id, label]) => `<button type="button" role="tab" id="lib-tab-${id}" aria-selected="${tab === id}" aria-controls="lib-body" tabindex="${tab === id ? 0 : -1}" data-tab="${id}">${h(label)}</button>`).join("");
    d.innerHTML = `<h2 id="lib-title">Libreria</h2>
      <div class="lib-tabs" role="tablist" aria-label="Sezioni della libreria">${tabs}</div>
      <div id="lib-body" role="tabpanel" aria-labelledby="lib-tab-${tab}">${body(rows)}</div>
      <p class="note" role="status" id="lib-note">${h(note)}</p>
      <div class="actions"><button type="button" data-close>Chiudi</button></div>`;
    d.setAttribute("aria-labelledby", "lib-title");
    if (keepFocus) d.querySelector<HTMLElement>(keepFocus)?.focus();
  }

  function body(rows: ReturnType<typeof rowsFor>): string {
    if (tab === "songs") {
      const sel = items.find(i => i.id === selected);
      const more = total > items.length ? ` (mostro i primi ${items.length} di ${total})` : "";
      const list = rows.length
        ? `<ul class="lib-list" tabindex="-1" aria-label="Brani della libreria">${rows.map(r => `<li><button type="button" class="lib-row${r.id === selected ? " sel" : ""}" data-id="${r.id}" aria-pressed="${r.id === selected}" aria-label="${h(r.label)}">
            <span class="ic state-${r.state}" aria-hidden="true">${h(r.stateIcon)}</span>
            <span class="what"><b>${h(r.title || "Senza titolo")}</b>${r.artist ? ` <span class="artist">${h(r.artist)}</span>` : ""}<small>${h(r.context)}</small></span>
            <span class="state">${h(r.stateText)}${r.sizeText ? ` · ${h(r.sizeText)}` : ""}</span>
            ${r.staleText ? `<span class="warn">${h(r.staleText)}</span>` : ""}</button></li>`).join("")}</ul>`
        : `<ul class="lib-list" tabindex="-1" aria-label="Brani della libreria"><li class="empty">${items.length ? "Nessun brano corrisponde." : "La libreria è vuota. Apri un file o aggiungi una cartella."}</li></ul>`;
      const actions = sel
        ? `<div class="lib-actions" role="group" aria-label="Azioni su «${h(sel.title)}»">
            <button type="button" data-act="remove">Rimuovi dalla libreria</button>
            <button type="button" data-act="trash"${sel.paths.some(p => !p.missing) ? "" : " disabled"}>Elimina il file locale…</button>
            <button type="button" data-act="purge"${sel.native ? "" : " disabled"}>Elimina definitivamente…</button></div>`
        : "";
      return `<div class="lib-bar"><input type="search" id="lib-q" aria-label="Cerca nella libreria" placeholder="Cerca per titolo, artista, stato" value="${h(query)}">
          <button type="button" data-act="duplicates"${duplicates ? "" : " disabled"}>Copie duplicate${duplicates ? ` (${duplicates})` : ""}</button></div>
        <p class="count" aria-live="polite">${rows.length} ${rows.length === 1 ? "brano" : "brani"}${more}</p>${list}${actions}`;
    }
    if (tab === "projects") {
      const p = projects.projects.find(x => x.id === openProject);
      const names = projects.projects.length ? `<ul class="lib-list" tabindex="-1" aria-label="Progetti">${projects.projects.map(x => `<li><button type="button" class="lib-row${x.id === openProject ? " sel" : ""}" data-project="${h(x.id)}" aria-pressed="${x.id === openProject}"><span class="what"><b>${h(x.name)}</b><small>${h(x.profile)} · ${x.occurrences.length} ${x.occurrences.length === 1 ? "brano" : "brani"}${x.frozen ? " · congelato" : ""}</small></span></button></li>`).join("")}</ul>` : `<ul class="lib-list" tabindex="-1" aria-label="Progetti"><li class="empty">Nessun progetto.</li></ul>`;
      const unreadable = projects.unreadable.length ? `<p class="note warn">${projects.unreadable.length} progetti non si leggono: ${h(projects.unreadable.map(([n, why]) => `${n} (${why})`).join("; "))}</p>` : "";
      if (!p) return names + unreadable;
      const rows = occurrenceRows(p);
      const named = (id: string | null) => p.groups.find(([g]) => g === id)?.[1] ?? null;
      let last: string | null | undefined;
      const lines = rows.map((r, i) => {
        const g = named(p.occurrences[i].group);
        const head = g !== last ? `<li class="group" role="presentation">${h(g ?? "Senza gruppo")}</li>` : "";
        last = g;
        return `${head}<li><span class="what"><b>${h(r.label)}</b><small>${h(r.context)}</small></span></li>`;
      }).join("");
      return `${names}${unreadable}<h3>${h(p.name)}</h3><ol class="lib-occ" aria-label="Brani del progetto ${h(p.name)}">${lines || `<li class="empty">Il progetto è vuoto.</li>`}</ol>`;
    }
    return collections.length
      ? `<ul class="lib-list" tabindex="-1" aria-label="Ricerche salvate">${collections.map((c, i) => `<li><button type="button" class="lib-row" data-collection="${i}"><span class="what"><b>${h(c[0])}</b><small>Ricerca salvata: resta nella tua libreria, non entra in nessun progetto</small></span></button></li>`).join("")}</ul>`
      : `<ul class="lib-list" tabindex="-1" aria-label="Ricerche salvate"><li class="empty">Nessuna ricerca salvata.</li></ul>`;
  }

  async function review() {
    const dups = await invoke<DuplicateGroupView[]>("catalog_duplicates");
    if (!dups.length) { note = "Nessuna copia duplicata."; return load(); }
    const choices = (g: DuplicateGroupView) => duplicateChoices(g);
    const html = dups.map((g, gi) => `<fieldset><legend>Brano ${h(g.composition)}: ${g.copies.length} copie accessibili</legend>${g.copies.map((c, ci) => `<div class="dup-copy">
        <span class="what"><b>${h(c.path)}</b><small>${c.revision ? `revisione ${h(c.revision.slice(0, 12))}` : "senza revisione"} · ${c.modified === "modified" ? "modificata" : c.modified === "clean" ? "salvata" : "stato ignoto"}</small></span>
        <label>Esito<select data-g="${gi}" data-c="${ci}" aria-label="Esito per ${h(c.path)}">${choices(g).map(x => `<option value="${x.id}">${h(x.label)}</option>`).join("")}</select></label>
        <button type="button" data-apply data-g="${gi}" data-c="${ci}">Applica</button></div>`).join("")}</fieldset>`).join("");
    let again = false;
    await sub("Copie duplicate", `<p>Due file accessibili hanno la stessa identità. Sashimi non sceglie da sé: decidi tu per ogni copia.</p>${html}<p class="note" role="status" id="dup-note"></p>`, [["close", "Chiudi", true]], () => { focusList(); }, dlg => {
      dlg.addEventListener("click", async e => {
        const b = (e.target as Element).closest<HTMLButtonElement>("[data-apply]");
        if (!b) return;
        const g = dups[+b.dataset.g!], c = g.copies[+b.dataset.c!];
        const sel = dlg.querySelector<HTMLSelectElement>(`select[data-g="${b.dataset.g}"][data-c="${b.dataset.c}"]`)!;
        const choice = choices(g).find(x => x.id === sel.value)!;
        const out = dlg.querySelector<HTMLElement>("#dup-note")!;
        try {
          const rewrite = await invoke<{ path: string; newId: string } | null>("catalog_classify", { group: g.group, path: c.path, how: choice.argument });
          out.textContent = choice.id === "compareFirst" ? "Nessuna decisione presa: confronta le copie prima di scegliere."
            : rewrite ? `Fatto per la libreria. Il file dichiara ancora l'identità di prima: la nuova non è scritta nel file. ${rewrite.path}` : "Fatto.";
          again = choice.id !== "compareFirst";
        } catch (x) { out.textContent = err(x); }
      });
    });
    if (again) { note = "Copie aggiornate."; await load(); }
    focusList();
  }

  async function purge(item: ItemView) {
    const composition = item.key.replace(/^native:/, "");
    let r: DeletionReview;
    try { r = await invoke<DeletionReview>("catalog_review_delete", { composition }); } catch (e) { return void message("Eliminazione definitiva", err(e)); }
    const lines = deletionSummary(r).map(l => `<li>${h(l)}</li>`).join("");
    const backup = r.backupOffered ? `<label class="check"><input type="checkbox" id="del-backup" checked> Crea una copia di sicurezza prima</label>` : "";
    const sure = `<label class="check"><input type="checkbox" id="del-sure"> Ho letto: l'operazione non si può annullare</label>`;
    let backupChosen = true;
    const choice = await sub(`Eliminare definitivamente «${item.title || item.key}»?`, `<ul class="lib-review">${lines}</ul>${backup}${sure}`, [["cancel", "Annulla"], ["go", "Elimina definitivamente", true]], focusList, dlg => {
      const go = dlg.querySelector<HTMLButtonElement>('[data-v="go"]')!;
      go.disabled = true;
      dlg.querySelector<HTMLInputElement>("#del-sure")!.addEventListener("change", e => { go.disabled = !(e.target as HTMLInputElement).checked; });
      dlg.querySelector<HTMLInputElement>("#del-backup")?.addEventListener("change", e => { backupChosen = (e.target as HTMLInputElement).checked; });
      dlg.querySelector<HTMLElement>('[data-v="cancel"]')!.focus(); // il fuoco parte dalla scelta che non fa danni
    });
    if (choice !== "go") return;
    try {
      const out = await invoke<{ projectsUpdated: string[]; backup: string | null; localFile: string; localNote: string | null }>("catalog_execute_delete", { confirmed: true, backup: r.backupOffered && backupChosen });
      note = `Eliminato. ${out.projectsUpdated.length} progetti mostrano ora un'occorrenza mancante.${out.backup ? ` Copia di sicurezza: ${out.backup}.` : ""}${out.localFile === "left" ? ` Il file locale è rimasto: ${out.localNote}.` : ""}`;
    } catch (e) { note = err(e); }
    selected = null;
    await load();
  }

  async function act(what: string) {
    const item = items.find(i => i.id === selected);
    try {
      if (what === "duplicates") return await review();
      if (!item) return;
      if (what === "remove") {
        await invoke("catalog_remove", { itemId: item.id });
        note = `«${item.title}» non è più nella libreria. Il file è rimasto dov'era e si può ripristinare per 30 giorni.`;
      } else if (what === "trash") {
        const ok = await sub("Eliminare il file locale?", `<p>«${h(item.title)}» va nel cestino del sistema. La voce resta in libreria e nei progetti.</p>`, [["cancel", "Annulla"], ["go", "Metti nel cestino", true]], focusList);
        if (ok !== "go") return;
        await invoke("catalog_delete_local", { itemId: item.id });
        note = "Il file è nel cestino del sistema.";
      } else if (what === "purge") return await purge(item);
      selected = null;
      await load();
    } catch (e) { note = err(e); draw(); }
  }

  d.onclick = e => {
    const el = e.target as Element;
    if (el.closest("[data-close]")) return d.close();
    const tabBtn = el.closest<HTMLElement>("[data-tab]");
    if (tabBtn) { tab = tabBtn.dataset.tab as Tab; return draw(`#lib-tab-${tab}`); }
    const row = el.closest<HTMLElement>("[data-id]");
    if (row) { selected = +row.dataset.id!; return draw(`[data-id="${selected}"]`); }
    const proj = el.closest<HTMLElement>("[data-project]");
    if (proj) { openProject = proj.dataset.project!; return draw(`[data-project="${openProject}"]`); }
    const col = el.closest<HTMLElement>("[data-collection]");
    if (col) {
      const [, q] = collections[+col.dataset.collection!];
      tab = "songs"; query = ""; selected = null;
      void invoke<Answer>("catalog_search", { query: q }).then(a => { items = a.items; total = a.total; note = `Ricerca applicata: ${a.total} brani.`; draw(); focusList(); }).catch(x => { note = err(x); draw(); });
      return;
    }
    const act1 = el.closest<HTMLElement>("[data-act]");
    if (act1) void act(act1.dataset.act!);
  };
  d.oninput = e => {
    const t = e.target as HTMLInputElement;
    if (t.id !== "lib-q") return;
    query = t.value;
    const at = t.selectionStart;
    const keepCaret = () => {
      draw("#lib-q");
      const q = d.querySelector<HTMLInputElement>("#lib-q");
      if (q && at !== null) q.setSelectionRange(at, at);
    };
    keepCaret();
    window.clearTimeout(askTimer);
    const asked = query;
    askTimer = window.setTimeout(() => {
      void invoke<Answer>("catalog_search", { query: { ...EMPTY_QUERY, text: asked.trim() || null } })
        .then(a => { if (asked !== query) return; items = a.items; total = a.total; served = asked; keepCaret(); })
        .catch(x => { note = err(x); keepCaret(); });
    }, 250);
  };
  d.onkeydown = e => {
    const t = e.target as HTMLElement;
    if (t.getAttribute("role") !== "tab" || (e.key !== "ArrowRight" && e.key !== "ArrowLeft")) return;
    const order: Tab[] = ["songs", "projects", "collections"];
    tab = order[(order.indexOf(tab) + (e.key === "ArrowRight" ? 1 : order.length - 1)) % order.length];
    draw(`#lib-tab-${tab}`);
  };
  d.addEventListener("close", () => window.clearTimeout(askTimer));
  d.onclose = () => { document.getElementById("score-scroll")?.focus({ preventScroll: true }); };
  draw();
  d.showModal();
  d.querySelector<HTMLElement>("#lib-q")?.focus();
  await load();
}
