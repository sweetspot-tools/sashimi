// Gli esperimenti da tastiera: selezione di quattro battute, nuovo esperimento, quadratino, giro delle alternative,
// selettore con Esc, consolidamento. Uso: node app/e2e/experiments.mjs   (avvia da sé il server di sviluppo sulla porta 5199)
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
  await page.locator("#score-scroll").focus();

  const square = page.locator("[data-exp-square]"), list = page.locator("[data-exp-list]");
  const text = async () => ((await square.isVisible()) ? (await square.textContent()) : null);
  const settle = () => page.waitForTimeout(150);
  const bars = await page.evaluate(() => window.sashimi.st.song.bars.length);
  if (bars < 12) problems.push(`il brano di prova ha ${bars} battute, ne servono 12`);

  // clic sulla battuta 9, Maiusc+clic sulla 12 (numeri da uno)
  async function clickBar(n, shift) {
    const pt = await page.evaluate(b => {
      const { view, st } = window.sashimi;
      view.reveal(st.cur.track, b);
      const x = view.box(st.cur.track, b);
      return view.screen((x.x0 + x.x1) / 2, (x.staffTop ?? x.tabTop) + 12);
    }, n - 1);
    if (shift) await page.keyboard.down("Shift");
    await page.mouse.click(pt.x, pt.y);
    if (shift) await page.keyboard.up("Shift");
    await settle();
  }
  await clickBar(9, false);
  await clickBar(12, true);
  if (await text() !== null) problems.push("il quadratino compare prima di creare un esperimento");

  await page.keyboard.press("Control+Alt+n");
  await settle();
  if (await text() !== "A") problems.push(`dopo exp-new il quadratino mostra «${await text()}», atteso A`);

  await page.keyboard.press("Control+Alt+PageDown");
  await settle();
  if (await text() !== "O") problems.push(`dopo exp-next il quadratino mostra «${await text()}», atteso O`);
  await page.keyboard.press("Control+Alt+PageDown");
  await settle();
  if (await text() !== "A") problems.push(`dopo il secondo exp-next il quadratino mostra «${await text()}», atteso A`);

  // il selettore: si apre da tastiera, Esc lo chiude e riporta il fuoco sulla partitura
  await page.keyboard.press("Control+Alt+x");
  await settle();
  if (!(await list.count())) problems.push("exp-open non apre il selettore");
  else {
    if (await page.locator("[role=listbox] [role=option]").count() < 3) problems.push("il selettore non elenca Originale, alternativa e azioni");
    await page.keyboard.press("Escape");
    await settle();
    if (await list.count()) problems.push("Esc non chiude il selettore");
    if (await page.evaluate(() => document.activeElement?.id) !== "score-scroll") problems.push("Esc dal selettore non riporta il fuoco sulla partitura");
  }
  // scegliere l'Originale dal selettore con la sola tastiera: freccia giù fino alla voce, Invio
  await page.keyboard.press("Control+Alt+x");
  await settle();
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await settle();
  if (await text() !== "O") problems.push(`scegliere Originale dal selettore lascia «${await text()}»`);
  await page.keyboard.press("Control+Alt+PageUp");
  await settle();
  if (await text() !== "A") problems.push(`exp-prev dall'Originale mostra «${await text()}», atteso A`);

  // Tab fuori dal selettore lo chiude
  await page.keyboard.press("Control+Alt+x");
  await settle();
  await page.keyboard.press("Tab");
  await settle();
  if (await list.count()) problems.push("Tab non chiude il selettore");
  await page.locator("#score-scroll").focus();

  // l'esportazione e il salvataggio non vedono l'alternativa: la vista di lavoro cambia, l'Originale no
  await page.evaluate(() => window.sashimi.cmd("exp-consolidate").run());
  await settle();
  if (await text() !== null) problems.push(`dopo exp-consolidate il quadratino è ancora visibile («${await text()}»)`);
  if (await page.evaluate(() => window.sashimi.S.ex?.exp?.groups?.length ?? -1) > 0) problems.push("exp-consolidate non chiude il gruppo");

  if (errors.length) problems.push(`errori nella pagina: ${errors.join("; ")}`);
} finally {
  await browser.close();
  stop();
}

if (problems.length) { console.error(`FAIL\n- ${problems.join("\n- ")}`); process.exit(1); }
console.log("OK experiments");
process.exit(0);
