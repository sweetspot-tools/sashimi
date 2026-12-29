// Scrivere dal manico del pannello: un tasto nuovo su un'altra corda si aggiunge, lo stesso tasto toglie la nota, il cursore non si muove,
// Ctrl+Z riporta le due note. La tastiera mostra le posizioni di un'altezza con il tasto destro.
// Uso: node app/e2e/harmony-insert.mjs   (avvia da sé il server di sviluppo sulla porta 5196)
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 5196, URL = `http://localhost:${PORT}/`;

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
  // battuta 2 della chitarra ritmica, primo movimento, vuoto per questa prova
  await page.evaluate(() => {
    const { st, S, prefs } = window.sashimi;
    st.song.tracks[0].bars[1][0][0].notes = [];
    st.cur = { track: 0, bar: 1, voice: 0, beat: 0, s: 5 }; st.anchor = null;
    prefs.guide = { ...prefs.guide, open: true, view: "fretboard" }; prefs.entryStep = "next";
    S.refresh(true);
  });
  const state = () => page.evaluate(() => { const { st } = window.sashimi; return { notes: st.song.tracks[0].bars[1][0][0].notes.map(n => `${n.s}/${n.f}`), beat: st.cur.beat, bar: st.cur.bar, undo: st.undo.length }; });
  const hit = (s, f) => page.locator(`#guide [data-s="${s}"][data-f="${f}"]`).click({ force: true });
  const before = await state();

  await hit(5, 0);
  await hit(4, 2);
  const two = await state();
  if (two.notes.join() !== "5/0,4/2" && two.notes.join() !== "4/2,5/0") problems.push(`due corde non fanno due note: ${two.notes}`);
  if (two.beat !== 0 || two.bar !== 1) problems.push(`il cursore si è mosso: battuta ${two.bar}, movimento ${two.beat}`);

  await hit(4, 2);
  const one = await state();
  if (one.notes.join() !== "5/0") problems.push(`lo stesso tasto non toglie solo quella nota: ${one.notes}`);
  if (one.beat !== 0) problems.push(`togliere una nota ha mosso il cursore: ${one.beat}`);

  await page.evaluate(() => window.sashimi.cmd("undo").run());
  const back = await state();
  if (back.notes.length !== 2) problems.push(`annulla non riporta le due note: ${back.notes}`);
  if (back.undo !== two.undo) problems.push(`annulla ha tolto più di un passo: ${back.undo} contro ${two.undo}`);

  // tastiera: il tasto destro su un do elenca le posizioni, il clic su una la scrive senza muovere il cursore
  await page.evaluate(() => { const { st, S, prefs } = window.sashimi; st.song.tracks[0].bars[1][0][0].notes = []; prefs.guide = { ...prefs.guide, open: true, view: "keyboard" }; st.cur = { track: 0, bar: 1, voice: 0, beat: 0, s: 5 }; S.refresh(true); });
  await page.locator('#guide [data-midi="64"]').first().click({ button: "right", force: true });
  const alts = await page.locator("#guide .alts button").count();
  if (alts < 2) problems.push(`l'elenco delle posizioni non compare: ${alts} pulsanti`);
  else {
    const label = await page.locator("#guide .alts button").first().innerText();
    await page.locator("#guide .alts button").first().click();
    const after = await state();
    if (after.notes.length !== 1) problems.push(`la posizione scelta non scrive una nota: ${after.notes}`);
    if (after.beat !== 0) problems.push(`scegliere una posizione ha mosso il cursore (${label})`);
    if (await page.locator("#guide .alts").count()) problems.push("l'elenco resta aperto dopo la scelta");
  }
  void before;
  if (errors.length) problems.push(`errori di pagina: ${errors.join(" | ")}`);
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error(problems.map(p => `- ${p}`).join("\n")); process.exit(1); }
console.log("manico: aggiunge, toglie col tasto attivo, cursore fermo, annulla in un passo; tastiera: elenco delle posizioni");
