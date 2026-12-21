// Salvare su un formato esterno: il confronto semantico al primo salvataggio, nessuna domanda al secondo, i segni di sessione e il controllo alla chiusura.
// Tauri non gira in questo ambiente: i comandi del core sono sostituiti da una finta che risponde come il core e tiene il conto delle chiamate.
// Uso: node app/e2e/savedirect.mjs   (avvia da sé il server di sviluppo sulla porta 5200)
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
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: "it-IT" });
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  await page.addInitScript(() => {
    window.__calls = [];
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 0,
      invoke: async (cmd, args) => {
        window.__calls.push(cmd);
        if (cmd === "adapter_registry") return [{ id: "gp5", families: [{ family: "gp5", version: "5.10", caps: ["detect", "read", "writeSame"], experimental: true }] }];
        if (cmd === "write_candidate") {
          // il file riletto non ha l'accento: è la perdita da mostrare
          const reread = JSON.parse(JSON.stringify(args.song));
          for (const t of reread.tracks) for (const b of t.bars) for (const v of b) for (const be of v) for (const n of be.notes) delete n.accent;
          return { token: `t${window.__calls.length}`, reread, fingerprint: "aa".repeat(32), bytes: 10 };
        }
        if (cmd === "choose_target_path") return { path: "/m/nuovo.gp5", added: false };
        if (cmd === "commit_candidate") { window.__commits = [...(window.__commits ?? []), { dest: args.dest, expected: args.expected }]; return { path: args.dest, fingerprint: "bb".repeat(32) }; }
        return null;
      },
    };
  });
  await page.goto(URL);
  await page.waitForFunction(() => window.sashimi?.cmd);

  // un brano aperto da un file gp5 in sola lettura, con un accento che il file non tiene
  await page.evaluate(() => {
    const { S, st, prefs } = window.sashimi;
    prefs.experimentalWriters = true;
    st.song.title = "Prova";
    st.song.tracks = st.song.tracks.slice(0, 1);
    st.song.tracks[0].kind = "electric";
    st.file = { name: "a.gp5", format: "Guitar Pro 5", issues: [], source: { path: "/m/a.gp5", format: "gp5", version: "5.10", fingerprint: "11".repeat(32), identity: null, readOnly: true } };
    S.refresh(true); S.markSaved();
    S.edit("accento", () => { const n = st.song.tracks[0].bars[0][0][0].notes[0] ?? (st.song.tracks[0].bars[0][0][0].notes[0] = { s: 5, f: 0 }); n.accent = "heavy"; });
  });

  const dialogTitle = () => page.evaluate(() => document.querySelector("dialog[open] h2")?.textContent ?? null);
  const calls = name => page.evaluate(n => window.__calls.filter(c => c === n).length, name);
  // i pixel del colore del segno in un quadrato attorno al punto dove va
  const corner = () => page.evaluate(() => {
    const { view } = window.sashimi, b = view.box(0, 0), p = view.screen(b.x0 + 9, b.top + 7), cv = view.canvas, r = cv.getBoundingClientRect(), D = devicePixelRatio;
    const x = Math.round((p.x - r.left) * D) - 8, y = Math.round((p.y - r.top) * D) - 8, d = cv.getContext("2d").getImageData(x, y, 16, 16).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 97) < 40 && Math.abs(d[i + 1] - 64) < 40 && Math.abs(d[i + 2] - 176) < 40 && d[i + 3] > 80) n++;
    return n;
  });
  const before = await corner();

  await page.keyboard.press("Control+s");
  await page.waitForSelector("dialog[open] .targets");
  if ((await dialogTitle()) !== "Scegli la destinazione") problems.push(`prima finestra: «${await dialogTitle()}»`);
  await page.locator(".targets [data-i]").filter({ hasText: "gp5" }).click();
  await page.locator("dialog[open] [data-v=ok]").click();
  await page.waitForFunction(() => document.querySelector("dialog[open] h2")?.textContent === "Confronto semantico");
  if (await calls("commit_candidate")) problems.push("il file è stato scritto prima della decisione");
  await page.getByRole("button", { name: "Salva nel formato esterno" }).click();
  await page.waitForFunction(() => window.sashimi.st.file?.source?.path === "/m/nuovo.gp5");
  if ((await calls("commit_candidate")) !== 1) problems.push("alla prima conferma il file doveva essere scritto una volta");
  if (await page.evaluate(() => window.sashimi.st.dirty)) problems.push("dopo la scrittura il documento risulta ancora modificato");

  // secondo Ctrl+S: nessuna finestra, scrittura sul file attivo
  await page.evaluate(() => { const { S, st } = window.sashimi; S.edit("nota", () => { st.song.tracks[0].bars[0][0][0].notes[0].f++; }); });
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => window.__calls.filter(c => c === "commit_candidate").length === 2);
  if (await dialogTitle()) problems.push(`il secondo salvataggio ha mostrato una finestra: «${await dialogTitle()}»`);
  const commits = await page.evaluate(() => window.__commits);
  if (commits[1].dest !== "/m/nuovo.gp5" || commits[1].expected !== "bb".repeat(32)) problems.push(`il secondo salvataggio non scrive sul file attivo con la sua impronta: ${JSON.stringify(commits[1])}`);

  // il segno nell'angolo della battuta e il suo nome accessibile nell'elenco
  await page.waitForTimeout(200);
  if ((await corner()) <= before) problems.push("il segno di sessione non compare nell'angolo della battuta");
  await page.locator("[data-tab=review]").first().click();
  await page.waitForSelector(".issues button[aria-label*='assente dal file']");

  // chiudere la scheda: il file non tiene l'accento, la chiusura lo dice e chi sceglie di scartare chiude
  await page.keyboard.press("Control+w");
  await page.waitForFunction(() => document.querySelector("dialog[open] h2")?.textContent === "Prima di chiudere");
  await page.getByRole("button", { name: "Torna al documento" }).click();
  await page.waitForTimeout(100);
  if (await page.evaluate(() => window.sashimi.st.file?.source?.path) !== "/m/nuovo.gp5") problems.push("«Torna al documento» ha chiuso la scheda");
  await page.keyboard.press("Control+w");
  await page.waitForFunction(() => document.querySelector("dialog[open] h2")?.textContent === "Prima di chiudere");
  await page.getByRole("button", { name: "Chiudi e scarta la differenza" }).click();
  await page.waitForFunction(() => window.sashimi.st.file === null);

  if (errors.length) problems.push(`errori nella pagina: ${errors.join(" | ")}`);
} catch (e) {
  problems.push(String(e));
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error("KO\n- " + problems.join("\n- ")); process.exit(1); }
console.log("OK savedirect");
