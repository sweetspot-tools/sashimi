// L'assistente: spento senza connessione, finestra di richiesta raggiungibile da tastiera, revisione che applica un solo passo annullabile.
// Uso: node app/e2e/assist.mjs   (avvia da sé il server di sviluppo sulla porta 5198)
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
const check = (ok, what) => { if (!ok) problems.push(what); };
const browser = await chromium.launch();
try {
  await up();
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  const requests = [];
  page.on("request", r => { if (!r.url().startsWith(URL) && !r.url().startsWith("data:")) requests.push(r.url()); });
  await page.goto(URL);
  await page.waitForSelector("#score-scroll");
  await page.focus("#score-scroll");

  // senza connessione il comando non fa nulla e non apre finestre
  await page.keyboard.press("Control+Shift+I");
  check(await page.locator("dialog[open]").count() === 0, "senza connessione Ctrl+Shift+i non apre nulla");
  check(await page.evaluate(() => window.sashimi.commands.some(c => c.id === "ai" && c.soon)), "il comando spiega perché è spento");

  // con una connessione si apre la finestra, con la selezione già scelta
  await page.evaluate(() => localStorage.setItem("sashimi.assist.config", JSON.stringify({ version: 1, connectors: [{ id: "main", kind: "local", label: "Modello locale", baseUrl: "http://localhost:11434", model: "m" }], presets: [] })));
  await page.reload();
  await page.waitForSelector("#score-scroll");
  await page.focus("#score-scroll");
  for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Control+Shift+I");
  await page.waitForSelector("dialog.ai-profile[open]", { timeout: 5000 }).catch(() => problems.push("il primo passo del profilo non si offre"));
  await page.click("dialog.ai-profile [data-skip]");
  await page.waitForSelector("dialog.ai-composer[open]", { timeout: 5000 }).catch(() => problems.push("la finestra dell'assistente non si apre"));
  const summary = await page.locator("#ai-summary").innerText().catch(() => "");
  check(/Selezione/.test(summary), `con una selezione il riepilogo dice Selezione: ${summary.replace(/\n/g, " | ")}`);
  check(/Destinazione/.test(summary), "il riepilogo mostra la destinazione");
  check(/Profilo: nessuno scritto/.test(summary), "un profilo saltato non risulta incluso");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  check(await page.evaluate(() => document.activeElement?.id === "score-scroll"), "Esc riporta il fuoco sulla partitura");
  check(requests.length === 0, `nessuna richiesta di rete senza Invia: ${requests.join(", ")}`);

  // revisione: una coppia traccia più note si applica in un passo e si annulla
  await page.evaluate(() => { window.sashimi.st.anchor = null; window.sashimi.st.cur.bar = 0; });
  const before = await page.evaluate(() => window.sashimi.st.song.tracks.length);
  const out = await page.evaluate(async () => {
    const id = "T1", q = p => ({ d: 4, pitches: [p] }), bar = [q(40), q(40), q(40), q(40)];
    return await window.__aiFixture.review([
      { name: "Basso", ops: [{ op: "addTrack", id: "b", kind: "bass", name: "Basso" }, { op: "setBars", track: "b", from: 0, to: 1, bars: [bar, bar] }] },
      { name: "Fuori", ops: [{ op: "setBars", track: id, from: 6, to: 6, bars: [bar] }] },
    ]);
  });
  check(out.previews === 1, `una sola proposta resta applicabile: ${JSON.stringify(out)}`);
  check(out.diagnostics.some(d => d.code === "scope"), `l'operazione fuori ambito è diagnosticata: ${JSON.stringify(out.diagnostics)}`);
  await page.waitForSelector("dialog.ai-review[open]", { timeout: 5000 }).catch(() => problems.push("la revisione non si apre"));
  check(await page.locator("dialog.ai-review [data-apply]").isEnabled(), "Applica è attivo per la coppia traccia più note");
  await page.click("dialog.ai-review [data-alt]");
  check(/traccia nuova/.test(await page.locator("dialog.ai-review [role=alert]").innerText().catch(() => "")), "una traccia nuova non entra in un'alternativa e lo dice");
  check(await page.evaluate(() => window.sashimi.st.song.tracks.length) === before, "prima di Applica il brano non cambia");
  await page.click("dialog.ai-review [data-apply]");
  await page.waitForTimeout(150);
  check(await page.evaluate(() => window.sashimi.st.song.tracks.length) === before + 1, "Applica aggiunge la traccia");
  await page.focus("#score-scroll");
  await page.keyboard.press("Control+z");
  check(await page.evaluate(() => window.sashimi.st.song.tracks.length) === before, "Ctrl+z toglie la traccia in un solo passo");
  // revisione dell'intero brano: una sezione si sposta in un solo passo annullabile, e un'operazione non supportata resta una nota
  await page.evaluate(() => {
    const s = window.sashimi.st.song;
    s.bars.forEach(b => { delete b.section; delete b.link; });
    s.bars[0].section = "A"; s.bars[2].section = "B"; s.bars[4].section = "C";
  });
  const order = () => page.evaluate(() => window.sashimi.st.song.bars.map(b => b.section).filter(Boolean).join(""));
  const was = await order();
  const whole = await page.evaluate(() => window.__aiFixture.review([{ name: "C prima", explanation: "Aprirei con il finale", ops: [{ op: "splitSection", at: 1 }, { op: "moveSection", from: 2, to: 0 }] }], "wholeSong"));
  check(whole.previews === 1 && whole.diagnostics.some(d => d.code === "dependency"), `la mossa vale e l'operazione ignota è una nota: ${JSON.stringify(whole)}`);
  await page.waitForSelector("dialog.ai-review[open]", { timeout: 5000 }).catch(() => problems.push("la revisione dell'intero brano non si apre"));
  await page.click("dialog.ai-review [data-apply]");
  await page.waitForTimeout(150);
  check((await order()) === "CAB" && was === "ABC", `la sezione C passa in testa: ${was} poi ${await order()}`);
  await page.focus("#score-scroll");
  await page.keyboard.press("Control+z");
  check((await order()) === "ABC", "Ctrl+z rimette le sezioni com'erano");
  if (errors.length) problems.push(`errori nella pagina: ${errors.join("; ")}`);
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error(problems.map(p => `- ${p}`).join("\n")); process.exit(1); }
console.log("assist: ok");
