// Ascolto dal pannello: non scrive, non muove il cursore, non aggiunge cronologia; l'insieme si svuota alla chiusura, al cambio traccia, al ritorno alla scrittura e alla perdita del fuoco.
// Uso: node app/e2e/harmony-audition.mjs   (avvia da sé il server di sviluppo sulla porta 5197)
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 5197, URL = `http://localhost:${PORT}/`;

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
  await page.evaluate(() => {
    const { st, S, prefs, player } = window.sashimi;
    window.__log = [];
    const a = player.audition.bind(player), r = player.release.bind(player);
    player.audition = (t, i, m) => { window.__log.push(["sound", [...m]]); a(t, i, m); };
    player.release = () => { window.__log.push(["release"]); r(); };
    st.cur = { track: 0, bar: 1, voice: 0, beat: 0, s: 5 }; st.anchor = null;
    prefs.guide = { ...prefs.guide, open: true, view: "keyboard" };
    S.refresh(true);
  });
  const snap = () => page.evaluate(() => { const { st } = window.sashimi; return JSON.stringify([st.song, st.cur, st.undo.length, st.anchor]); });
  const log = () => page.evaluate(() => window.__log.slice());
  const set = () => page.locator("#guide .aud-set").innerText();
  const before = await snap();

  await page.locator('#guide [data-aud="mode"]').click();
  await page.locator('#guide [data-midi="60"]').first().click({ force: true });
  await page.locator('#guide [data-midi="64"]').first().click({ force: true });
  const l1 = await log();
  if (JSON.stringify(l1.filter(x => x[0] === "sound").at(-1)) !== JSON.stringify(["sound", [60, 64]])) problems.push(`l'ascolto non suona tutto l'insieme: ${JSON.stringify(l1)}`);
  if ((await set()).trim() !== "C4 E4" && !/4/.test(await set())) problems.push(`l'insieme non è mostrato: «${await set()}»`);
  if (await page.locator("#guide .wk.aud, #guide .bk.aud").count() !== 2) problems.push("i tasti scelti non sono segnati");
  if ((await snap()) !== before) problems.push("l'ascolto ha cambiato brano, cursore o cronologia");

  await page.locator('#guide [data-midi="60"]').first().click({ force: true });
  const l2 = await log();
  if (JSON.stringify(l2.filter(x => x[0] === "sound").at(-1)) !== JSON.stringify(["sound", [64]])) problems.push(`togliere un tasto non suona il resto: ${JSON.stringify(l2.at(-1))}`);

  await page.locator('#guide [data-aud="release"]').click();
  if (JSON.stringify((await log()).at(-1)) !== JSON.stringify(["release"])) problems.push("Rilascia non tace le voci");
  if (!/4/.test(await set())) problems.push("Rilascia ha svuotato l'insieme, doveva tenerlo");

  // il cambio traccia svuota
  await page.evaluate(() => { const { st, S } = window.sashimi; st.cur.track = 1; S.refresh(true); });
  if ((await set()).trim() !== "") problems.push(`il cambio traccia non svuota l'insieme: «${await set()}»`);
  if (!(await log()).some(x => x[0] === "release")) problems.push("il cambio traccia non tace");

  // il ritorno alla scrittura svuota
  await page.locator('#guide [data-midi="62"]').first().click({ force: true });
  await page.locator('#guide [data-aud="mode"]').click();
  if ((await set()).trim() !== "") problems.push("il ritorno alla scrittura non svuota l'insieme");
  if ((await page.locator('#guide [data-aud="release"]').count()) !== 0) problems.push("Rilascia resta visibile fuori dall'ascolto");

  // Alt+clic ascolta senza scrivere anche nel modo di scrittura
  const b2 = await snap();
  await page.locator('#guide [data-midi="67"]').first().click({ force: true, modifiers: ["Alt"] });
  if (!/4/.test(await set())) problems.push("Alt+clic non ascolta");
  if ((await snap()) !== b2) problems.push("Alt+clic ha scritto nel brano");

  // la perdita del fuoco tace e svuota
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  if ((await set()).trim() !== "") problems.push("la perdita del fuoco non svuota l'insieme");

  // la chiusura del pannello svuota
  await page.locator('#guide [data-midi="62"]').first().click({ force: true, modifiers: ["Alt"] });
  await page.locator('#guide [data-guide="close"]').click();
  await page.evaluate(() => { const { prefs, S } = window.sashimi; prefs.guide = { ...prefs.guide, open: true, view: "keyboard" }; S.refresh(true); });
  if ((await set()).trim() !== "") problems.push("chiudere il pannello non svuota l'insieme");

  // un guasto del suono svuota
  await page.locator('#guide [data-midi="62"]').first().click({ force: true, modifiers: ["Alt"] });
  await page.evaluate(() => window.sashimi.player.onAuditionFail());
  if ((await set()).trim() !== "") problems.push("un guasto del suono non svuota l'insieme");

  // il panico svuota
  await page.locator('#guide [data-midi="62"]').first().click({ force: true, modifiers: ["Alt"] });
  await page.evaluate(() => window.sashimi.player.panic());
  if ((await set()).trim() !== "") problems.push("il panico non svuota l'insieme");

  if (errors.length) problems.push(`errori di pagina: ${errors.join(" | ")}`);
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error(problems.map(p => `- ${p}`).join("\n")); process.exit(1); }
console.log("ascolto: suona l'insieme, non scrive, Rilascia tace e tiene, traccia, scrittura, fuoco, chiusura, guasto e panico svuotano");
