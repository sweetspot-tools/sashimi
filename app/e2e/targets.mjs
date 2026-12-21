// La finestra di scelta della destinazione: parte dalla consigliata, si usa da tastiera, Invio sceglie, Esc annulla.
// Uso: node app/e2e/targets.mjs   (avvia da sé il server di sviluppo sulla porta 5198)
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


const problems = [];
const browser = await chromium.launch();
try {
  await up();
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(URL);
  await page.waitForFunction(() => window.sashimi?.cmd);
  // la finestra si apre dal modulo, con tre destinazioni: una sperimentale
  await page.evaluate(async () => {
    const t = await import("/src/targets.ts");
    const opts = [
      { family: "gpx", version: "6", experimental: false, summary: { material: 4, approximated: 0 } },
      { family: "score", version: "1", experimental: false, summary: { material: 0, approximated: 0 } },
      { family: "gp5", version: "5.10", experimental: true, summary: { material: 1, approximated: 2 } },
    ];
    window.__answers = [];
    const lowLoss = [
      { family: "score", version: "1", experimental: false, summary: { material: 3, approximated: 0 } },
      { family: "gp5", version: "5.10", experimental: false, summary: { material: 1, approximated: 0 } },
      { family: "gpx", version: "6", experimental: false, summary: { material: 0, approximated: 1 } },
    ];
    const slow = async r => { await new Promise(res => setTimeout(res, r.family === "score" ? 400 : 0)); return `riepilogo ${r.family}`; };
    window.__ask2 = () => t.chooseTarget(t.orderTargets(lowLoss, { experimental: false }), slow).then(r => window.__answers.push(r ? `${r.family} ${r.version}` : null));
    window.__ask = () => t.chooseTarget(t.orderTargets(opts, { experimental: true }), async r => `riepilogo ${r.family}`).then(r => window.__answers.push(r ? `${r.family} ${r.version}` : null));
  });
  const options = () => page.locator("#dialog [role=option]");
  const selected = () => page.locator("#dialog [role=option][aria-selected=true]").textContent();

  await page.evaluate(() => { window.__ask(); });
  await page.waitForSelector("#dialog[open] [role=listbox]");
  const names = await options().evaluateAll(l => l.map(x => x.getAttribute("aria-label")));
  if (names.length !== 3) problems.push(`voci: ${names.length}`);
  if (!names[0].startsWith("score 1") || !names[0].includes("Consigliato")) problems.push(`la prima non è il nativo consigliato: ${names[0]}`);
  if (!names[1].includes("Sperimentale") || names[1].includes("Consigliato")) problems.push(`la sperimentale è marcata male: ${names[1]}`);
  if (!(await page.locator("#dialog [role=option]:focus").count())) problems.push("il fuoco non parte sulla voce selezionata");
  if (!(await selected())?.startsWith("score")) problems.push("non parte dalla consigliata");
  await page.waitForFunction(() => document.querySelector("#dialog .targetnote")?.textContent === "riepilogo score");

  // frecce: la selezione e il riepilogo seguono, il fuoco resta sulla voce
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  if (!(await selected())?.startsWith("gpx")) problems.push("la freccia giù non sposta la selezione");
  await page.waitForFunction(() => document.querySelector("#dialog .targetnote")?.textContent === "riepilogo gpx");
  if (!(await page.locator("#dialog [role=option]:focus").count())) problems.push("il fuoco si perde con le frecce");
  await page.keyboard.press("ArrowDown");
  if (!(await selected())?.startsWith("gpx")) problems.push("la selezione esce dall'elenco");
  await page.keyboard.press("Home");
  if (!(await selected())?.startsWith("score")) problems.push("Home non torna alla prima");

  // Invio sceglie la voce selezionata
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__answers.length === 1);
  if ((await page.evaluate(() => window.__answers[0])) !== "gpx 6") problems.push("Invio non sceglie la voce selezionata");

  // Esc annulla senza scegliere
  await page.evaluate(() => { window.__ask(); });
  await page.waitForSelector("#dialog[open] [role=listbox]");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => window.__answers.length === 2);
  if ((await page.evaluate(() => window.__answers[1])) !== null) problems.push("Esc ha scelto qualcosa");

  // il clic seleziona e Continua conferma
  await page.evaluate(() => { window.__ask(); });
  await page.waitForSelector("#dialog[open] [role=listbox]");
  await options().nth(1).click();
  if (!(await selected())?.startsWith("gp5")) problems.push("il clic non seleziona");
  await page.locator("#dialog [data-v=ok]").click();
  await page.waitForFunction(() => window.__answers.length === 3);
  if ((await page.evaluate(() => window.__answers[2])) !== "gp5 5.10") problems.push("Continua non conferma la selezione");

  // la consigliata non è la prima: la finestra parte da lei, e un riepilogo lento di una voce lasciata non copre quello della voce attuale
  await page.evaluate(() => { window.__ask2(); });
  await page.waitForSelector("#dialog[open] [role=listbox]");
  if (!(await selected())?.startsWith("gpx")) problems.push("non parte dalla consigliata quando non è la prima");
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowDown");
  await page.waitForFunction(() => document.querySelector("#dialog .targetnote")?.textContent === "riepilogo gp5");
  await page.waitForTimeout(600);
  if ((await page.locator("#dialog .targetnote").textContent()) !== "riepilogo gp5") problems.push("un riepilogo in ritardo copre quello della voce attuale");
  // Annulla non sceglie nulla, anche con una voce selezionata
  await page.locator("#dialog [data-v=cancel]").click();
  await page.waitForFunction(() => window.__answers.length === 4);
  if ((await page.evaluate(() => window.__answers[3])) !== null) problems.push("Annulla ha scelto qualcosa");

  if (errors.length) problems.push(`errori nella pagina: ${errors.join(" | ")}`);
} catch (e) {
  problems.push(String(e));
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error("FALLITO:\n- " + problems.join("\n- ")); process.exit(1); }
console.log("targets: ok");
