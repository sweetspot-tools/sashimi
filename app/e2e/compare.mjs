// Il confronto con l'ultimo salvataggio: segni con glifo e parola, disposizione affiancata, sola lettura.
// Uso: node app/e2e/compare.mjs   (avvia da sé il server di sviluppo sulla porta 5199; schermate in /tmp/sashimi-compare-*.png)   (avvia da sé il server di sviluppo sulla porta 5199)
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 5199, URL = `http://localhost:${PORT}/`;

// in un gruppo a parte: npx lascia vivo il processo di vite se si uccide solo lui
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

  // la battuta 2 cambia di un tasto
  const changed = await page.evaluate(() => {
    const { S, st } = window.sashimi;
    const beat = st.song.tracks[0].bars[1][0].find(b => b.notes.length);
    if (!beat) return false;
    S.edit("Prova", () => { const x = st.song.tracks[0].bars[1][0].find(b => b.notes.length); x.notes[0].f += 2; });
    return true;
  });
  if (!changed) problems.push("nessuna nota nella battuta 2 del brano di prova");
  const before = await page.evaluate(() => { const { st } = window.sashimi; return { dirty: st.dirty, undo: st.undo.length, redo: st.redo.length, json: JSON.stringify(st.song) }; });
  if (!before.dirty) problems.push("la modifica non rende il brano modificato");

  await page.click('[data-tab="review"]');
  await page.click("[data-compare]");
  const dlg = page.locator("dialog.compare");
  await dlg.waitFor({ state: "visible", timeout: 3000 }).catch(() => problems.push("la finestra del confronto non si apre"));

  const mark = dlg.locator('[data-mark="~"]').first();
  if (!(await mark.count())) problems.push("manca un elemento [data-mark=\"~\"]");
  else if (!/changed/.test(await mark.textContent())) problems.push(`il segno ~ non porta la parola: «${await mark.textContent()}»`);
  if (await dlg.locator(".cmp-pane").count() !== 1) problems.push("una modifica di nota deve aprirsi sovrapposta, con un solo spartito");
  await page.waitForTimeout(300);
  await page.screenshot({ path: "/tmp/sashimi-compare-overlay.png" });

  // lo spartito sovrapposto porta il segno anche sulla tela: sotto la battuta 2 ci sono pixel del colore dei modificati
  const painted = await page.evaluate(() => {
    const c = document.querySelector(".cmp-page"), x = c.getContext("2d");
    const d = x.getImageData(0, 0, c.width, c.height).data;
    for (let i = 0; i < d.length; i += 4) if (d[i] === 0x8a && d[i + 1] === 0x5a && d[i + 2] === 0) return true;
    return false;
  });
  if (!painted) problems.push("sulla tela non c'è il segno colore dei modificati");

  await dlg.locator('button[data-layout="side-by-side"]').click();
  await page.waitForTimeout(300);
  if (await dlg.locator(".cmp-pane").count() !== 2) problems.push("l'affiancato non mostra due spartiti");
  await page.screenshot({ path: "/tmp/sashimi-compare-side.png" });
  // scorrimento sincronizzato
  const sync = await page.evaluate(async () => {
    const [l, r] = [...document.querySelectorAll(".cmp-scroll")];
    l.scrollTop = Math.max(0, (l.scrollHeight - l.clientHeight) / 2);
    await new Promise(res => setTimeout(res, 200));
    return { l: l.scrollTop, r: r.scrollTop };
  });
  if (sync.l > 0 && Math.abs(sync.l - sync.r) > 2) problems.push(`lo scorrimento non è sincronizzato: ${sync.l} contro ${sync.r}`);

  await page.keyboard.press("Escape");
  const after = await page.evaluate(() => { const { st } = window.sashimi; return { dirty: st.dirty, undo: st.undo.length, redo: st.redo.length, json: JSON.stringify(st.song) }; });
  if (JSON.stringify(after) !== JSON.stringify(before)) problems.push("il confronto ha modificato lo stato dell'editor");
  if (errors.length) problems.push(`errori della pagina: ${errors.join(" | ")}`);
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error("Confronto: ERRORI\n- " + problems.join("\n- ")); process.exit(1); }
console.log("Confronto: OK");
