// Il profilo musicale: si scrive a mano, oppure si sceglie fra i suggerimenti di una fonte. Il passo del primo avvio si può saltare.
import { dialogHost, h } from "../dialogs";
import { loadConfig } from "./config";
import { folderPort } from "./folder";
import { ArtistEntry, asEntry, loadIndex, search, suggestionsFor } from "./catalog";
import { ImportPort, Profile, Suggestion, addArtist, clearField, confirm, loadProfile, saveProfile, setGenres, setNotes, skipOnboarding, unavailableImport } from "./profile";

export interface SuggestionSource { id: string; label: string; port: ImportPort; /** Perché non c'è, se non c'è. */ why?: string }
export const defaultSources = (): SuggestionSource[] => [
  { id: "streaming", label: "Servizio di streaming", port: unavailableImport, why: "Disponibile quando c'è una connessione supportata" },
  ...(loadConfig().folderSuggestions ? [{ id: "folder", label: "Cartella musicale (solo i tag dei file)", port: folderPort(), why: "Disponibile nell'app per computer" }] : []),
];

/** Si risolve quando la finestra si chiude. `first` mostra "Salta" e segna il passo come offerto comunque finisca. */
export async function openProfile(sources: SuggestionSource[] = defaultSources(), first = false): Promise<void> {
  const d = dialogHost();
  const loaded = await loadProfile();
  let p: Profile = loaded.profile, skipped = false, said = "", offered: { label: string; items: Suggestion[]; picked: Set<number> } | null = null;
  const catalog: ArtistEntry[] = await loadIndex();
  const render = () => {
    d.className = "wide ai-profile";
    d.innerHTML = `<form method="dialog"><h2>${first ? "Che musica ti piace?" : "Profilo musicale"}</h2>
      <p class="note">Serve a dare un gusto alle proposte. È facoltativo, resta su questo dispositivo e va con una richiesta solo se lo includi.</p>
      <section aria-label="Generi"><label>Generi, separati da virgola<input id="ai-pf-genres" value="${h(p.genres.join(", "))}"></label><button type="button" data-clear="genres">Svuota</button></section>
      <section aria-label="Riferimenti"><h3>Artisti di riferimento</h3>
        ${p.artists.length ? `<ul>${p.artists.map((a, i) => `<li>${h(a.name)}${a.why ? ` <span class="note">${h(a.why)}</span>` : ""} <button type="button" data-rm-artist="${i}">Togli</button></li>`).join("")}</ul>` : ""}
        <label>Artista<input id="ai-pf-artist" list="ai-pf-known" value="" autocomplete="off"></label><datalist id="ai-pf-known"></datalist><label>Perché (facoltativo)<input id="ai-pf-why" value=""></label>
        <button type="button" data-add-artist>Aggiungi</button> <button type="button" data-clear="artists">Svuota</button></section>
      <section aria-label="Note"><label>Note sul gusto<textarea id="ai-pf-notes" rows="3">${h(p.notes)}</textarea></label><button type="button" data-clear="notes">Svuota</button></section>
      <section aria-label="Suggerimenti"><h3>Suggerimenti</h3>
        <ul>${sources.map(s => `<li>${h(s.label)} ${s.port.available() ? `<button type="button" data-source="${h(s.id)}">Cerca</button>` : `<span class="note">${h(s.why ?? "Non disponibile")}</span>`}</li>`).join("")}</ul>
        ${offered ? `<fieldset><legend>Da ${h(offered.label)}: scegli cosa aggiungere</legend>
          ${offered.items.length ? offered.items.map((s, i) => `<label class="check"><input type="checkbox" data-pick="${i}"${offered!.picked.has(i) ? " checked" : ""}> ${h(s.name)} <span class="note">${s.kind === "artist" ? "artista" : "genere"}</span></label>`).join("") : `<p class="note">Nessun suggerimento.</p>`}
          <button type="button" data-join${offered.picked.size ? "" : " disabled"}>Aggiungi le scelte</button></fieldset>` : ""}</section>
      ${said ? `<p class="note warn" role="alert">${h(said)}</p>` : ""}
      <div class="actions">${first ? `<button type="button" data-skip>Salta</button>` : ""}<button type="button" class="primary" data-save>${first ? "Continua" : "Salva"}</button></div></form>`;
  };
  const val = (id: string) => d.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)?.value ?? "";
  /** Ciò che è scritto nei campi entra nel profilo prima di ogni altro passo. */
  const readFields = () => { p = setNotes(setGenres(p, val("ai-pf-genres").split(",")), val("ai-pf-notes")); };
  const done = new Promise<void>(resolve => {
    const onClick = async (ev: Event) => {
      const t = (ev.target as HTMLElement).closest<HTMLElement>("button");
      if (!t) return;
      try {
        said = "";
        if (t.hasAttribute("data-skip")) { await skipOnboarding(); skipped = true; return d.close(); } // saltare non salva ciò che si era già scritto
        if (t.hasAttribute("data-save")) { readFields(); await saveProfile(p, true); return d.close(); }
        readFields();
        if (t.dataset.clear) p = clearField(p, t.dataset.clear as keyof Profile);
        else if (t.hasAttribute("data-add-artist")) {
          const e = asEntry(val("ai-pf-artist"), catalog);
          if (e) p = addArtist(p, e.name, val("ai-pf-why"));
          // un artista del catalogo propone i suoi generi: entrano solo se li si sceglie
          const more = e ? suggestionsFor(e).filter(s => s.kind === "genre" && !p.genres.some(g => g.toLowerCase() === s.name.toLowerCase())) : [];
          offered = more.length ? { label: "Catalogo", items: more, picked: new Set() } : null;
        }
        else if (t.dataset.rmArtist) p = { ...p, artists: p.artists.filter((_, i) => i !== +t.dataset.rmArtist!) };
        else if (t.dataset.source) { const s = sources.find(x => x.id === t.dataset.source)!; offered = { label: s.label, items: await s.port.fetch(), picked: new Set() }; }
        else if (t.hasAttribute("data-join") && offered) { p = confirm(p, offered.items.filter((_, i) => offered!.picked.has(i))); offered = null; }
      } catch (e) { said = String(e instanceof Error ? e.message : e); }
      render();
    };
    const onChange = (ev: Event) => {
      const t = ev.target as HTMLInputElement;
      if (t.dataset?.pick !== undefined && offered) { readFields(); const i = +t.dataset.pick; if (t.checked) offered.picked.add(i); else offered.picked.delete(i); render(); }
    };
    const onInput = (ev: Event) => {
      const t = ev.target as HTMLInputElement;
      if (t.id !== "ai-pf-artist") return;
      const list = d.querySelector("#ai-pf-known");
      if (list) list.innerHTML = search(catalog, t.value).map(a => `<option value="${h(a.name)}"></option>`).join("");
    };
    d.addEventListener("click", onClick);
    d.addEventListener("change", onChange);
    d.addEventListener("input", onInput);
    d.onclose = async () => {
      d.removeEventListener("click", onClick); d.removeEventListener("change", onChange); d.removeEventListener("input", onInput);
      if (first && !skipped) await saveProfile(p, true).catch(() => {}); // chiusa con Esc: il passo è stato offerto, il profilo resta com'è
      document.getElementById("score-scroll")?.focus({ preventScroll: true });
      resolve();
    };
  });
  render();
  d.showModal();
  await done;
}
