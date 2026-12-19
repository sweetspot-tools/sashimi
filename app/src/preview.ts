// L'anteprima di stampa: una modalità a parte, di sola lettura, con le pagine come usciranno e le impostazioni di stampa del documento.
// Le scelte entrano nel documento (si annullano), le pagine si rifanno a ogni scelta, "Esporta PDF…" le consegna al programma nativo.
import { invoke, isTauri } from "@tauri-apps/api/core";
import bravuraUrl from "@vexflow-fonts/bravura/bravura.otf?url";
import { h } from "./dialogs";
import { t } from "./i18n";
import { type PrintSettings, DEFAULT_PRINT } from "./printing";
import { type FormValues, type PdfIo, exportPages, formValues, settingsFrom } from "./printform";
import { buildPrint } from "./printpages";
import * as S from "./state";
import { st } from "./state";
import { supportsOf } from "./workspace";

const settings = (): PrintSettings => st.song.print ?? DEFAULT_PRINT;

/** Il carattere della musica: non è tra quelli del sistema, quindi le pagine lo portano con sé. */
async function musicFont(): Promise<number[][]> {
  const res = await fetch(bravuraUrl);
  if (!res.ok) throw new Error(t("pp.font"));
  return [Array.from(new Uint8Array(await res.arrayBuffer()))];
}

const nativeIo: PdfIo = {
  choosePath: suggested => invoke<string | null>("choose_pdf_path", { suggested }),
  fonts: musicFont,
  write: (path, svgPages, fonts) => invoke("export_pdf", { path, svgPages, fonts }),
};

const SHOWS: [string, string][] = [["both", "pp.both"], ["staff", "pp.staff"], ["tab", "pp.tab"]];
const opt = (value: string, label: string, now: string) => `<option value="${h(value)}"${value === now ? " selected" : ""}>${h(label)}</option>`;

/** Il pannello delle impostazioni, scritto a partire da quelle del documento. */
function panel(s: PrintSettings): string {
  const v = formValues(s), num = (name: string, label: string, value: string, min: number, max: number, step = 1) =>
    `<label>${h(label)}<input name="${name}" type="number" min="${min}" max="${max}" step="${step}" value="${h(value)}"></label>`;
  const check = (name: string, label: string, on: boolean) => `<label class="check"><input type="checkbox" name="${name}"${on ? " checked" : ""}>${h(label)}</label>`;
  const tracks = st.song.tracks.map((tr, i) => {
    const can = supportsOf(tr), now = (s.show[i] && can.includes(s.show[i])) ? s.show[i] : can.includes("both") ? "both" : can[0];
    return `<div class="pp-track"><label class="check"><input type="checkbox" name="track" value="${i}"${v.tracks.includes(i) ? " checked" : ""}${v.scope === "tracks" ? "" : " disabled"}>${h(tr.name || String(i + 1))}</label>
      <select name="show-${i}" aria-label="${h(tr.name || String(i + 1))}">${SHOWS.filter(([k]) => can.includes(k as never)).map(([k, key]) => opt(k, t(key as never), now)).join("")}</select></div>`;
  }).join("");
  return `<fieldset><legend>${t("pp.paper")}</legend>
      <label>${t("pp.paper")}<select name="paper">${opt("A4", "A4", v.paper)}${opt("Letter", "Letter", v.paper)}</select></label>
      <label>${t("pp.orientation")}<select name="orientation">${opt("portrait", t("pp.portrait"), v.orientation)}${opt("landscape", t("pp.landscape"), v.orientation)}</select></label>
      ${num("scale", t("pp.scale"), v.scale, 50, 200, 5)}</fieldset>
    <fieldset><legend>${t("pp.margins")}</legend>${num("top", t("pp.top"), v.top, 0, 50)}${num("right", t("pp.right"), v.right, 0, 50)}${num("bottom", t("pp.bottom"), v.bottom, 0, 50)}${num("left", t("pp.left"), v.left, 0, 50)}</fieldset>
    <fieldset><legend>${t("pp.header")}</legend>${check("title", t("pp.showTitle"), v.title)}${check("artist", t("pp.showArtist"), v.artist)}${check("pageNumbers", t("pp.pageNumbers"), v.pageNumbers)}</fieldset>
    <fieldset><legend>${t("pp.scope")}</legend>
      <label>${t("pp.scope")}<select name="scope">${opt("all", t("pp.all"), v.scope)}${opt("active", t("pp.active"), v.scope)}${opt("tracks", t("pp.tracks"), v.scope)}</select></label>
      <div class="pp-tracks">${tracks}</div></fieldset>`;
}

/** I valori dei campi, così come sono nella pagina. Le tracce non mostrate mantengono la scelta del documento. */
function read(form: HTMLFormElement, prev: PrintSettings): FormValues {
  const get = (n: string) => (form.elements.namedItem(n) as HTMLInputElement | HTMLSelectElement).value, on = (n: string) => (form.elements.namedItem(n) as HTMLInputElement).checked;
  const show: Record<number, string> = {};
  st.song.tracks.forEach((_, i) => { const el = form.elements.namedItem(`show-${i}`) as HTMLSelectElement | null; show[i] = el ? el.value : prev.show[i] ?? "both"; });
  return {
    paper: get("paper"), orientation: get("orientation"), top: get("top"), right: get("right"), bottom: get("bottom"), left: get("left"), scale: get("scale"),
    title: on("title"), artist: on("artist"), pageNumbers: on("pageNumbers"), scope: get("scope"),
    tracks: [...form.querySelectorAll<HTMLInputElement>("input[name=track]:checked")].map(x => +x.value), show,
  };
}

let open: HTMLDialogElement | null = null;

/** Apre l'anteprima di stampa sul brano aperto. */
export function openPrintPreview(io: PdfIo | null = isTauri() ? nativeIo : null): void {
  if (open) return;
  const d = document.createElement("dialog");
  open = d;
  d.className = "printpreview";
  d.setAttribute("aria-label", t("pp.title"));
  d.innerHTML = `<header><h2>${h(t("pp.title"))}</h2><span class="grow"></span><span class="pp-count" role="status"></span>
      <button type="button" data-pp="export" class="primary">${h(t("pp.export"))}</button><button type="button" data-pp="close">${h(t("pp.close"))}</button></header>
    <div class="pp-body"><form class="pp-form" aria-label="${h(t("pp.label"))}">${panel(settings())}</form><div class="pp-pages"></div></div><p class="pp-note" role="status"></p>`;
  const form = d.querySelector<HTMLFormElement>("form")!, pagesEl = d.querySelector<HTMLElement>(".pp-pages")!, note = d.querySelector<HTMLElement>(".pp-note")!;
  const count = d.querySelector<HTMLElement>(".pp-count")!, exportBtn = d.querySelector<HTMLButtonElement>('[data-pp="export"]')!;
  let pages: string[] = [];
  const say = (text: string, bad = false) => { note.textContent = text; note.classList.toggle("bad", bad); };
  const draw = () => {
    const plan = buildPrint(st.song, settings(), st.cur.track);
    pages = plan.pages.map(p => p.svg);
    pagesEl.innerHTML = plan.pages.length
      ? plan.pages.map((p, i) => `<figure class="pp-page" data-page="${i + 1}" style="aspect-ratio:${p.w} / ${p.h}">${p.svg}<figcaption>${h(t("pp.page").replace("{n}", String(i + 1)))}</figcaption></figure>`).join("")
      : `<p class="pp-empty">${h(t("pp.none"))}</p>`;
    count.textContent = pages.length === 1 ? t("pp.page1") : pages.length ? t("pp.pages").replace("{n}", String(pages.length)) : "";
    exportBtn.disabled = !pages.length;
  };
  form.addEventListener("submit", e => e.preventDefault());
  form.addEventListener("change", e => {
    const el = e.target as HTMLInputElement;
    if (el.name === "scope") form.querySelectorAll<HTMLInputElement>("input[name=track]").forEach(x => { x.disabled = el.value !== "tracks"; });
    const next = settingsFrom(read(form, settings()), settings());
    if (JSON.stringify(next) !== JSON.stringify(settings())) S.edit(t("pp.label"), () => { st.song.print = next; });
    draw();
    say("");
  });
  d.addEventListener("click", async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-pp]");
    if (b?.dataset.pp === "close") d.close();
    if (b?.dataset.pp !== "export") return;
    if (!io) return say(t("pp.browser"), true);
    exportBtn.disabled = true;
    try {
      say(await exportPages(pages, st.song.title, io) === "saved" ? t("pp.saved") : "");
    } catch (err) {
      say(`${t("pp.failed")}: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      exportBtn.disabled = !pages.length;
    }
  });
  d.addEventListener("close", () => { d.remove(); open = null; document.getElementById("score-scroll")?.focus({ preventScroll: true }); });
  document.body.append(d);
  draw();
  d.showModal();
  exportBtn.focus();
}
