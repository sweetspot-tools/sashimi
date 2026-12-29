// Il pannello guida: chiuso non lascia traccia, si apre e si chiude da tastiera, il Tab segue l ordine spaziale del manico, Esc non intrappola il fuoco, la maniglia non esce dalla finestra, la posizione sopravvive al riavvio.
// Uso: node app/e2e/harmony-guide.mjs   (avvia da sé il server di sviluppo sulla porta 5199)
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
  await page.waitForFunction(() => window.sashimi?.cmd);
  await page.evaluate(() => { localStorage.removeItem("sashimi.prefs"); });
  await page.reload();
  await page.waitForFunction(() => window.sashimi?.cmd);
  const score = () => page.evaluate(() => ({ dom: document.getElementById("score").innerHTML, canvas: document.getElementById("page").toDataURL() }));
  const shown = () => page.locator("#guide").evaluate(e => !e.hidden && e.getBoundingClientRect().width > 0);
  const rect = () => page.locator("#guide").evaluate(e => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; });

  const first = await score();
  if (await shown()) problems.push("la guida è visibile all'avvio");
  if (await page.locator("#guide").innerHTML() !== "") problems.push("la guida chiusa lascia contenuto nella pagina");

  await page.locator("#score-scroll").focus();
  await page.keyboard.press("Control+Alt+g");
  await page.waitForFunction(() => !document.getElementById("guide").hidden);
  if (!(await shown())) problems.push("la scorciatoia non apre la guida");
  const attrs = await page.locator("#guide").evaluate(e => [e.getAttribute("role"), e.getAttribute("aria-label")]);
  if (attrs[0] !== "dialog" || !attrs[1]) problems.push(`la guida non è un dialogo con nome: ${attrs}`);

  // il Tab percorre il manico dalla corda grave al capotasto, in ordine spaziale
  const order = await page.evaluate(() => {
    const t = window.sashimi.S.track(), n = t.strings.length, out = [];
    for (let s = n - 1; s >= 0; s--) for (let f = 0; f <= 24; f++) out.push(`${s}:${f}`);
    return out.slice(0, 30);
  });
  await page.locator('#guide rect.hit').first().focus();
  const seen = [];
  for (let i = 0; i < 30; i++) {
    seen.push(await page.evaluate(() => { const a = document.activeElement; return `${a.dataset.s}:${a.dataset.f}`; }));
    await page.keyboard.press("Tab");
  }
  if (JSON.stringify(seen) !== JSON.stringify(order)) problems.push(`l'ordine del Tab non è spaziale: ${seen.slice(0, 8)} contro ${order.slice(0, 8)}`);

  // Esc riporta il fuoco alla partitura
  await page.keyboard.press("Escape");
  if (!(await page.evaluate(() => document.activeElement.id === "score-scroll"))) problems.push("Esc non riporta il fuoco alla partitura");
  if (!(await shown())) problems.push("Esc ha chiuso la guida: doveva solo liberare il fuoco");

  // i tasti dentro la guida non arrivano alle scorciatoie della partitura: niente riproduzione, il cursore di scrittura non si muove
  const cursor = () => page.evaluate(() => { const { st, player } = window.sashimi; return JSON.stringify([st.cur.bar, st.cur.beat, st.cur.s, !!st.anchor, player.playing]); });
  await page.locator("#guide rect.hit").first().focus();
  const c0 = await cursor();
  await page.keyboard.press("Space");
  if (JSON.parse(await cursor())[4] || c0 === "") problems.push("Spazio su un tasto del manico avvia la riproduzione");
  await page.evaluate(() => window.sashimi.player.stop());
  await page.evaluate(() => { const { st, S } = window.sashimi; st.cur.beat = 0; st.cur.s = 5; st.song.tracks[0].bars[0][0][0].notes = [{ s: 5, f: 0 }]; S.refresh(true); });
  const c1 = await cursor();
  await page.locator("#guide .ghandle").focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  if ((await cursor()) !== c1) problems.push(`le frecce sulla maniglia muovono il cursore di scrittura: ${c1} → ${await cursor()}`);
  await page.evaluate(() => { const { prefs, S } = window.sashimi; prefs.guide = { ...prefs.guide, view: "keyboard" }; S.refresh(true); });
  await page.locator('#guide [data-midi="60"]').first().focus();
  const c2 = await cursor();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Home");
  if ((await cursor()) !== c2) problems.push(`le frecce sulla tastiera della guida muovono il cursore: ${c2} → ${await cursor()}`);
  await page.keyboard.press("Space");
  if (JSON.parse(await cursor())[4]) problems.push("Spazio su un tasto del pianoforte avvia la riproduzione");
  await page.evaluate(() => { const { prefs, S, player } = window.sashimi; player.stop(); prefs.guide = { ...prefs.guide, view: "fretboard" }; S.refresh(true); });

  // la tappa del Tab della tastiera resta dove le frecce l'hanno messa anche dopo un ridisegno
  await page.evaluate(() => { const { prefs, S } = window.sashimi; prefs.guide = { ...prefs.guide, view: "keyboard" }; S.refresh(true); });
  await page.locator('#guide [data-midi="60"]').first().focus();
  await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight");
  await page.evaluate(() => window.sashimi.S.refresh(true));
  const stop = await page.evaluate(() => [...document.querySelectorAll('#guide [data-midi][tabindex="0"]')].map(k => k.getAttribute("data-midi")));
  if (stop.join() !== "62") problems.push(`la tappa del Tab della tastiera non resta dopo il ridisegno: ${stop}`);
  await page.evaluate(() => { const { prefs, S } = window.sashimi; prefs.guide = { ...prefs.guide, view: "fretboard" }; S.refresh(true); });

  // la maniglia si sposta con le frecce e non esce dalla finestra
  const before = await rect();
  await page.locator("#guide .ghandle").focus();
  await page.keyboard.press("ArrowRight");
  const moved = await rect();
  if (moved.x !== before.x + 16) problems.push(`la freccia non sposta di un passo: ${before.x} → ${moved.x}`);
  await page.keyboard.press("Shift+ArrowDown");
  if ((await rect()).y !== before.y + 64) problems.push("Maiusc+freccia non fa un passo grande");
  await page.locator("#guide .gresize").focus();
  await page.keyboard.press("ArrowRight");
  if ((await rect()).w !== before.w + 16) problems.push("la maniglia della misura non ridimensiona da tastiera");

  // il trascinamento oltre il bordo lascia la maniglia raggiungibile
  const hb = await page.locator("#guide .ghandle").boundingBox();
  await page.mouse.move(hb.x + 10, hb.y + 8);
  await page.mouse.down();
  await page.mouse.move(-2000, 5000, { steps: 4 });
  await page.mouse.up();
  const far = await rect();
  if (far.x + far.w < 48 || far.y > 900 - 32) problems.push(`la guida è uscita dalla finestra: ${JSON.stringify(far)}`);

  // la posizione sopravvive al riavvio
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("sashimi.prefs")).guide);
  if (!saved || !saved.open) problems.push(`la guida non è salvata fra le preferenze: ${JSON.stringify(saved)}`);
  await page.reload();
  await page.waitForFunction(() => window.sashimi?.cmd);
  await page.waitForFunction(() => !document.getElementById("guide").hidden);
  const again = await rect();
  if (JSON.stringify(again) !== JSON.stringify(far)) problems.push(`la posizione non torna uguale: ${JSON.stringify(far)} → ${JSON.stringify(again)}`);

  // chiudere ripristina la vista di prima, pixel per pixel
  await page.locator("#score-scroll").focus();
  await page.keyboard.press("Control+Alt+g");
  await page.waitForFunction(() => document.getElementById("guide").hidden);
  const last = await score();
  if (last.dom !== first.dom) problems.push("il DOM della partitura è diverso dopo aver chiuso la guida");
  if (last.canvas !== first.canvas) problems.push("la tela della partitura è diversa dopo aver chiuso la guida");
  if (await page.locator("#guide .gl, #guide .hit").count()) problems.push("la guida chiusa lascia segni");

  // il pannello non entra nel brano
  const inSong = await page.evaluate(() => JSON.stringify(window.sashimi.st.song).includes("guide"));
  if (inSong) problems.push("lo stato della guida è finito nel brano");

  if (errors.length) problems.push(`errori di pagina: ${errors.join(" | ")}`);
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error(problems.map(p => `- ${p}`).join("\n")); process.exit(1); }
console.log("guida: chiusa non lascia nulla, si apre da tastiera, Tab spaziale, Esc libera il fuoco, maniglia sempre raggiungibile, posizione salvata, chiusura identica");
