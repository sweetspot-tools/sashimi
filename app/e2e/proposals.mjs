// Le modifiche ricevute: si apre un pacchetto, si legge la fiducia, si decide, si guarda il risultato e solo dopo si applica.
// Uso: node app/e2e/proposals.mjs   (avvia da sé il server di sviluppo sulla porta 5199)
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
  await page.waitForFunction(() => window.sashimi?.history?.docHistory().log.list().length === 1);

  // un pacchetto di Ada: due note cambiate in battute lontane tra loro, quindi due gruppi
  const made = await page.evaluate(() => {
    const { S, st, history: H } = window.sashimi;
    const base = structuredClone(S.originalNow()), next = structuredClone(base);
    const notes = [];
    for (const [bi, bar] of next.tracks[0].bars.entries()) for (const b of bar[0]) if (b.notes.length) { notes.push([bi, b]); break; }
    if (notes.length < 3) return { error: "il brano di prova ha poche battute con note" };
    notes[0][1].notes[0].f += 3; notes[2][1].notes[0].f += 4;
    const ada = { name: "Ada", email: "ada@example.org" }, log = new H.RevisionLog();
    log.commit(base, "auto", ada, 1);
    const r = log.commit(next, "auto", ada, 2);
    const pkg = H.buildPackage(base, [r], [], ada, undefined);
    window.__expected = [notes[0][1].notes[0].f, notes[2][1].notes[0].f, notes[0][0], notes[2][0]];
    window.__pkg = pkg;
    return { identity: pkg.identity };
  });
  if (made.error) throw new Error(made.error);

  // si apre il pacchetto da un brano che non ha ancora un'identità: la prima ricezione la dà, per titolo e autore uguali
  const opened = await page.evaluate(() => { const o = window.sashimi.history.receivePackage(window.__pkg); return "proposal" in o ? { mode: o.mode, unmappable: o.unmappable } : { refused: o.refused }; });
  if (opened.refused) problems.push(`il pacchetto è rifiutato: ${opened.refused}`);
  else if (opened.mode !== "direct" || opened.unmappable.length) problems.push(`apertura inattesa: ${JSON.stringify(opened)}`);

  await page.click('[data-tab="review"]');
  await page.click('[data-rv="sub"][data-sub="received"]');
  const card = page.locator(".rv-card");
  if (await card.count() !== 1) problems.push(`mi aspettavo una proposta, ce ne sono ${await card.count()}`);
  const trust = (await page.locator("[data-trust]").textContent()) ?? "";
  if (!/not verified/.test(trust) || !/Ada/.test(trust)) problems.push(`la fiducia non è mostrata prima di applicare: «${trust}»`);
  const badge = await page.locator(".rv-badge").count();
  if (badge !== 0) { /* la scheda attiva è quella delle ricevute: il segno sta anche lì, è discreto */ }

  const apply = page.locator('[data-rv="apply"]');
  const groups = page.locator(".rv-groups li");
  if (await groups.count() !== 2) problems.push(`mi aspettavo 2 gruppi, ce ne sono ${await groups.count()}`);
  if (!(await apply.isDisabled())) problems.push("Applica è attivo prima di ogni decisione");

  // accettare non basta: serve aver visto il risultato
  await groups.nth(0).locator('[data-d="accepted"]').click();
  if (!(await page.locator('[data-rv="apply"]').isDisabled())) problems.push("Applica si attiva senza aver guardato il confronto");

  const dlg = page.locator("dialog.compare");
  const look = async () => {
    await page.click('[data-rv="compare"]');
    await dlg.waitFor({ state: "visible", timeout: 3000 }).catch(() => problems.push("il confronto non si apre"));
    for (const mode of ["before", "after", "alternate", "stop"]) if (!(await dlg.locator(`[data-play="${mode}"]`).count())) problems.push(`manca il pulsante di ascolto ${mode}`);
    await dlg.locator('[data-play="stop"]').click();
    await dlg.locator("[data-close]").click();
  };
  await look();
  if (await page.locator('[data-rv="apply"]').isDisabled()) problems.push("Applica resta disattivo dopo aver visto il risultato");

  // una nuova decisione cambia ciò che si applicherebbe: il risultato visto non vale più
  await groups.nth(1).locator('[data-d="accepted"]').click();
  if (!(await page.locator('[data-rv="apply"]').isDisabled())) problems.push("Applica resta attivo dopo una nuova decisione senza un nuovo confronto");
  await look();

  // tutto è deciso, ma finché non si applica si può ancora cambiare idea
  if (await groups.nth(1).locator('[data-d="rejected"]').isDisabled()) problems.push("dopo l'ultima decisione non si può più cambiare idea");
  await groups.nth(1).locator('[data-d="rejected"]').click();
  if (!(await page.locator('[data-rv="apply"]').isDisabled())) problems.push("Applica resta attivo dopo aver cambiato un gruppo senza un nuovo confronto");
  await groups.nth(1).locator('[data-d="accepted"]').click();
  await look();

  const before = await page.evaluate(() => { const { st } = window.sashimi; return { dirty: st.dirty, undo: st.undo.length, versions: window.sashimi.history.docHistory().log.list().length }; });
  await page.click('[data-rv="apply"]');
  const after = await page.evaluate(() => {
    const { st, S } = window.sashimi, [f0, f2, b0, b2] = window.__expected, bars = S.originalNow().tracks[0].bars;
    const get = bi => bars[bi][0].find(b => b.notes.length).notes[0].f;
    return { first: get(b0) === f0, second: get(b2) === f2, undo: st.undo.length, dirty: st.dirty, versions: window.sashimi.history.docHistory().log.list().length, label: st.undo.at(-1)?.label };
  });
  if (!after.first) problems.push("la modifica accettata non è nel brano");
  if (!after.second) problems.push("la seconda modifica accettata non è nel brano");
  if (after.undo !== before.undo + 1) problems.push(`l'applicazione deve essere una sola modifica annullabile (${before.undo} → ${after.undo})`);
  if (!after.dirty) problems.push("dopo l'applicazione il brano non risulta modificato");
  if (after.versions <= before.versions) problems.push("l'applicazione non ha lasciato una revisione");
  await page.evaluate(() => window.sashimi.S.undo());
  const undone = await page.evaluate(() => { const { S } = window.sashimi, [f0, , b0] = window.__expected; return S.originalNow().tracks[0].bars[b0][0].find(b => b.notes.length).notes[0].f !== f0; });
  if (!undone) problems.push("annullare non toglie la modifica applicata");

  // la cronologia mostra le versioni, senza parole di Git
  await page.click('[data-rv="sub"][data-sub="history"]');
  const rows = await page.locator(".rv-row").count();
  if (rows < 2) problems.push(`la cronologia mostra ${rows} versioni, mi aspettavo almeno 2`);
  const text = (await page.locator(".rv").textContent()) ?? "";
  if (/\b(commit|hash|branch|rebase|merge|ours|theirs|head)\b/i.test(text)) problems.push(`il pannello usa una parola tecnica: ${text.match(/\b(commit|hash|branch|rebase|merge|ours|theirs|head)\b/i)[0]}`);
  if (!(await page.locator('[data-rv="return"]').count())) problems.push("manca «Return to this version»");
  await page.screenshot({ path: "/tmp/sashimi-proposals.png" });

  if (errors.length) problems.push(`errori di pagina: ${errors.join(" | ")}`);
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error(problems.map(p => `- ${p}`).join("\n")); process.exit(1); }
console.log("modifiche ricevute: aperte, decise, confrontate e applicate come una sola modifica annullabile");
