// L'indicatore di apertura: compare solo se l'apertura dura, si può annullare con un pulsante e sparisce a fine lavoro.
// Uso: node app/e2e/openprogress.mjs   (avvia da sé il server di sviluppo sulla porta 5199)
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 5199, URL = `http://localhost:${PORT}/`;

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
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, locale: "it-IT" });
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(URL);
  await page.waitForFunction(() => window.sashimi?.cmd);
  await page.evaluate(async () => {
    const p = await import("/src/progress.ts");
    window.__events = [];
    window.__release = null;
    window.__run = (delay) => {
      const work = new Promise((res, rej) => { window.__release = { res, rej }; });
      return p.withProgress("Apertura in corso…", work, () => window.__events.push("cancel"), { delay }).then(v => window.__events.push(`done ${v}`), e => window.__events.push(`failed ${e}`));
    };
  });
  const bar = () => page.locator("#open-progress");

  // senza ritardo dichiarato, un lavoro di 100 ms non mostra nulla e uno di 600 ms sì
  await page.evaluate(async () => {
    const p = await import("/src/progress.ts");
    window.__brief = p.withProgress("x", new Promise(r => setTimeout(r, 100)), () => {});
    window.__long = p.withProgress("x", new Promise(r => setTimeout(r, 900)), () => {});
  });
  await page.waitForTimeout(180);
  if (await bar().count()) problems.push("l'indicatore compare prima del ritardo di partenza");
  await bar().waitFor({ timeout: 2000 });
  await page.evaluate(() => window.__long);
  if (await bar().count()) problems.push("l'indicatore resta dopo un lavoro lungo");

  // un lavoro rapido non fa comparire nulla
  await page.evaluate(() => { window.__run(300); });
  await page.evaluate(() => window.__release.res("rapido"));
  await page.waitForFunction(() => window.__events.includes("done rapido"));
  await page.waitForTimeout(450);
  if (await bar().count()) problems.push("l'indicatore compare per un lavoro rapido");

  // un lavoro lungo mostra l'indicatore, con ruolo e pulsante
  await page.evaluate(() => { window.__events.length = 0; window.__run(50); });
  await bar().waitFor({ timeout: 2000 });
  if ((await bar().getAttribute("role")) !== "status") problems.push("manca role=status");
  if (!(await bar().textContent()).includes("Apertura in corso")) problems.push("manca il testo");
  const btn = bar().locator("button");
  if ((await btn.textContent()).trim() !== "Annulla") problems.push(`testo del pulsante: ${await btn.textContent()}`);

  // da tastiera: il pulsante si raggiunge e Invio annulla, una volta sola
  await btn.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  const cancels = await page.evaluate(() => window.__events.filter(e => e === "cancel").length);
  if (cancels !== 1) problems.push(`annullamenti: ${cancels}`);
  if (!(await btn.isDisabled())) problems.push("il pulsante resta attivo dopo l'annullamento");
  if (!(await bar().textContent()).includes("Annullamento")) problems.push("il testo non dice che si sta annullando");

  // l'indicatore sparisce quando il lavoro finisce, anche con errore
  await page.evaluate(() => window.__release.rej("Annullato."));
  await page.waitForFunction(() => window.__events.some(e => e.startsWith("failed")));
  if (await bar().count()) problems.push("l'indicatore resta dopo la fine");
  if (!(await page.evaluate(() => window.__events.find(e => e.startsWith("failed")))).includes("Annullato.")) problems.push("l'errore non arriva a chi aspetta");

  // un secondo lavoro dopo il primo funziona da capo
  await page.evaluate(() => { window.__events.length = 0; window.__run(20); });
  await bar().waitFor({ timeout: 2000 });
  await bar().locator("button").click();
  await page.evaluate(() => window.__release.res("x"));
  await page.waitForFunction(() => window.__events.includes("done x"));
  if (await bar().count()) problems.push("indicatore residuo dopo il secondo lavoro");
  if (errors.length) problems.push(`errori della pagina: ${errors.join("; ")}`);
} catch (e) {
  problems.push(String(e));
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error("FALLITO:\n- " + problems.join("\n- ")); process.exit(1); }
console.log("apertura con indicatore: ok");
