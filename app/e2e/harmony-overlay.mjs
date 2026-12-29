// Il pannello segna la scala dichiarata: tonica piena, note della scala ad anello, cromatiche senza segno e mai giudicate; l accordo si accende a richiesta; lo stato dice chi ha deciso.
// Uso: node app/e2e/harmony-overlay.mjs   (avvia da sé il server di sviluppo sulla porta 5198)
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 5198, URL = `http://localhost:${PORT}/`;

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
  const setup = (scale, chord) => page.evaluate(([scale, chord]) => {
    const { st, S, prefs } = window.sashimi;
    for (const b of st.song.bars) delete b.scale;
    if (scale) st.song.bars[0].scale = scale;
    for (const t of st.song.tracks) for (const bar of t.bars) for (const v of bar) for (const b of v) delete b.chord;
    st.song.tracks[0].bars[0][0][0].chord = chord ?? undefined;
    st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 }; st.anchor = null;
    prefs.guide = { ...prefs.guide, open: true, view: "keyboard" };
    S.refresh(true);
  }, [scale, chord]);
  const key = m => page.locator(`#guide .wk[data-midi="${m}"], #guide .bk[data-midi="${m}"]`).first();
  const aria = async m => (await key(m).getAttribute("aria-label")) ?? "";
  const glyphs = () => page.locator("#guide .gl").evaluateAll(els => els.map(e => e.getAttribute("class").replace("gl ", "")));
  const status = () => page.locator("#guide .scale-status").innerText();

  // senza scala dichiarata, il brano di prova ha abbastanza note per una proposta: va dichiarata derivata
  await setup(null, null);
  if (!/Scala proposta \(derivata\)/.test(await status())) problems.push(`la scala derivata non è segnata come proposta: «${await status()}»`);
  if (!/scala proposta/.test(await aria(60))) problems.push(`il tasto non dice che la scala è una proposta: «${await aria(60)}»`);
  // senza note non c'è prova: nessuna scala, e nessun tasto giudicato
  await page.evaluate(() => { const { st, S } = window.sashimi; st.song.tracks = st.song.tracks.slice(0, 1); for (const bar of st.song.tracks[0].bars) for (const v of bar) for (const b of v) b.notes = []; S.refresh(true); });
  if (!/Nessuna scala affidabile/.test(await status())) problems.push(`senza scala lo stato non lo dice: «${await status()}»`);
  if (/tonica|nella scala|fuori dalla scala/.test(await aria(60))) problems.push(`senza scala un tasto è giudicato: «${await aria(60)}»`);

  await setup({ tonic: 0, id: "major" }, null);
  if ((await status()) !== "Scala dichiarata: Do maggiore") problems.push(`stato della scala dichiarata: «${await status()}»`);
  if (!/tonica/.test(await aria(60))) problems.push(`il Do non è la tonica: «${await aria(60)}»`);
  if (!/nella scala/.test(await aria(62))) problems.push(`il Re non è nella scala: «${await aria(62)}»`);
  const chroma = await aria(61);
  if (!/fuori dalla scala/.test(chroma) || /vietat|errat|wrong|forbidden|sbagliat/i.test(chroma)) problems.push(`la nota cromatica è descritta male: «${chroma}»`);
  const g = await glyphs();
  if (!g.includes("filled") || !g.includes("ring")) problems.push(`mancano le forme di tonica e scala: ${[...new Set(g)]}`);

  // sovrapposizione dell'accordo, spenta di default
  await setup({ tonic: 0, id: "major" }, "Am");
  if (await page.locator("#guide .gl.square").count()) problems.push("la sovrapposizione dell'accordo è accesa di default");
  await page.locator('#guide [data-aud="chord"]').click();
  if (!(await page.locator("#guide .gl.square").count())) problems.push("la sovrapposizione accesa non segna le note dell'accordo");
  if (!/accordo Am/.test(await aria(64))) problems.push(`il Mi non dice l'accordo: «${await aria(64)}»`);
  if (!(await page.locator("#guide .gl.ring").count())) problems.push("la sovrapposizione ha nascosto la scala");
  await page.locator('#guide [data-aud="chord"]').click();
  if (await page.locator("#guide .gl.square").count()) problems.push("la sovrapposizione non si spegne");

  // il manico usa lo stesso modello, con corde e capotasto
  await page.evaluate(() => { const { prefs, S } = window.sashimi; prefs.guide = { ...prefs.guide, open: true, view: "fretboard" }; S.refresh(true); });
  const fret = page.locator('#guide rect.hit[data-s="5"][data-f="3"]');
  if (!/Sol/.test((await fret.getAttribute("aria-label")) ?? "")) problems.push(`la corda 6 al tasto 3 non è Sol: «${await fret.getAttribute("aria-label")}»`);
  await page.evaluate(() => { const { st, S } = window.sashimi; st.song.tracks[0].capo = 2; S.refresh(true); });
  if (!/La/.test((await fret.getAttribute("aria-label")) ?? "")) problems.push(`con il capotasto al 2 il tasto 3 non è La: «${await fret.getAttribute("aria-label")}»`);

  if (errors.length) problems.push(`errori di pagina: ${errors.join(" | ")}`);
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error(problems.map(p => `- ${p}`).join("\n")); process.exit(1); }
console.log("pannello: tonica e scala con forme distinte, cromatiche senza giudizio, stato dichiarata o assente, accordo a richiesta, manico con capotasto");
