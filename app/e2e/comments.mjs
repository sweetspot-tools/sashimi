// I commenti nella scheda Revisione: si aggiunge, si risponde, si risolve e si riapre, si modifica, si elimina, e la discussione si cancella solo dopo
// aver letto che la verifica non si recupera. Annullare la musica non toglie i commenti.
// Uso: node app/e2e/comments.mjs   (avvia da sé il server di sviluppo sulla porta 5199)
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
  await page.click('[data-rv="sub"][data-sub="comments"]');

  const count = () => page.evaluate(() => window.sashimi.st.song.comments?.threads.length ?? 0);
  const ask = async (text) => { await page.fill('dialog input[name="text"]', text); await page.click('dialog button[type="submit"]'); };

  if (!(await page.locator('[data-rv="c-add"]').count())) problems.push("manca «Aggiungi un commento»");
  if (await page.locator('[data-rv="c-purge"]').count()) problems.push("senza commenti non si deve poter eliminare la discussione");

  await page.click('[data-rv="c-add"]');
  await ask("Questa battuta è troppo alta?");
  if ((await count()) !== 1) problems.push("il commento non è stato aggiunto");
  if (!(await page.locator(".rv-thread").textContent())?.includes("troppo alta")) problems.push("il commento non compare nell'elenco");
  if (!(await page.evaluate(() => window.sashimi.st.dirty))) problems.push("il brano non risulta da salvare dopo un commento");

  await page.click('[data-rv="c-reply"]');
  await ask("Sì, abbassiamola");
  if ((await page.locator(".rv-thread > ul > li").count()) !== 2) problems.push("la risposta non compare");

  await page.click('[data-rv="c-state"]');
  if ((await page.locator('.rv-thread[data-state="resolved"]').count()) !== 1) problems.push("la discussione non risulta risolta");
  if (!(await page.locator(".rv-audit").count())) problems.push("manca il registro della discussione dopo una risoluzione");
  await page.click('[data-rv="c-state"]');
  if ((await page.locator('.rv-thread[data-state="open"]').count()) !== 1) problems.push("la discussione non si riapre");

  await page.click('[data-rv="c-edit"] >> nth=0');
  await ask("Questa battuta è troppo acuta?");
  if (!(await page.locator(".rv-thread").textContent())?.includes("troppo acuta")) problems.push("la modifica non compare");
  await page.click(".rv-audit summary");
  if (!(await page.locator(".rv-audit").textContent())?.includes("troppo alta")) problems.push("il registro non conserva il testo di prima");

  // annullare la musica non toglie né rimette i commenti
  await page.evaluate(() => { const { S, st } = window.sashimi; S.edit("nota", () => { const b = st.song.tracks[0].bars.flatMap(c => c[0]).find(x => x.notes.length); b.notes[0].f += 1; }); S.undo(); });
  if ((await count()) !== 1) problems.push("annullare la musica ha toccato i commenti");

  await page.click('[data-rv="c-remove"] >> nth=0');
  await page.click("dialog [data-yes]");
  if (!(await page.locator(".rv-thread i").count())) problems.push("il commento eliminato non è segnato come eliminato");
  if ((await page.locator(".rv-thread > ul > li").count()) !== 2) problems.push("eliminare un commento ha tolto anche le risposte");

  await page.click('[data-rv="c-purge"]');
  const warning = (await page.locator("dialog").textContent()) ?? "";
  if (!/cannot be brought back|non si recupera/.test(warning)) problems.push(`la richiesta di conferma non spiega la perdita del registro: ${warning.slice(0, 200)}`);
  if ((await count()) !== 1) problems.push("la discussione si è cancellata prima della conferma");
  await page.screenshot({ path: "/tmp/sashimi-comments.png" });
  await page.click("dialog [data-yes]");
  if ((await count()) !== 0) problems.push("la discussione non è stata cancellata dopo la conferma");
  if (await page.locator(".rv-audit").count()) problems.push("dopo la cancellazione il registro è ancora lì");

  if (errors.length) problems.push(`errori di pagina: ${errors.join(" | ")}`);
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error(problems.map(p => `- ${p}`).join("\n")); process.exit(1); }
console.log("commenti: aggiunti, risolti, modificati, eliminati, e la discussione si cancella solo dopo la conferma");
