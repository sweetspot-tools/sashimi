// Controllo di raggiungibilità da tastiera: ogni comando di modifica ha un tasto o si trova con Ctrl+K,
// nessun tasto è condiviso da due comandi e Esc da ogni finestra riporta il fuoco sulla partitura.
// Uso: node app/e2e/keyboard.mjs   (avvia da sé il server di sviluppo sulla porta 5198)
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 5198, URL = `http://localhost:${PORT}/`;

export const REQUIRED = ["delNote", "clearBeat", "clearSelection", "clearMeasure", "delBeat", "delBar", "insBar", "pasteBlock", "duplicateMeasures",
  "selExpand", "selReduce", "selStructural", "paste", "copy", "cut", "copyAll", "dupSection", "varSection", "detachSection", "delSection",
  "swapSection", "freeze", "unfreeze", "editHere", "entryStep",
  "exp-new", "exp-next", "exp-prev", "exp-open", "exp-select", "exp-consolidate", "exp-originals", "exp-extend", "exp-apply",
  "tempoRamp", "pickup", "marker"];

// in un gruppo a parte: npx lascia vivo il processo di vite se si uccide solo lui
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

const problems = [];
const browser = await chromium.launch();
try {
  await up();
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(URL);
  await page.waitForFunction(() => window.sashimi?.cmd);
  await page.locator("#score-scroll").focus();

  const list = await page.evaluate(() => window.sashimi.commands.map(c => ({ id: c.id, label: c.label, key: c.key ?? null })));
  const byId = new Map(list.map(c => [c.id, c]));

  for (const id of REQUIRED) {
    const c = byId.get(id);
    if (!c) { problems.push(`${id}: il comando non esiste`); continue; }
    if (c.key) continue;
    await page.keyboard.press("Control+k");
    await page.locator("dialog.search input").fill(c.label);
    const first = (await page.locator("dialog.search li.sel span").first().textContent().catch(() => null)) ?? "";
    await page.keyboard.press("Escape");
    if (first !== c.label) problems.push(`${id}: né un tasto né una voce in Ctrl+K con «${c.label}» (prima voce: «${first}»)`);
  }

  const seen = new Map();
  for (const c of list) {
    if (!c.key) continue;
    const k = c.key.toLowerCase();
    if (seen.has(k)) problems.push(`il tasto ${c.key} è di ${seen.get(k)} e di ${c.id}`);
    else seen.set(k, c.id);
  }

  const dialogs = [["Ctrl+k", "ricerca"], ["Ctrl+Shift+m", "montaggio"], ["Ctrl+Shift+t", "impostazioni traccia"]];
  for (const [key, name] of dialogs) {
    await page.locator("#score-scroll").focus();
    await page.keyboard.press(key.replace("Ctrl", "Control"));
    await page.waitForTimeout(150);
    if (!(await page.locator("dialog[open]").count())) { problems.push(`${name}: la finestra non si apre con ${key}`); continue; }
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    if (await page.evaluate(() => document.activeElement?.id) !== "score-scroll") problems.push(`${name}: Esc non riporta il fuoco sulla partitura`);
  }
  // le finestre di modulo: Esc riporta il fuoco sulla partitura, anche per il tempo con la sua unità, la rampa e il segnaposto
  for (const id of ["mkSection", "tempo", "tempoRamp", "marker"]) {
    await page.locator("#score-scroll").focus();
    await page.evaluate(id => window.sashimi.cmd(id).run(), id);
    await page.waitForTimeout(150);
    if (!(await page.locator("dialog[open]").count())) { problems.push(`modulo: ${id} non si apre`); continue; }
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    if (await page.evaluate(() => document.activeElement?.id) !== "score-scroll") problems.push(`modulo: con ${id} Esc non riporta il fuoco sulla partitura`);
  }
  if (errors.length) problems.push(`errori nella pagina: ${errors.join("; ")}`);
} finally {
  await browser.close();
  stop();
}

if (problems.length) { console.error(`FAIL\n- ${problems.join("\n- ")}`); process.exit(1); }
console.log(`OK ${REQUIRED.length} commands`);
process.exit(0);
