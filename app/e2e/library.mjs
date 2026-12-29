// La libreria: si apre dalla ricerca dei comandi, ogni riga dice il proprio stato a parole, la finestra delle copie duplicate si
// raggiunge con la tastiera e con Esc il fuoco torna all'elenco. `invoke` è simulato su window.__TAURI_INTERNALS__.
// Uso: LANG=en_US.UTF-8 node app/e2e/library.mjs   (avvia da sé il server di sviluppo sulla porta 5198)
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 5198, URL = `http://localhost:${PORT}/`;

const server = spawn("npx", ["vite", "--port", String(PORT), "--strictPort", "--bypass-lock"], { cwd: app, stdio: "ignore", detached: true });
const stop = () => { try { process.kill(-server.pid); } catch { /* già chiuso */ } };
process.on("exit", stop);
async function up() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(URL)).ok) return; } catch { /* ancora in avvio */ }
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error("il server di sviluppo non risponde");
}

const item = (id, title, availability, extra = {}) => ({ id, key: `native:s${id}`, native: true, title, subtitle: "", artist: "Band", instruments: [], tracks: 2, estimatedBytes: null, availability, stale: false, updateAvailable: false, paths: availability === "remoteOnly" ? [] : [{ path: `/m/${title}.score`, role: "primary", missing: availability === "unavailable", modified: "clean" }], ...extra });
const ITEMS = [item(1, "Locale", "local"), item(2, "Lontano", "remoteOnly", { estimatedBytes: 1234 }), item(3, "Scaricato", "offline"), item(4, "Perso", "unavailable")];
const DUPS = [{ group: 9, composition: "s1", copies: [{ path: "/a/Locale.score", role: "unclassified", revision: "r1", modified: "clean", mtime: 1 }, { path: "/b/Locale.score", role: "unclassified", revision: "r2", modified: "modified", mtime: 2 }] }];

const problems = [];
const browser = await chromium.launch();
try {
  await up();
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, locale: "it-IT" });
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  await page.addInitScript(({ ITEMS, DUPS }) => {
    window.isTauri = true;
    window.__calls = [];
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 0,
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
      invoke: async (cmd, args) => {
        window.__calls.push([cmd, args]);
        if (cmd === "catalog_search") {
          // the first page holds only part of a big library: a word that is not on it is found by asking the catalog
          const text = args?.query?.text ?? "";
          if (text.toLowerCase().startsWith("zeb")) return { total: 1, items: [{ ...ITEMS[0], id: 99, key: "native:s99", title: "Zebra" }] };
          return { total: ITEMS.length + 1000, items: ITEMS };
        }
        if (cmd === "catalog_duplicates") return DUPS;
        if (cmd === "project_list") return { projects: [], unreadable: [] };
        if (cmd === "catalog_collections") return [];
        if (cmd === "recovery_pending") return [];
        return null;
      },
    };
  }, { ITEMS, DUPS });
  await page.goto(URL);
  await page.waitForFunction(() => window.sashimi?.cmd);

  // dalla ricerca dei comandi
  await page.keyboard.press("Control+k");
  await page.keyboard.type("libreria");
  await page.keyboard.press("Enter");
  await page.locator("dialog.library .lib-row").first().waitFor({ timeout: 5000 });

  // ogni riga espone lo stato come testo, nel nome accessibile e nel contenuto visibile
  const rows = await page.locator("dialog.library .lib-row").evaluateAll(els => els.map(e => ({ label: e.getAttribute("aria-label"), text: e.querySelector(".state")?.textContent ?? "" })));
  const want = [["Locale", "Locale"], ["Lontano", "Solo remoto"], ["Scaricato", "Offline"], ["Perso", "Non disponibile"]];
  if (rows.length !== 4) problems.push(`righe attese 4, trovate ${rows.length}`);
  want.forEach(([title, state], i) => {
    const r = rows[i];
    if (!r?.label?.includes(state) || !r.text.includes(state)) problems.push(`la riga «${title}» non dice «${state}»: ${JSON.stringify(r)}`);
  });
  if (!rows[1]?.text.includes("1,2 kB")) problems.push("la riga remota non mostra la dimensione stimata");
  if (!rows[1]?.label?.includes("1,2 kB")) problems.push("il nome accessibile della riga remota non porta la dimensione");

  // una parola che non è nella prima pagina si trova interrogando il catalogo, non filtrando quello che c'è
  await page.locator("#lib-q").fill("zeb");
  try { await page.locator(".lib-row", { hasText: "Zebra" }).waitFor({ timeout: 3000 }); } catch { problems.push("la ricerca non trova un brano fuori dalla prima pagina"); }
  await page.locator("#lib-q").fill("");
  try { await page.locator(".lib-row", { hasText: "Lontano" }).waitFor({ timeout: 3000 }); } catch { problems.push("svuotando la ricerca l'elenco non torna intero"); }

  // la tastiera arriva al pulsante delle copie duplicate e lo apre
  await page.locator("#lib-q").focus();
  await page.keyboard.press("Tab");
  const onDup = await page.evaluate(() => document.activeElement?.textContent ?? "");
  if (!onDup.includes("Copie duplicate")) problems.push(`Tab dalla ricerca non arriva a «Copie duplicate»: ${onDup}`);
  await page.keyboard.press("Enter");
  await page.locator("dialog.library-sub").waitFor({ timeout: 3000 });
  const labelled = await page.locator("dialog.library-sub").getAttribute("aria-labelledby");
  if (!labelled || !(await page.locator(`#${labelled}`).count())) problems.push("la finestra delle copie non ha un'etichetta per i lettori di schermo");
  // cinque esiti, nell'ordine, per ogni copia
  const options = await page.locator("dialog.library-sub select").first().locator("option").allTextContents();
  const order = ["Copia principale", "Replica di sola lettura", "Copia di riserva non indicizzata", "Nuova identità", "Confronta prima"];
  if (JSON.stringify(options) !== JSON.stringify(order)) problems.push(`esiti nell'ordine sbagliato: ${options}`);
  // il fuoco resta dentro la finestra anche dopo molti Tab
  for (let i = 0; i < 12; i++) await page.keyboard.press("Tab");
  const inside = await page.evaluate(() => !!document.activeElement?.closest("dialog.library-sub"));
  if (!inside) problems.push("il fuoco è uscito dalla finestra delle copie duplicate");

  // Esc chiude solo la finestra e il fuoco torna all'elenco
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("dialog.library-sub"));
  const back = await page.evaluate(() => document.activeElement?.classList.contains("lib-list") ?? false);
  if (!back) problems.push(`dopo Esc il fuoco non è sull'elenco: ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 80))}`);
  if (!(await page.locator("dialog.library[open]").count())) problems.push("Esc ha chiuso anche il pannello");

  // nulla è stato scansionato né eliminato senza una scelta
  const calls = await page.evaluate(() => window.__calls.map(c => c[0]));
  for (const bad of ["catalog_scan", "catalog_authorize_root", "catalog_execute_delete", "catalog_classify", "catalog_remove"]) if (calls.includes(bad)) problems.push(`chiamato ${bad} senza una scelta`);
  if (errors.length) problems.push(`errori di pagina: ${errors.join(" | ")}`);
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
console.log("ok: libreria");
