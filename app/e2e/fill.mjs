// Il silenzio di riempimento: una voce usata ma incompleta mostra un segno sbiadito con il suo suggerimento, un clic non lo seleziona
// e il comando lo trasforma in pause vere. Uso: node app/e2e/fill.mjs   (avvia da sé il server di sviluppo sulla porta 5197)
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
  // la prima battuta della prima traccia: una minima sola nella voce 1
  await page.evaluate(() => {
    const { st, S } = window.sashimi;
    st.song.tracks[0].bars[0] = [[{ d: 2, notes: [{ s: 5, f: 0 }] }]];
    st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 }; st.anchor = null;
    S.refresh(true);
  });
  const fills = () => page.evaluate(() => window.sashimi.view.box(0, 0)?.fills ?? []);
  await page.waitForFunction(() => (window.sashimi.view.box(0, 0)?.fills ?? []).length === 1);
  const [f] = await fills();
  const at = await page.evaluate(([x, y]) => window.sashimi.view.screen(x, y), [(f.x0 + f.x1) / 2, (f.top + f.bottom) / 2]);

  await page.mouse.move(at.x, at.y);
  await page.waitForFunction(() => document.getElementById("score-scroll").dataset.tip);
  const tip = await page.evaluate(() => document.getElementById("score-scroll").dataset.tip);
  if (!/(Silence during playback|Silenzio in riproduzione)/.test(tip)) problems.push(`il suggerimento del silenzio non spiega la riproduzione: «${tip}»`);

  await page.mouse.click(at.x, at.y);
  const cur = await page.evaluate(() => ({ ...window.sashimi.st.cur, anchor: window.sashimi.st.anchor }));
  if (cur.anchor) problems.push("il clic sul silenzio ha creato una selezione");
  if (cur.bar !== 0 || cur.beat !== 1) problems.push(`il clic dovrebbe lasciare il cursore sul punto dove si scrive dopo l'ultima nota: ${JSON.stringify(cur)}`);
  if (await page.evaluate(() => window.sashimi.st.song.tracks[0].bars[0][0].length) !== 1) problems.push("il clic ha scritto qualcosa");

  await page.evaluate(() => window.sashimi.cmd("fillToRests").run());
  await page.waitForFunction(() => (window.sashimi.view.box(0, 0)?.fills ?? []).length === 0);
  const rests = await page.evaluate(() => window.sashimi.st.song.tracks[0].bars[0][0].map(b => `${b.d}:${b.notes.length}`).join(" "));
  if (rests !== "2:1 2:0") problems.push(`le pause scritte non sono quelle attese: ${rests}`);
  if (!(await page.evaluate(() => window.sashimi.cmd("fillToRests").off()))) problems.push("il comando resta attivo senza silenzio da trasformare");

  if (errors.length) problems.push(`errori di pagina: ${errors.join(" | ")}`);
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error(problems.map(p => `- ${p}`).join("\n")); process.exit(1); }
console.log("silenzio di riempimento: segno e suggerimento, il clic non lo seleziona, il comando scrive le pause");
