// Il posto di lavoro: cambiare profilo non muove cursore, selezione né vista, fermare la musica non sposta il cursore di scrittura,
// e solo "Porta il cursore dove suona la musica" lo sposta. Uso: node app/e2e/workspace.mjs   (avvia da sé il server di sviluppo sulla porta 5200)
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 5200, URL = `http://localhost:${PORT}/`;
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
  const state = () => page.evaluate(() => { const { st, prefs } = window.sashimi; return { cur: { ...st.cur }, anchor: st.anchor && { ...st.anchor }, zoom: prefs.zoom, view: prefs.view, tab: prefs.tab, profile: prefs.profile, sidebarOpen: prefs.sidebarOpen, undo: st.undo.length, author: prefs.author.name }; });

  await page.evaluate(() => { const { S, st, prefs } = window.sashimi; S.goTo(0, 2); st.anchor = { track: 0, bar: 1, voice: 0, beat: 0, s: 0 }; prefs.zoom = 130; prefs.view = "score"; prefs.tab = "review"; });
  const before = await state();
  for (const id of ["profTop", "profSide"]) {
    await page.evaluate(i => window.sashimi.cmd(i).run(), id);
    const now = await state();
    const want = id === "profTop" ? "horizontal" : "sidebar";
    if (now.profile !== want || now.sidebarOpen !== (want === "sidebar")) problems.push(`${id}: profilo o barra laterale sbagliati (${now.profile}, ${now.sidebarOpen})`);
    for (const k of ["cur", "anchor", "zoom", "view", "tab", "undo", "author"]) if (JSON.stringify(now[k]) !== JSON.stringify(before[k])) problems.push(`${id}: ${k} è cambiato da ${JSON.stringify(before[k])} a ${JSON.stringify(now[k])}`);
  }

  // la musica suona su un'altra battuta: fermarla non sposta il cursore
  await page.evaluate(() => { window.sashimi.st.play = { bar: 1, tick: 0 }; });
  await page.evaluate(() => window.sashimi.player.onStop());
  if ((await state()).cur.bar !== before.cur.bar) problems.push("fermare la musica ha spostato il cursore di scrittura");
  // senza musica in corso il comando non è disponibile
  if (!(await page.evaluate(() => window.sashimi.cmd("cursorToPlayback").off?.()))) problems.push("cursorToPlayback è disponibile senza musica in corso");
  await page.evaluate(() => { window.sashimi.st.play = { bar: 1, tick: 0 }; window.sashimi.cmd("cursorToPlayback").run(); });
  const moved = await state();
  if (moved.cur.bar !== 1 || moved.anchor !== null) problems.push(`cursorToPlayback: cursore ${JSON.stringify(moved.cur)}, selezione ${JSON.stringify(moved.anchor)}`);
  // che cosa si vede di una traccia è personale: il comando scrive nelle preferenze e il documento non cambia
  const shown = await page.evaluate(() => {
    const { st, prefs, cmd } = window.sashimi, t = st.song.tracks[0], doc = t.show, undo = st.undo.length;
    cmd("showTab").run();
    return { id: t.id, doc, docAfter: t.show, choice: prefs.trackShow[t.id], undoSame: st.undo.length === undo, dirty: st.dirty, on: cmd("showTab").on() };
  });
  if (shown.choice !== "tab" || !shown.on) problems.push(`showTab non scrive la scelta personale: ${JSON.stringify(shown)}`);
  if (shown.docAfter !== shown.doc || !shown.undoSame || shown.dirty) problems.push(`showTab ha cambiato il documento: ${JSON.stringify(shown)}`);

  // un segno di velocità vicino al cursore non cambia la scheda aperta: mette solo un punto sulla scheda Composizione
  await page.evaluate(() => { const { S, st, prefs } = window.sashimi; st.anchor = null; S.goTo(0, 0); prefs.profile = "sidebar"; prefs.sidebarOpen = true; prefs.tab = "track"; prefs.tabHidden = []; prefs.tabOrder = []; S.edit("test", () => { st.song.bars[0].tempo = 100; }); });
  const tabs = () => page.evaluate(() => ({ active: document.querySelector("#sidebar [role=tab][aria-selected=true]")?.dataset.tab, hinted: [...document.querySelectorAll("#sidebar .tabs [role=tab].hint")].map(b => b.dataset.tab), all: [...document.querySelectorAll("#sidebar .tabs [role=tab]")].map(b => b.dataset.tab), pane: !!document.querySelector("#sidebar .body .pane") }));
  let tb = await tabs();
  if (tb.active !== "track" || !tb.hinted.includes("composition") || tb.hinted.includes("track")) problems.push(`schede con un tempo vicino: ${JSON.stringify(tb)}`);
  if (tb.all.join() !== "notation,track,composition,review") problems.push(`ordine delle schede: ${tb.all}`);
  await page.evaluate(() => window.sashimi.cmd("showProperties").run());
  tb = await tabs();
  if (tb.active !== "composition") problems.push(`showProperties non apre Composizione: ${JSON.stringify(tb)}`);
  // la scheda Traccia mostra i modi di vedere la traccia
  await page.click("#sidebar [data-tab=track]");
  if (!(await page.locator("#sidebar [data-cmd=showTab]").count())) problems.push("la scheda Traccia non ha i pulsanti di visualizzazione");
  // spostare e nascondere le schede
  await page.evaluate(() => { const { prefs, S } = window.sashimi; prefs.tabOrder = ["review", "track", "composition", "notation"]; prefs.tabHidden = ["track"]; S.refresh(); });
  tb = await tabs();
  if (tb.all.join() !== "review,composition,notation") problems.push(`schede con ordine scelto e una nascosta: ${tb.all}`);
  await page.evaluate(() => { const { prefs, S } = window.sashimi; prefs.tabOrder = []; prefs.tabHidden = []; prefs.tab = "track"; S.refresh(); });
  // una scorciatoia cambiata si usa subito e si ripristina
  await page.evaluate(() => window.sashimi.cmd("shortcuts").run());
  await page.click("[data-rebind=search]");
  await page.keyboard.press("Control+Shift+KeyP");
  const key = await page.evaluate(() => window.sashimi.cmd("search").key);
  if (key !== "Ctrl+Shift+p") problems.push(`scorciatoia non cambiata: ${key}`);
  await page.click("[data-keys-reset]");
  if ((await page.evaluate(() => window.sashimi.cmd("search").key)) !== "Ctrl+k") problems.push("le scorciatoie non tornano quelle di partenza");
  await page.keyboard.press("Escape");
  if (errors.length) problems.push(`errori nella pagina: ${errors.join("; ")}`);
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
console.log("posto di lavoro: il profilo non muove nulla e il cursore segue la musica solo su richiesta");
