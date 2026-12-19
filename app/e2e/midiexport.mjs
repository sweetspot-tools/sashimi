// L'esportazione MIDI nel browser: il comando c'è, chiede il tratto, e dice che il file si scrive solo nell'applicazione (non resta muto).
// Uso: node app/e2e/midiexport.mjs   (avvia da sé il server di sviluppo sulla porta 5198)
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
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(URL);
  await page.waitForFunction(() => window.sashimi?.cmd);

  if (await page.evaluate(() => window.sashimi.cmd("midi").soon)) problems.push("«Esporta MIDI» è ancora segnato come non disponibile");
  await page.evaluate(() => window.sashimi.cmd("midi").run());
  const names = await page.locator("dialog[open] input").evaluateAll(els => els.map(e => e.name));
  if (names.join() !== "from,to,pct") problems.push(`il modulo non chiede tratto e umanizzazione: ${names.join()}`);
  if ((await page.locator('dialog[open] input[name="pct"]').inputValue()) !== "0") problems.push("l'umanizzazione non parte da zero");
  await page.click("dialog[open] button.primary");
  await page.waitForFunction(() => /app/.test(document.getElementById("statusline")?.textContent ?? ""));
  const line = (await page.locator("#statusline").textContent()) ?? "";
  if (!/(works in the app|funziona nell'applicazione)/.test(line)) problems.push(`nel browser non si dice che serve l'applicazione: ${line.slice(0, 200)}`);

  await page.evaluate(() => window.sashimi.cmd("tempoMap").run());
  await page.waitForFunction(() => /(works in the app|funziona nell'applicazione)/.test(document.getElementById("statusline")?.textContent ?? ""));

  if (errors.length) problems.push(`errori di pagina: ${errors.join(" | ")}`);
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error(problems.map(p => `- ${p}`).join("\n")); process.exit(1); }
console.log("esportazione MIDI: il modulo chiede tratto e umanizzazione, il browser dice che il file si scrive nell'app");
