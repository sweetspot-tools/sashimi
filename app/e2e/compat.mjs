// Gli avvisi di un file importato: elenco per effetto, filtri che non tolgono nulla, numero sulla scheda, segno nell'angolo della battuta.
// Uso: node app/e2e/compat.mjs   (avvia da sé il server di sviluppo sulla porta 5197)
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

  // il pixel nell'angolo alto a destra della prima battuta: dove va il segno
  const corner = () => page.evaluate(() => {
    const { view } = window.sashimi, b = view.box(0, 0), p = view.screen(b.x1 - 9, b.top + 7), cv = view.canvas, r = cv.getBoundingClientRect(), D = devicePixelRatio;
    return [...cv.getContext("2d").getImageData(Math.round((p.x - r.left) * D), Math.round((p.y - r.top) * D), 1, 1).data].join(",");
  });
  await page.evaluate(() => { const { S, st } = window.sashimi; st.file = { name: "prova.gp5", format: "Guitar Pro 5", issues: [], source: null }; S.refresh(true); });
  await page.waitForTimeout(200);
  const before = await corner();

  await page.evaluate(() => {
    const { S, st } = window.sashimi;
    st.file = { name: "prova.gp5", format: "Guitar Pro 5", source: null, issues: [
      { level: "missing", what: "Bend non letti", count: 3, at: [[0, 0]], certainty: "unknown" },
      { level: "approx", what: "Impaginazione e layout", count: 1, at: [], certainty: "approximated" },
      { level: "approx", what: "Metadati tecnici", count: 1, at: [], certainty: "exact" },
    ] };
    S.refresh(true);
  });
  await page.waitForTimeout(200);
  if ((await corner()) === before) problems.push("il segno di compatibilità non compare nell'angolo della battuta con avvisi");

  const badge = (await page.locator("[data-tab=review]").filter({ hasText: "avvisi" }).first().textContent())?.trim();
  if (badge !== "1 avvisi") problems.push(`il numero sulla scheda è «${badge}», doveva contare solo ciò che incide sulla musica: «1 avvisi»`);

  await page.locator("[data-tab=review]").filter({ hasText: "avvisi" }).first().click();
  await page.waitForSelector(".issues");
  const heads = await page.locator("#sidebar h4").allTextContents();
  if (heads.join("|") !== "Incide sulla musica|Non musicale|Senza effetto") problems.push(`gruppi: ${heads.join("|")}`);
  const named = await page.locator("[data-issue]").first().getAttribute("aria-label");
  if (named !== "Incide sulla musica: Bend non letti, 3") problems.push(`nome accessibile: ${named}`);

  // un filtro restringe la vista e non toglie nulla; il numero sulla scheda non cambia
  await page.locator("[data-impact=silent]").click();
  if ((await page.locator("[data-impact=silent]").getAttribute("aria-pressed")) !== "false") problems.push("il filtro non risulta spento");
  const count = await page.locator(".issuecount").textContent();
  if (count?.trim() !== "Mostrati 2 di 3") problems.push(`conteggio: ${count}`);
  const badge2 = (await page.locator("[data-tab=review]").filter({ hasText: "avvisi" }).first().textContent())?.trim();
  if (badge2 !== "1 avvisi") problems.push("il filtro ha cambiato il numero sulla scheda");
  await page.locator("[data-impact=silent]").click();
  if ((await page.locator(".issuecount").textContent())?.trim() !== "Mostrati 3 di 3") problems.push("riaccendere il filtro non riporta tutto");

  // con tastiera: i filtri sono bottoni raggiungibili
  await page.locator("[data-impact=musical]").focus();
  await page.keyboard.press("Space");
  if ((await page.locator("[data-impact=musical]").getAttribute("aria-pressed")) !== "false") problems.push("Spazio non attiva il filtro");

  // senza elementi che incidono sulla musica non c'è né numero né segno
  await page.evaluate(() => { const { S, st } = window.sashimi; st.file.issues = st.file.issues.slice(1); S.refresh(true); });
  await page.waitForTimeout(200);
  if ((await corner()) !== before) problems.push("il segno resta senza elementi che incidono sulla musica");
  if (await page.locator("#doc [data-tab=review]").count()) problems.push("il numero resta senza elementi che incidono sulla musica");

  if (errors.length) problems.push(`errori nella pagina: ${errors.join(" | ")}`);
} catch (e) {
  problems.push(String(e));
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error("FALLITO:\n- " + problems.join("\n- ")); process.exit(1); }
console.log("compat: ok");
