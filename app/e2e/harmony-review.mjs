// Le proposte nel pannello: la revisione di tutta la composizione non scrive, la proposta seguente sposta solo il cursore, la conferma è un solo passo annullabile, scartare è personale, una modifica rende la lista non aggiornata.
// Uso: node app/e2e/harmony-review.mjs   (avvia da sé il server di sviluppo sulla porta 5200)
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
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(URL);
  await page.waitForFunction(() => window.sashimi?.cmd);
  await page.evaluate(() => localStorage.removeItem("sashimi.prefs"));
  await page.reload();
  await page.waitForFunction(() => window.sashimi?.cmd);
  // Do maggiore per otto battute, poi Sol maggiore per otto, su una sola traccia di pianoforte, con l'armatura di Do per tutto il brano
  await page.evaluate(() => {
    const { st, S, prefs } = window.sashimi;
    const keys = st.song.tracks.find(t => t.kind === "keys");
    const beat = (...m) => ({ d: 4, notes: m.map((f, s) => ({ s, f })), });
    const arp = ([r, t, f]) => [[beat(r), beat(t), beat(f), beat(r + 12)]];
    const C = 48, F = 53, G = 55, D = 50;
    const inC = [[C, C + 4, C + 7], [F, F + 4, F + 7], [G, G + 4, G + 7], [C, C + 4, C + 7]], inG = [[G, G + 4, G + 7], [C, C + 4, C + 7], [D, D + 4, D + 7], [G, G + 4, G + 7]];
    keys.bars = Array.from({ length: 16 }, (_, b) => arp((b < 8 ? inC : inG)[b % 4]));
    st.song.tracks = [keys];
    st.song.bars.forEach(b => { b.key = 0; delete b.scale; });
    st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 0 }; st.anchor = null; st.undo = []; st.redo = [];
    prefs.guide = { ...prefs.guide, open: true, view: "keyboard" };
    S.refresh(true);
  });
  const song = () => page.evaluate(() => JSON.stringify(window.sashimi.st.song));
  const undo = () => page.evaluate(() => window.sashimi.st.undo.length);
  const bar = () => page.evaluate(() => window.sashimi.st.cur.bar);
  const canvas = () => page.evaluate(() => document.getElementById("page").toDataURL());
  const rows = () => page.locator("#guide .gitem").allInnerTexts();

  // attorno al cursore: nessuna revisione di tutto il brano finché non la si chiede
  if (!(await page.locator("#guide .greview").count())) problems.push("l'elenco delle proposte non c'è");
  const song0 = await song(), canvas0 = await canvas(), undo0 = await undo();

  // revisione di tutta la composizione
  await page.evaluate(() => window.sashimi.cmd("guideWhole").run());
  await page.waitForFunction(() => /Tutta la composizione/.test(document.querySelector("#guide .gtitle")?.textContent ?? ""), null, { timeout: 20000 });
  const r1 = await rows();
  if (r1.length !== 2) problems.push(`la revisione non dà due regioni: ${JSON.stringify(r1)}`);
  if (!/Battute 1-8/.test(r1[0] ?? "") || !/Battute 9-16/.test(r1[1] ?? "")) problems.push(`le regioni non sono quelle attese: ${JSON.stringify(r1)}`);
  if ((await song()) !== song0 || (await canvas()) !== canvas0 || (await undo()) !== undo0) problems.push("la revisione ha cambiato il brano, la pagina o la cronologia");

  // la proposta seguente sposta il cursore e basta
  await page.evaluate(() => window.sashimi.cmd("guideNext").run());
  if ((await bar()) !== 8) problems.push(`la proposta seguente non porta alla battuta 9: ${await bar()}`);
  if ((await song()) !== song0 || (await undo()) !== undo0) problems.push("navigare le proposte ha scritto nel brano o nella cronologia");
  await page.evaluate(() => window.sashimi.cmd("guideNext").run());
  if ((await bar()) !== 8) problems.push("oltre l'ultima proposta il cursore si è mosso");
  await page.evaluate(() => window.sashimi.cmd("guidePrev").run());
  if ((await bar()) !== 0) problems.push(`la proposta precedente non riporta alla battuta 1: ${await bar()}`);

  // scartare è personale: nessuna modifica del brano, salvato fra le preferenze
  await page.locator('#guide .gitem >> nth=0 >> [data-rev="dismiss"]').click();
  if (!/scartata/.test((await rows())[0] ?? "")) problems.push("la proposta scartata non è segnata");
  if ((await song()) !== song0 || (await undo()) !== undo0) problems.push("scartare ha toccato il brano");
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("sashimi.prefs")).dismissedProposals);
  if (!stored?.length) problems.push("lo scarto non è nelle preferenze");
  await page.evaluate(() => window.sashimi.cmd("guideNext").run());
  await page.evaluate(() => { const { st, S } = window.sashimi; st.cur.bar = 0; S.refresh(); });
  await page.evaluate(() => window.sashimi.cmd("guideNext").run());
  if ((await bar()) !== 8) problems.push("la navigazione non salta la proposta scartata nel verso giusto");
  await page.locator('#guide .gitem >> nth=0 >> [data-rev="restore"]').click();

  // conferma: finestra con armatura, scala e grafia, un solo passo annullabile
  await page.locator('#guide .gitem >> nth=1 >> [data-rev="confirm"]').click();
  await page.waitForSelector("dialog[open] form");
  const names = await page.locator("dialog[open] [name]").evaluateAll(els => els.map(e => e.name));
  if (names.join() !== "cand,at,to,key,scale,respell") problems.push(`campi della conferma: ${names}`);
  if ((await page.locator("dialog[open] [name=respell]").inputValue()) !== "yes") problems.push("«Adatta alterazioni e grafia» non è attivo di partenza");
  if (!/Adatta alterazioni e grafia/.test(await page.locator("dialog[open]").innerText())) problems.push("la finestra non nomina la grafia");
  await page.locator("dialog[open] button[type=submit]").click();
  const done = await page.evaluate(() => { const { st } = window.sashimi; return { key8: st.song.bars[8].key, scale8: st.song.bars[8].scale, key7: st.song.bars[7].key, scale7: st.song.bars[7].scale, undo: st.undo.length }; });
  if (done.key8 !== 1 || done.scale8?.id !== "major" || done.scale8?.tonic !== 7) problems.push(`la conferma non scrive alla battuta 9: ${JSON.stringify(done)}`);
  if (done.key7 !== 0 || done.scale7) problems.push("la conferma ha toccato la regione precedente");
  if (done.undo !== undo0 + 1) problems.push(`la conferma non è un solo passo: ${undo0} → ${done.undo}`);
  await page.locator("#score-scroll").focus();
  await page.keyboard.press("Control+z");
  if ((await song()) !== song0) problems.push("un solo Ctrl+Z non ripristina tutto");
  if ((await undo()) !== undo0) problems.push("la cronologia non torna com'era");

  // il confine si può spostare: la conferma scrive dove l'utente l'ha messo, non dove la proposta lo aveva
  await page.locator('#guide .gitem >> nth=1 >> [data-rev="confirm"]').click();
  await page.waitForSelector("dialog[open] form");
  await page.locator("dialog[open] [name=at]").fill("10");
  await page.locator("dialog[open] button[type=submit]").click();
  const moved = await page.evaluate(() => { const { st } = window.sashimi; return [st.song.bars[8].key, st.song.bars[9].key, st.undo.length]; });
  if (moved[0] !== 0 || moved[1] !== 1 || moved[2] !== undo0 + 1) problems.push(`il confine spostato non è rispettato: ${moved}`);
  await page.locator("#score-scroll").focus();
  await page.keyboard.press("Control+z");
  if ((await song()) !== song0) problems.push("dopo il confine spostato Ctrl+Z non ripristina");

  // un confine impossibile rifiuta e dice perché, senza scrivere
  await page.locator('#guide .gitem >> nth=1 >> [data-rev="confirm"]').click();
  await page.waitForSelector("dialog[open] form");
  await page.locator("dialog[open] [name=to]").fill("3");
  await page.locator("dialog[open] [name=at]").fill("9");
  await page.locator("dialog[open] button[type=submit]").click();
  if ((await song()) !== song0 || (await undo()) !== undo0) problems.push("un confine impossibile ha scritto");
  if (!(await page.locator("#statusline").innerText()).trim()) problems.push("un confine impossibile non dice perché");

  // una modifica alle note rende la revisione non aggiornata, e non si presenta come attuale
  await page.evaluate(() => { const { S, st } = window.sashimi; st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 0 }; S.togglePitch(61); });
  if (!(await page.locator("#guide .gstale").count())) problems.push("dopo una modifica la revisione non è segnata come non più attuale");
  if (/Tutta la composizione/.test(await page.locator("#guide .gtitle").innerText())) problems.push("dopo una modifica la revisione completa si presenta ancora come attuale");

  // un altro documento non eredita le proposte: la revisione completa non si può confermare su un brano diverso
  await page.evaluate(() => window.sashimi.cmd("undo").run());
  await page.evaluate(() => window.sashimi.cmd("guideWhole").run());
  await page.waitForFunction(() => /Tutta la composizione/.test(document.querySelector("#guide .gtitle")?.textContent ?? ""), null, { timeout: 20000 });
  await page.evaluate(() => { const { st, S } = window.sashimi; const other = JSON.parse(JSON.stringify(st.song)); other.bars[0].key = 2; st.song = other; S.refresh(true); });
  if (/Tutta la composizione/.test(await page.locator("#guide .gtitle").innerText())) problems.push("un altro documento mostra la revisione completa del primo");
  await page.evaluate(() => { const { st, S } = window.sashimi; st.cur.bar = 0; S.refresh(true); });

  // il fuoco resta nel pannello dopo un pulsante della lista, anche quando il pulsante cambia nome
  await page.evaluate(() => window.sashimi.cmd("guideWhole").run());
  await page.waitForFunction(() => /Tutta la composizione/.test(document.querySelector("#guide .gtitle")?.textContent ?? ""), null, { timeout: 20000 });
  await page.locator('#guide .gitem >> nth=0 >> [data-rev="dismiss"]').focus();
  await page.keyboard.press("Enter");
  if (!(await page.evaluate(() => !!document.activeElement?.closest?.("#guide .gitem")))) problems.push("dopo Scarta il fuoco esce dal pannello");
  await page.keyboard.press("Enter");
  if (!(await page.evaluate(() => !!document.activeElement?.closest?.("#guide .gitem")))) problems.push("dopo Ripristina il fuoco esce dal pannello");

  // la pagina chiusa non lascia calcoli: chiudere interrompe l'analisi in corso
  await page.evaluate(() => { window.sashimi.cmd("guideWhole").run(); window.sashimi.cmd("guideToggle").run(); });
  await page.waitForTimeout(300);
  if (await page.locator("#guide .greview").count()) problems.push("la guida chiusa mostra ancora proposte");

  if (errors.length) problems.push(`errori di pagina: ${errors.join(" | ")}`);
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error(problems.map(p => `- ${p}`).join("\n")); process.exit(1); }
console.log("proposte: revisione completa senza scrivere, navigazione che sposta solo il cursore, scarto personale, conferma in un passo, lista non aggiornata dopo una modifica");
