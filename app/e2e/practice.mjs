// La modalità studio: il pannello si apre dal menu Suono con la tastiera, un anello di due battute parte alla velocità scelta,
// dopo il numero di giri scelto la velocità sale da sola (cursore e numero seguono), la pausa tiene il conto e il comando finale rimette tutto com'era.
// Uso: node app/e2e/practice.mjs   (avvia da sé il server di sviluppo sulla porta 5196)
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
  // tempo alto: due battute durano un secondo a velocità piena, due a metà
  await page.evaluate(() => {
    const { st, S } = window.sashimi;
    st.song.bars[0].tempo = 480;
    st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 }; st.anchor = { bar: 1, beat: 0 };
    S.refresh(true);
  });
  const speedv = () => page.locator("#speedv").innerText();
  const off = id => page.evaluate(id => window.sashimi.cmd(id).off(), id);

  for (const id of ["practicePause", "practicePrevious", "practiceStop"]) if (!(await off(id))) problems.push(`${id} attivo senza studio`);

  await page.evaluate(() => window.sashimi.cmd("practice").run());
  await page.waitForSelector("dialog[open] form");
  const set = (name, v) => page.locator(`dialog[open] [name=${name}]`).fill(v);
  await set("start", "50"); await set("max", "100"); await set("step", "25"); await set("loops", "1"); await set("precount", "0"); await set("pause", "0");
  await page.locator("dialog[open] button[type=submit]").click();

  await page.waitForFunction(() => window.sashimi.player.playing);
  if ((await speedv()) !== "50%") problems.push(`velocità di partenza: ${await speedv()}`);
  const status = await page.locator("#practicestatus").innerText();
  if (!/Practice|Studio/.test(status) || !/50/.test(status)) problems.push(`testo di stato: «${status}»`);
  const loop = await page.evaluate(() => window.sashimi.player.loop);
  if (JSON.stringify(loop) !== "[0,1]") problems.push(`anello: ${JSON.stringify(loop)}`);

  // dopo un giro completo la velocità sale e il numero la segue
  await page.waitForFunction(() => document.getElementById("speedv").textContent === "75%", null, { timeout: 8000 }).catch(() => problems.push(`la velocità non è salita a 75%: ${"" }`));
  const slider = await page.locator("#speed").inputValue();
  if (slider !== "75") problems.push(`il cursore non segue: ${slider}`);

  // pausa: la musica si ferma, lo studio resta, la velocità non cambia
  await page.evaluate(() => window.sashimi.cmd("practicePause").run());
  const during = await page.evaluate(() => ({ paused: window.sashimi.player.paused !== null, on: window.sashimi.cmd("practicePause").on(), text: document.getElementById("practicestatus")?.innerText }));
  if (!during.paused || !during.on || !/paus/i.test(during.text ?? "")) problems.push(`pausa dello studio: ${JSON.stringify(during)}`);
  const v1 = await speedv();
  await page.waitForTimeout(1500);
  if ((await speedv()) !== v1) problems.push("in pausa la velocità è cambiata");
  await page.evaluate(() => window.sashimi.cmd("practicePause").run());
  await page.waitForFunction(() => window.sashimi.player.playing);

  // livello precedente
  await page.evaluate(() => window.sashimi.cmd("practicePrevious").run());
  const back = await speedv();
  if (!["50%", "75%"].includes(back)) problems.push(`livello precedente: ${back}`);

  // fine: velocità di prima, nessuno studio
  await page.evaluate(() => window.sashimi.cmd("practiceStop").run());
  await page.waitForFunction(() => !window.sashimi.player.playing);
  if ((await speedv()) !== "100%") problems.push(`la velocità di prima non è tornata: ${await speedv()}`);
  if (await page.locator("#practicestatus").count()) problems.push("il testo di stato resta dopo la fine");
  if (!(await off("practiceStop"))) problems.push("practiceStop resta attivo dopo la fine");

  // fermare la musica a mano (pulsante o barra spaziatrice) chiude lo studio da sé
  await page.evaluate(() => window.sashimi.cmd("practice").run());
  await page.waitForSelector("dialog[open] form");
  await page.locator("dialog[open] button[type=submit]").click();
  await page.waitForFunction(() => window.sashimi.player.playing && document.getElementById("practicestatus"));
  await page.evaluate(() => window.sashimi.player.stop());
  await page.waitForFunction(() => !document.getElementById("practicestatus"));
  if ((await speedv()) !== "100%") problems.push(`fermare a mano non rimette la velocità: ${await speedv()}`);

  if (errors.length) problems.push(`errori di pagina: ${errors.join(" | ")}`);
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error(problems.map(p => `- ${p}`).join("\n")); process.exit(1); }
console.log("studio: il pannello parte, la velocità sale giro dopo giro, pausa e indietro funzionano, la fine rimette tutto");
