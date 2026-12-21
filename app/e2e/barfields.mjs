// I campi di battuta nuovi si scrivono dai comandi e la corsia del tempo li mostra: rampa con la freccia, unità col suo segno, il levare e il segnaposto restano.
// Uso: node app/e2e/barfields.mjs   (avvia da sé il server di sviluppo sulla porta 5195)
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 5195, URL = `http://localhost:${PORT}/`;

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
  await page.evaluate(() => { const { prefs, S } = window.sashimi; prefs.lanesOpen = ["tempo"]; S.refresh(true); });
  const answer = async (id, bar, values) => {
    await page.evaluate(([id, bar]) => { const { st, S } = window.sashimi; st.cur = { track: 0, bar, voice: 0, beat: 0, s: 5 }; st.anchor = null; S.refresh(); window.sashimi.cmd(id).run(); }, [id, bar]);
    await page.waitForSelector("dialog[open] form");
    for (const [k, v] of Object.entries(values)) {
      const el = page.locator(`dialog[open] [name=${k}]`);
      if ((await el.evaluate(n => n.tagName)) === "SELECT") await el.selectOption(v); else await el.fill(v);
    }
    await page.locator("dialog[open] button[type=submit]").click();
  };
  const lane = () => page.locator("#overview .ovtempo").allInnerTexts();

  await answer("tempo", 0, { t: "90", u: "8" });
  await page.waitForFunction(() => /♪ = 90/.test(document.getElementById("ltempo").textContent));
  await answer("tempoRamp", 2, { to: "4", bpm: "120" });
  await page.waitForFunction(() => [...document.querySelectorAll("#overview .ovtempo")].some(e => /→ 120/.test(e.textContent)));
  const texts = await lane();
  if (!texts.some(x => /♪ = 90 → 105/.test(x)) || !texts.some(x => /♪ = 105 → 120/.test(x))) problems.push(`la corsia non mostra le rampe nell'unità: ${JSON.stringify(texts)}`);
  if (!texts.some(x => /♪ = 120/.test(x))) problems.push(`dopo la rampa il tempo resta quello d'arrivo: ${JSON.stringify(texts)}`);

  await answer("marker", 3, { name: "Solo", end: "5" });
  await page.evaluate(() => { const { st, S } = window.sashimi; st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 }; S.refresh(); window.sashimi.cmd("pickup").run(); });
  const fields = await page.evaluate(() => { const b = window.sashimi.st.song.bars; return { marker: b[3].marker, end: b[3].markerEnd, pickup: b[0].pickup, tempo: b[0].tempo, unit: b[0].tempoUnit }; });
  if (fields.marker !== "Solo" || fields.end !== 4 || fields.pickup !== true || fields.tempo !== 90 || fields.unit?.d !== 8) problems.push(`campi scritti: ${JSON.stringify(fields)}`);

  // il clic su un tratto con rampa apre la finestra della rampa, con la battuta finale
  await page.locator("#overview .ovtempo", { hasText: "→" }).first().click();
  await page.waitForSelector("dialog[open] form");
  const names = await page.locator("dialog[open] [name]").evaluateAll(els => els.map(e => e.name));
  if (names.join() !== "to,bpm") problems.push(`il clic sulla rampa non apre la finestra della rampa: ${names}`);
  await page.keyboard.press("Escape");

  // un rifiuto dice perché e non scrive
  await page.evaluate(() => { const { st, S } = window.sashimi; st.cur = { track: 0, bar: 1, voice: 0, beat: 0, s: 5 }; S.refresh(); window.sashimi.cmd("pickup").run(); });
  const hint = await page.locator("#statusline").innerText();
  if (!/first bar of the piece or of a section|prima battuta del brano/.test(hint)) problems.push(`il rifiuto del levare non dice perché: «${hint}»`);
  if (await page.evaluate(() => window.sashimi.st.song.bars[1].pickup)) problems.push("il levare è stato scritto a metà sezione");

  // annulla toglie l'ultima cosa scritta e il resto resta
  await page.evaluate(() => window.sashimi.cmd("undo").run());
  if (errors.length) problems.push(`errori di pagina: ${errors.join(" | ")}`);
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error(problems.map(p => `- ${p}`).join("\n")); process.exit(1); }
console.log("campi di battuta: unità, rampa, segnaposto e levare si scrivono, la corsia li mostra, un rifiuto spiega perché");
