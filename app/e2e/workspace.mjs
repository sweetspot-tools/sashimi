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
  if (errors.length) problems.push(`errori nella pagina: ${errors.join("; ")}`);
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
console.log("posto di lavoro: il profilo non muove nulla e il cursore segue la musica solo su richiesta");
