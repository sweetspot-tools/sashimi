// Dove si può salvare con nome o salvare una copia: l'elenco delle destinazioni in un ordine che non cambia da un documento all'altro,
// con una sola consigliata. La parte che ordina è pura; la finestra è un elenco da tastiera.
import { dialogHost, h } from "./dialogs";

export interface TargetSummary { material: number; approximated: number }
export interface TargetOption { family: string; version: string; experimental: boolean; summary: TargetSummary; writable?: boolean }
export interface OrderOptions { experimental: boolean; writableOnly?: boolean; losslessOnly?: boolean }
export type Row = TargetOption & { recommended: boolean };

/** L'ordine delle famiglie non dipende dal brano: il nativo per primo, poi le famiglie note come stanno nel registro, poi le altre per nome. */
const FAMILIES = ["score", "gp5", "gpx", "gp"];
const rank = (f: string) => { const i = FAMILIES.indexOf(f); return i < 0 ? FAMILIES.length : i; };

/** Le versioni si confrontano per numero, segmento per segmento: 5.10 viene dopo 5.9. */
function byVersion(a: string, b: string): number {
  const x = a.split("."), y = b.split(".");
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (parseInt(y[i] ?? "0", 10) || 0) - (parseInt(x[i] ?? "0", 10) || 0);
    if (d) return d;
  }
  return a < b ? 1 : a > b ? -1 : 0;
}

/**
 * Le destinazioni da mostrare, per famiglia e poi per versione decrescente; la consigliata è la meno distruttiva tra le non sperimentali
 * (meno perdite sostanziali, poi meno approssimazioni, poi la prima nell'ordine). Una destinazione sperimentale compare solo con la preferenza
 * avanzata e non è mai consigliata. Chi non si può scrivere non compare mai.
 */
export function orderTargets(opts: TargetOption[], o: OrderOptions): Row[] {
  const shown = opts
    .filter(x => x.writable !== false && (o.experimental || !x.experimental) && (!o.losslessOnly || (x.summary.material === 0 && x.summary.approximated === 0)))
    .sort((a, b) => rank(a.family) - rank(b.family) || (rank(a.family) === FAMILIES.length ? a.family.localeCompare(b.family) : 0) || byVersion(a.version, b.version));
  let best = -1;
  shown.forEach((x, i) => {
    if (x.experimental) return;
    if (best < 0) return void (best = i);
    const r = shown[best].summary;
    if (x.summary.material < r.material || (x.summary.material === r.material && x.summary.approximated < r.approximated)) best = i;
  });
  return shown.map((x, i) => ({ ...x, recommended: i === best }));
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** La riga come si legge: che cosa si perde a parole, e se è consigliata o sperimentale. Non dipende dal colore. */
export function rowText(r: Row): string {
  const parts = [r.summary.material ? plural(r.summary.material, "perdita sostanziale", "perdite sostanziali") : "", r.summary.approximated ? plural(r.summary.approximated, "approssimazione", "approssimazioni") : ""].filter(Boolean);
  const loss = parts.length ? parts.join(", ") : "nessuna perdita";
  return `${r.family} ${r.version}: ${loss}${r.recommended ? ". Consigliato" : ""}${r.experimental ? ". Sperimentale" : ""}`;
}

/** L'elenco come `listbox`: una sola voce selezionata e raggiungibile con Tab, le altre con le frecce. */
export function targetsHtml(rows: Row[], selected: number): string {
  return `<ul class="targets" role="listbox" aria-label="Destinazione">${rows.map((r, i) =>
    `<li role="option" data-i="${i}" aria-selected="${i === selected}" aria-label="${h(rowText(r))}" tabindex="${i === selected ? 0 : -1}"><b>${h(`${r.family} ${r.version}`)}</b> <span>${h(rowText(r).slice(r.family.length + r.version.length + 2))}</span></li>`).join("")}</ul>`;
}

/** La voce dopo un tasto: frecce di un passo, Home e End agli estremi, mai fuori dall'elenco. */
export function nextIndex(i: number, key: string, n: number): number {
  if (n <= 0) return 0;
  if (key === "ArrowDown") return Math.min(n - 1, i + 1);
  if (key === "ArrowUp") return Math.max(0, i - 1);
  if (key === "Home") return 0;
  if (key === "End") return n - 1;
  return i;
}

/**
 * La finestra di scelta. Parte dalla consigliata; a ogni cambio di selezione `describe` può aggiornare il riepilogo (che confronta una scrittura
 * di prova in un file temporaneo, mai la destinazione). Rende la destinazione scelta, o `null` con Annulla o Esc.
 */
export function chooseTarget(rows: Row[], describe?: (r: Row) => Promise<string>, title = "Scegli la destinazione"): Promise<Row | null> {
  return new Promise(resolve => {
    const d = dialogHost() as HTMLDialogElement;
    let at = Math.max(0, rows.findIndex(r => r.recommended));
    let value: Row | null = null;
    d.className = "";
    d.innerHTML = `<h2>${h(title)}</h2><div class="body"><div class="targetlist"></div><p class="targetnote" role="status"></p></div><div class="actions"><button type="button" data-v="cancel">Annulla</button><button type="button" data-v="ok" class="primary">Continua</button></div>`;
    const list = d.querySelector<HTMLElement>(".targetlist")!, note = d.querySelector<HTMLElement>(".targetnote")!;
    const draw = (focus: boolean) => {
      list.innerHTML = targetsHtml(rows, at);
      if (focus) list.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
      note.textContent = "";
      if (rows[at] && describe) { const mine = at; void describe(rows[at]).then(t => { if (mine === at) note.textContent = t; }); }
    };
    list.addEventListener("keydown", e => {
      const to = nextIndex(at, e.key, rows.length);
      if (e.key === "Enter") { e.preventDefault(); value = rows[at] ?? null; return d.close(); }
      if (to !== at || ["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) { e.preventDefault(); at = to; draw(true); }
    });
    list.addEventListener("click", e => {
      const li = (e.target as Element).closest<HTMLElement>("[data-i]");
      if (li) { at = +li.dataset.i!; draw(true); }
    });
    d.querySelector('[data-v="ok"]')!.addEventListener("click", () => { value = rows[at] ?? null; d.close(); });
    d.querySelector('[data-v="cancel"]')!.addEventListener("click", () => d.close());
    d.onclose = () => { document.getElementById("score-scroll")?.focus({ preventScroll: true }); resolve(value); };
    draw(false);
    d.showModal();
    list.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  });
}
