// La cronologia nel file: nel browser si può attivare, si legge a chi arriva con il file e che cosa succede, e il pannello mostra che la cronologia è conservata.
// La scrittura nel file è del core (Tauri): qui si prova solo l'interfaccia. Uso: node app/e2e/history.mjs   (avvia da sé il server di sviluppo sulla porta 5199)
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
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(URL);
  await page.waitForFunction(() => window.sashimi?.history?.docHistory().log.list().length === 1);
  await page.click('[data-tab="review"]');
  await page.click('[data-rv="sub"][data-sub="history"]');
  const versioned = () => page.evaluate(() => window.sashimi.history.docHistory().versioned);

  if (!(await page.locator('[data-rv="versioning-on"]').count())) problems.push("manca «Conserva la cronologia»");
  if (await versioned()) problems.push("il documento risulta con cronologia prima che l'utente la attivi");

  await page.click('[data-rv="versioning-on"]');
  const warning = (await page.locator("dialog").textContent()) ?? "";
  if (!/e-mail/i.test(warning) || !/(receives the file|riceve il file)/.test(warning)) problems.push(`la conferma non spiega che cosa si salva e chi lo riceve: ${warning.slice(0, 200)}`);
  if (await versioned()) problems.push("la cronologia si è attivata prima della conferma");
  await page.screenshot({ path: "/tmp/sashimi-history.png" });
  await page.click("dialog [data-yes]");

  if (!(await versioned())) problems.push("la cronologia non si è attivata dopo la conferma");
  if (await page.locator('[data-rv="versioning-on"]').count()) problems.push("l'offerta resta dopo l'attivazione");
  const note = (await page.locator(".rv-actions + .note, .note").allTextContents()).join(" ");
  if (!/kept in the file|conservata nel file/.test(note)) problems.push(`manca la nota che la cronologia è nel file: ${note.slice(0, 200)}`);

  if (errors.length) problems.push(`errori di pagina: ${errors.join(" | ")}`);
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error(problems.map(p => `- ${p}`).join("\n")); process.exit(1); }
console.log("cronologia: l'offerta si conferma prima di attivarsi, poi il pannello dice che è nel file");
