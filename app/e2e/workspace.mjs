// Il posto di lavoro: cambiare profilo non muove cursore, selezione né vista, fermare la musica non sposta il cursore di scrittura,
// e solo "Porta il cursore dove suona la musica" lo sposta. Uso: node app/e2e/workspace.mjs   (avvia da sé il server di sviluppo sulla porta 5200)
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
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(URL);
  await page.waitForFunction(() => window.sashimi?.cmd);
  const state = () => page.evaluate(() => { const { st, prefs } = window.sashimi; return { cur: { ...st.cur }, anchor: st.anchor && { ...st.anchor }, zoom: prefs.zoom, view: prefs.view, tab: prefs.tab, profile: prefs.profile, sidebarOpen: prefs.sidebarOpen, undo: st.undo.length, author: prefs.author.name }; });

  await page.evaluate(() => { const { S, st, prefs } = window.sashimi; S.goTo(0, 2); st.anchor = { track: 0, bar: 1, voice: 0, beat: 0, s: 0 }; prefs.zoom = 130; prefs.view = "score"; prefs.tab = "review"; });
  const before = await state();
  for (const id of ["profTop", "profSide"]) {
    await page.evaluate(i => window.sashimi.cmd(i).run(), id);
    const now = await state();
    const want = id === "profTop" ? "horizontal" : "sidebar";
    if (now.profile !== want || now.sidebarOpen !== (want === "sidebar")) problems.push(`${id}: profilo o barra laterale sbagliati (${now.profile}, ${now.sidebarOpen})`);
    for (const k of ["cur", "anchor", "zoom", "view", "tab", "undo", "author"]) if (JSON.stringify(now[k]) !== JSON.stringify(before[k])) problems.push(`${id}: ${k} è cambiato da ${JSON.stringify(before[k])} a ${JSON.stringify(now[k])}`);
  }

  // la musica suona su un'altra battuta: fermarla non sposta il cursore
  await page.evaluate(() => { window.sashimi.st.play = { bar: 1, tick: 0 }; });
  await page.evaluate(() => window.sashimi.player.onStop());
  if ((await state()).cur.bar !== before.cur.bar) problems.push("fermare la musica ha spostato il cursore di scrittura");
  // senza musica in corso il comando non è disponibile
  if (!(await page.evaluate(() => window.sashimi.cmd("cursorToPlayback").off?.()))) problems.push("cursorToPlayback è disponibile senza musica in corso");
  await page.evaluate(() => { window.sashimi.st.play = { bar: 1, tick: 0 }; window.sashimi.cmd("cursorToPlayback").run(); });
  const moved = await state();
  if (moved.cur.bar !== 1 || moved.anchor !== null) problems.push(`cursorToPlayback: cursore ${JSON.stringify(moved.cur)}, selezione ${JSON.stringify(moved.anchor)}`);
  // che cosa si vede di una traccia è personale: il comando scrive nelle preferenze e il documento non cambia
  const shown = await page.evaluate(() => {
    const { st, prefs, cmd } = window.sashimi, t = st.song.tracks[0], doc = t.show, undo = st.undo.length;
    cmd("showTab").run();
    return { id: t.id, doc, docAfter: t.show, choice: prefs.trackShow[t.id], undoSame: st.undo.length === undo, dirty: st.dirty, on: cmd("showTab").on() };
  });
  if (shown.choice !== "tab" || !shown.on) problems.push(`showTab non scrive la scelta personale: ${JSON.stringify(shown)}`);
  if (shown.docAfter !== shown.doc || !shown.undoSame || shown.dirty) problems.push(`showTab ha cambiato il documento: ${JSON.stringify(shown)}`);

  // un segno di velocità vicino al cursore non cambia la scheda aperta: mette solo un punto sulla scheda Composizione
  await page.evaluate(() => { const { S, st, prefs } = window.sashimi; st.anchor = null; S.goTo(0, 0); prefs.profile = "sidebar"; prefs.sidebarOpen = true; prefs.tab = "track"; prefs.tabHidden = []; prefs.tabOrder = []; S.edit("test", () => { st.song.bars[0].tempo = 100; }); });
  const tabs = () => page.evaluate(() => ({ active: document.querySelector("#sidebar [role=tab][aria-selected=true]")?.dataset.tab, hinted: [...document.querySelectorAll("#sidebar .tabs [role=tab].hint")].map(b => b.dataset.tab), all: [...document.querySelectorAll("#sidebar .tabs [role=tab]")].map(b => b.dataset.tab), pane: !!document.querySelector("#sidebar .body .pane") }));
  let tb = await tabs();
  if (tb.active !== "track" || !tb.hinted.includes("composition") || tb.hinted.includes("track")) problems.push(`schede con un tempo vicino: ${JSON.stringify(tb)}`);
  if (tb.all.join() !== "notation,track,composition,review") problems.push(`ordine delle schede: ${tb.all}`);
  await page.evaluate(() => window.sashimi.cmd("showProperties").run());
  tb = await tabs();
  if (tb.active !== "composition") problems.push(`showProperties non apre Composizione: ${JSON.stringify(tb)}`);
  // la scheda Traccia mostra i modi di vedere la traccia
  await page.click("#sidebar [data-tab=track]");
  if (!(await page.locator("#sidebar [data-cmd=showTab]").count())) problems.push("la scheda Traccia non ha i pulsanti di visualizzazione");
  // spostare e nascondere le schede
  await page.evaluate(() => { const { prefs, S } = window.sashimi; prefs.tabOrder = ["review", "track", "composition", "notation"]; prefs.tabHidden = ["track"]; S.refresh(); });
  tb = await tabs();
  if (tb.all.join() !== "review,composition,notation") problems.push(`schede con ordine scelto e una nascosta: ${tb.all}`);
  await page.evaluate(() => { const { prefs, S } = window.sashimi; prefs.tabOrder = []; prefs.tabHidden = []; prefs.tab = "track"; S.refresh(); });
  // una scorciatoia cambiata si usa subito e si ripristina
  await page.evaluate(() => window.sashimi.cmd("shortcuts").run());
  await page.click("[data-rebind=search]");
  await page.keyboard.press("Control+Shift+KeyP");
  const key = await page.evaluate(() => window.sashimi.cmd("search").key);
  if (key !== "Ctrl+Shift+p") problems.push(`scorciatoia non cambiata: ${key}`);
  await page.click("[data-keys-reset]");
  if ((await page.evaluate(() => window.sashimi.cmd("search").key)) !== "Ctrl+k") problems.push("le scorciatoie non tornano quelle di partenza");
  await page.keyboard.press("Escape");

  // il riquadro delle tracce: trascinato in basso diventa una striscia da 30px con la sola traccia attiva, e si ricorda dopo il ricaricamento
  const ov = () => page.evaluate(() => { const o = document.getElementById("overview"); return { h: Math.round(o.getBoundingClientRect().height), rows: o.querySelectorAll(".ovhead[data-track]").length, strip: !!o.querySelector("#ovstrip"), open: window.sashimi.prefs.overviewOpen, saved: window.sashimi.prefs.overview }; });
  await page.evaluate(() => { const { prefs, S } = window.sashimi; prefs.overviewOpen = true; prefs.overview = 172; S.refresh(true); });
  let o = await ov();
  if (o.h !== 172 || o.rows < 2 || o.strip) problems.push(`riquadro aperto: ${JSON.stringify(o)}`);
  const grip = await page.locator("#overview-grip").boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 400, { steps: 8 });
  await page.mouse.up();
  o = await ov();
  if (o.h !== 30 || o.rows !== 0 || !o.strip || o.open !== false || o.saved !== 172) problems.push(`striscia dopo il trascinamento: ${JSON.stringify(o)}`);
  await page.reload();
  await page.waitForFunction(() => window.sashimi?.cmd);
  o = await ov();
  if (o.h !== 30 || !o.strip || o.open !== false) problems.push(`la striscia non resta dopo il ricaricamento: ${JSON.stringify(o)}`);
  // da tastiera: Invio riapre, Su ingrandisce di 16, Giù rimpicciolisce di 16
  await page.focus("#overview-grip");
  await page.keyboard.press("Enter");
  o = await ov();
  if (o.h !== 172 || o.strip) problems.push(`Invio non riapre il riquadro: ${JSON.stringify(o)}`);
  await page.keyboard.press("ArrowUp");
  if ((await ov()).h !== 188) problems.push("Freccia su non ingrandisce di 16px");
  await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
  if ((await ov()).h !== 156) problems.push("Freccia giù non rimpicciolisce di 16px");
  await page.keyboard.press("Enter");
  if ((await ov()).h !== 30) problems.push("Invio non riduce a striscia");
  await page.keyboard.press("Enter");
  // riordino: Alt+freccia sul nome della traccia, e trascinamento tra le righe
  const names = () => page.evaluate(() => window.sashimi.st.song.tracks.map(t => t.name));
  const first = await names();
  await page.focus('#overview .ovhead [data-tr="0"]');
  await page.keyboard.press("Alt+ArrowDown");
  const after = await names();
  if (after[1] !== first[0] || after[0] !== first[1]) problems.push(`Alt+Giù non sposta la traccia: ${first} -> ${after}`);
  if (!(await page.evaluate(() => document.activeElement?.matches('[data-tr="1"]')))) problems.push("dopo Alt+Giù il fuoco non resta sulla traccia spostata");
  await page.keyboard.press("Alt+ArrowUp");
  if ((await names()).join() !== first.join()) problems.push("Alt+Su non rimette la traccia al suo posto");
  const a = await page.locator('#overview .ovhead [data-tr="0"]').boundingBox(), b = await page.locator('#overview .ovhead[data-track="1"]').boundingBox();
  await page.mouse.move(a.x + 10, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 10, b.y + b.height - 2, { steps: 6 });
  const dropline = await page.locator(".dropline").count();
  await page.mouse.up();
  const dragged = await names();
  if (!dropline) problems.push("il trascinamento di una traccia non mostra la linea di rilascio");
  if (dragged[1] !== first[0]) problems.push(`il trascinamento non sposta la traccia: ${first} -> ${dragged}`);

  // riga di stato col movimento, pausa che tiene la posizione, stato delle uscite
  const withNotes = await page.evaluate(() => { const { S, st } = window.sashimi; st.anchor = null; const b = st.song.tracks[0].bars.findIndex(c => c[0]?.some(x => x.notes.length)); S.goTo(0, b); S.refresh(true); return b; });
  const line = await page.evaluate(() => document.getElementById("statusline").innerText);
  if (!new RegExp(`Bar ${withNotes + 1} of \\d+`).test(line) || !/Beat \d+ of \d+/.test(line)) problems.push(`riga di stato senza battuta e movimento: ${line}`);
  if (!/Audio ready/.test(await page.locator("#outstate").innerText())) problems.push("lo stato delle uscite non dice Audio ready");
  if (await page.locator("#outstate").getAttribute("data-bad") !== "false") problems.push("lo stato delle uscite risulta in errore");
  await page.evaluate(() => window.sashimi.cmd("play").run());
  await page.waitForFunction(() => window.sashimi.player.playing && window.sashimi.st.play);
  await page.waitForTimeout(600);
  await page.evaluate(() => window.sashimi.cmd("pause").run());
  const paused = await page.evaluate(() => { const { player, st, cmd } = window.sashimi; return { playing: player.playing, paused: player.paused, play: st.play && { ...st.play }, on: cmd("pause").on(), cur: { ...st.cur } }; });
  if (paused.playing || !paused.paused || !paused.play || paused.play.bar !== paused.paused.bar || !paused.on) problems.push(`pausa: ${JSON.stringify(paused)}`);
  if (paused.cur.bar !== withNotes) problems.push(`la pausa ha spostato il cursore di scrittura: ${JSON.stringify(paused.cur)}`);
  if (!(await page.locator("#app [data-cmd=pause]").first().getAttribute("aria-pressed"))?.includes("true")) problems.push("il pulsante Pausa non risulta premuto");
  await page.evaluate(() => window.sashimi.cmd("play").run());
  await page.waitForFunction(() => window.sashimi.player.playing);
  if (await page.evaluate(() => window.sashimi.player.paused !== null)) problems.push("riprendere non toglie la pausa");
  await page.evaluate(() => window.sashimi.cmd("pause").run());
  await page.evaluate(() => window.sashimi.player.stop());
  const stopped = await page.evaluate(() => ({ paused: window.sashimi.player.paused, play: window.sashimi.st.play }));
  if (stopped.paused !== null || stopped.play !== null) problems.push(`fermare in pausa non azzera la posizione: ${JSON.stringify(stopped)}`);

  // indicatori contestuali: un gruppetto per categoria vicino alla battuta attiva, che si apre con un clic e sparisce mentre suona
  await page.evaluate(() => { const { S, st, prefs } = window.sashimi; prefs.profile = "sidebar"; st.anchor = null; S.goTo(0, 1); S.edit("prova", () => { const b = st.song.bars[1]; b.tempo = 90; b.key = 2; b.section = "Strofa"; b.repeatStart = true; st.song.tracks[0].bars[1] = [[{ d: 4, notes: [{ s: 0, f: 0 }] }]]; }); });
  await page.waitForFunction(() => window.sashimi.cluster().length >= 2);
  const chips = await page.evaluate(() => window.sashimi.cluster().map(k => ({ category: k.ind.category, count: k.ind.count, detail: k.ind.detail.length })));
  if (chips.length !== 2 || chips[0].category !== "events" || chips[0].count < 4 || chips[1].category !== "state") problems.push(`indicatori: ${JSON.stringify(chips)}`);
  await page.screenshot({ path: process.env.SHOT ?? "/tmp/indicators.png" });
  const pos = await page.evaluate(() => { const { view, cluster } = window.sashimi, k = cluster()[0], p = view.screen(k.x + 4, k.y + 4); return p; });
  const curBefore = await page.evaluate(() => ({ ...window.sashimi.st.cur }));
  await page.mouse.click(pos.x, pos.y);
  const menu = await page.evaluate(() => [...document.querySelectorAll(".menu.ctx button")].map(b => b.textContent));
  if (!menu.some(x => /Tempo/.test(x)) || menu.length < 8) problems.push(`il gruppetto non apre il menu della battuta: ${menu.join("|")}`);
  if (JSON.stringify(await page.evaluate(() => ({ ...window.sashimi.st.cur }))) !== JSON.stringify(curBefore)) problems.push("il clic sul gruppetto ha spostato il cursore");
  await page.keyboard.press("Escape");
  await page.evaluate(async () => { window.sashimi.player.playing = true; window.sashimi.view.draw(); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); });
  if (await page.evaluate(() => window.sashimi.cluster().length)) problems.push("il gruppetto non sparisce mentre suona");
  await page.evaluate(() => { window.sashimi.player.playing = false; window.sashimi.view.draw(); });

  // battute per sistema: con 4 fisse i sistemi sono ceil(battute/4) e ogni sistema comincia ogni 4 battute; automatico riporta l'impaginazione da sé
  await page.evaluate(() => { const { st, S, view } = window.sashimi; for (const b of st.song.bars) { delete b.ending; delete b.repeatStart; delete b.repeatEnd; } S.refresh(true); });
  const layout = () => page.evaluate(() => { const { st, view } = window.sashimi; return { n: st.song.bars.length, starts: view.systems.map(s => s.from), per: st.perSystem }; });
  const auto = await layout();
  await page.evaluate(() => window.sashimi.cmd("perSystem4").run());
  const four = await layout();
  if (four.per !== 4 || four.starts.length !== Math.ceil(four.n / 4) || four.starts.some((f, i) => f !== i * 4)) problems.push(`4 battute per sistema: ${JSON.stringify(four)}`);
  if (!(await page.evaluate(() => window.sashimi.cmd("perSystem4").on()))) problems.push("il comando 4 battute per sistema non risulta attivo");
  await page.evaluate(() => window.sashimi.cmd("perSystem2").run());
  const two = await layout();
  if (two.starts.length !== Math.ceil(two.n / 2)) problems.push(`2 battute per sistema: ${JSON.stringify(two)}`);
  await page.evaluate(() => window.sashimi.cmd("perSystemAuto").run());
  if (JSON.stringify((await layout()).starts) !== JSON.stringify(auto.starts)) problems.push("automatico non riporta l'impaginazione di prima");
  // è temporaneo: non si salva nelle preferenze
  await page.evaluate(() => window.sashimi.cmd("perSystem3").run());
  if (await page.evaluate(() => JSON.stringify(window.sashimi.prefs).includes("perSystem"))) problems.push("perSystem finisce nelle preferenze");
  await page.evaluate(() => window.sashimi.cmd("perSystemAuto").run());
  await page.evaluate(() => { const { st, S } = window.sashimi; st.song.bars[5].ending = [1]; st.song.bars[6].ending = [2]; S.refresh(true); window.sashimi.cmd("perSystem3").run(); });
  const withEnding = await layout();
  if (withEnding.starts.includes(6) || !withEnding.starts.includes(7)) problems.push(`un finale è stato diviso dal suo gruppo: ${JSON.stringify(withEnding.starts)}`);
  await page.evaluate(() => { const { st, S } = window.sashimi; delete st.song.bars[5].ending; delete st.song.bars[6].ending; window.sashimi.cmd("perSystemAuto").run(); });
  // scala dell'interfaccia: non tocca lo zoom della partitura; si azzera con un comando
  const zoomBefore = await page.evaluate(() => window.sashimi.prefs.zoom);
  await page.evaluate(() => window.sashimi.cmd("uiScaleUp").run());
  await page.waitForFunction(() => window.sashimi.prefs.uiScale > 1);
  const scaled = await page.evaluate(() => ({ ui: window.sashimi.prefs.uiScale, zoom: window.sashimi.prefs.zoom }));
  if (Math.abs(scaled.ui - 1.1) > 1e-9 || scaled.zoom !== zoomBefore) problems.push(`scala interfaccia: ${JSON.stringify(scaled)} con zoom iniziale ${zoomBefore}`);
  await page.evaluate(() => window.sashimi.cmd("uiScaleReset").run());
  await page.waitForFunction(() => window.sashimi.prefs.uiScale === 1);
  if (await page.evaluate(() => window.sashimi.prefs.zoom) !== zoomBefore) problems.push("azzerare la scala dell'interfaccia ha cambiato lo zoom");

  // partitura scura: la carta cambia colore e torna com'era
  const paperPx = () => page.evaluate(async () => {
    const { view } = window.sashimi; view.draw(); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const c = document.querySelector("canvas"), r = c.getBoundingClientRect(), D = devicePixelRatio, p = view.screen(2, 2);
    return [...c.getContext("2d").getImageData(Math.round((p.x - r.left) * D), Math.round((p.y - r.top) * D), 1, 1).data.slice(0, 3)];
  });
  const lightPaper = await paperPx();
  await page.evaluate(() => window.sashimi.cmd("scoreDark").run());
  const darkPaper = await paperPx();
  if (!(darkPaper[0] < 80 && lightPaper[0] > 200)) problems.push(`partitura scura: carta ${lightPaper} poi ${darkPaper}`);
  await page.evaluate(() => window.sashimi.cmd("scoreDark").run());
  if (JSON.stringify(await paperPx()) !== JSON.stringify(lightPaper)) problems.push("la carta non torna chiara");

  // pannello laterale: a destra di norma, a sinistra su richiesta; stretto, sta sopra la partitura
  await page.evaluate(() => { window.sashimi.cmd("profSide").run(); });
  const sideX = () => page.evaluate(() => { const a = document.getElementById("app"), sb = document.getElementById("sidebar").getBoundingClientRect(), m = document.getElementById("middle").getBoundingClientRect(); return { side: a.dataset.side, mode: a.dataset.sidemode, right: sb.left > m.left + m.width / 2 }; });
  const sideRight = await sideX();
  if (sideRight.side !== "right" || !sideRight.right) problems.push(`pannello a destra: ${JSON.stringify(sideRight)}`);
  await page.evaluate(() => window.sashimi.cmd("sideLeft").run());
  const sideLeft = await sideX();
  if (sideLeft.side !== "left" || sideLeft.right) problems.push(`pannello a sinistra: ${JSON.stringify(sideLeft)}`);
  await page.evaluate(() => window.sashimi.cmd("sideLeft").run());
  const vp = page.viewportSize();
  await page.setViewportSize({ width: 700, height: vp?.height ?? 720 });
  await page.waitForFunction(() => document.getElementById("app").dataset.sidemode === "overlay");
  await page.setViewportSize({ width: 1400, height: vp?.height ?? 720 });
  await page.waitForFunction(() => document.getElementById("app").dataset.sidemode === "dock");
  if (vp) await page.setViewportSize(vp);

  // schermi ad alta densità: la tela ha un pixel per pixel del dispositivo e la stanghetta resta netta
  for (const dpr of [1, 1.5, 2]) {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 700 }, deviceScaleFactor: dpr }), p2 = await ctx.newPage();
    await p2.goto(URL); await p2.waitForFunction(() => window.sashimi?.cmd); await p2.waitForTimeout(400);
    const r = await p2.evaluate(() => {
      const { view } = window.sashimi, bx = view.box(0, 1), c = document.querySelector("canvas"), D = devicePixelRatio, rect = c.getBoundingClientRect(), s = view.screen(bx.x0, bx.tabTop + 12);
      const x = Math.round((s.x - rect.left) * D), y = Math.round((s.y - rect.top) * D), row = c.getContext("2d").getImageData(x - 8, y, 17, 1).data;
      const dark = []; for (let i = 0; i < 17; i++) dark.push(row[i * 4] < 200);
      return { D, back: [c.width, c.height], want: [Math.round(rect.width * D), Math.round(rect.height * D)], min: Math.min(...Array.from({ length: 17 }, (_, i) => row[i * 4])), spread: dark.filter(Boolean).length };
    });
    if (r.back[0] !== r.want[0] || r.back[1] !== r.want[1]) problems.push(`alta densità ${dpr}: tela ${r.back} invece di ${r.want}`);
    if (r.min > 140 || r.spread > Math.ceil(dpr * 2) + 1) problems.push(`alta densità ${dpr}: stanghetta sfocata ${JSON.stringify(r)}`);
    await ctx.close();
  }
  // struttura indipendente: con l'impostazione spenta niente da attivare o staccare, quella già indipendente resta e si può riunire
  const rules = () => page.evaluate(() => { const { cmd, st } = window.sashimi; return { structure: st.song.structure ?? "shared", enable: !cmd("enableIndependent").off(), detach: !cmd("detachTrack").off(), back: !cmd("returnToShared").off() }; });
  await page.evaluate(() => { window.sashimi.prefs.allowIndependent = false; delete window.sashimi.st.song.structure; });
  const off = await rules();
  if (off.enable || off.detach || off.back) problems.push(`struttura con impostazione spenta: ${JSON.stringify(off)}`);
  await page.evaluate(() => { window.sashimi.prefs.allowIndependent = true; });
  const on = await rules();
  if (!on.enable || on.detach || on.back) problems.push(`struttura con impostazione accesa: ${JSON.stringify(on)}`);
  await page.evaluate(() => window.sashimi.cmd("enableIndependent").run());
  const enabled = await rules();
  if (enabled.structure !== "independent" || enabled.enable || !enabled.detach || !enabled.back) problems.push(`struttura dopo l'attivazione: ${JSON.stringify(enabled)}`);
  await page.evaluate(() => window.sashimi.cmd("undo").run());
  if ((await rules()).structure !== "shared") problems.push("annullare non riporta la struttura condivisa");
  await page.evaluate(() => window.sashimi.cmd("redo").run());
  await page.evaluate(() => { window.sashimi.prefs.allowIndependent = false; });
  const kept = await rules();
  if (kept.structure !== "independent" || kept.detach || kept.enable || !kept.back) problems.push(`struttura già indipendente con impostazione spenta: ${JSON.stringify(kept)}`);
  await page.evaluate(() => window.sashimi.cmd("returnToShared").run());
  if ((await rules()).structure !== "shared") problems.push("tornare alla struttura condivisa non funziona");
  // la casella nelle impostazioni
  await page.evaluate(() => window.sashimi.cmd("settings").run());
  await page.check("dialog [data-do=independent]");
  if (!(await page.evaluate(() => window.sashimi.prefs.allowIndependent))) problems.push("la casella delle impostazioni non accende il consenso");
  await page.keyboard.press("Escape");
  await page.evaluate(() => { window.sashimi.prefs.allowIndependent = false; });
  // multitraccia di esecuzione: ritornelli espansi, sola lettura, e il ritorno al punto scritto dice il giro
  await page.evaluate(() => { const { st, S, cmd } = window.sashimi; S.goTo(0, 0); window.sashimi.prefs.view = "track"; document.getElementById("score-scroll").scrollTop = 0; for (const b of st.song.bars) { delete b.ending; delete b.repeatStart; delete b.repeatEnd; } st.song.bars[0].repeatStart = true; st.song.bars[1].repeatEnd = 2; S.refresh(true); window.sashimi.written = st.song.bars.length; });
  const written = await page.evaluate(() => window.sashimi.written);
  await page.evaluate(() => window.sashimi.cmd("viewPerformance").run());
  const expanded = await page.evaluate(() => window.sashimi.view.song.bars.length);
  if (expanded !== written + 2) problems.push(`esecuzione: ${expanded} battute disegnate invece di ${written + 2}`);
  const undoBefore = await page.evaluate(() => window.sashimi.st.undo.length);
  await page.evaluate(() => document.getElementById("score-scroll").focus());
  await page.keyboard.press("5");
  const refused = await page.evaluate(() => ({ undo: window.sashimi.st.undo.length, hint: document.getElementById("statusline").textContent }));
  if (refused.undo !== undoBefore || !/read-only/.test(refused.hint)) problems.push(`esecuzione: un tasto ha scritto o non ha avvisato ${JSON.stringify(refused)}`);
  const cellAt = i => page.evaluate(n => { const { view } = window.sashimi, b = view.box(0, n), p = view.screen(b.x0 + 12, (b.staffTop ?? b.tabTop) + 6); return p; }, i);
  let at = await cellAt(2);
  await page.mouse.click(at.x, at.y);
  const picked = await page.evaluate(() => ({ cell: window.sashimi.st.perfCell, hint: document.getElementById("statusline").textContent, bar: window.sashimi.st.cur.bar }));
  if (picked.cell !== 2 || !/bar 1, pass 2/.test(picked.hint)) problems.push(`esecuzione: la battuta scelta ${JSON.stringify(picked)}`);
  await page.mouse.dblclick(at.x, at.y);
  const back = await page.evaluate(() => ({ mode: window.sashimi.st.mode, bar: window.sashimi.st.cur.bar, hint: document.getElementById("statusline").textContent }));
  if (back.mode !== "written" || back.bar !== 0 || !/pass 2/.test(back.hint)) problems.push(`esecuzione: il doppio clic non torna al punto scritto ${JSON.stringify(back)}`);
  await page.evaluate(() => window.sashimi.cmd("viewPerformance").run());
  at = await cellAt(3);
  await page.mouse.click(at.x, at.y, { button: "right" });
  const items = await page.evaluate(() => [...document.querySelectorAll(".menu.ctx button")].map(b => b.textContent));
  if (items.length !== 1 || !/Edit at written position/.test(items[0])) problems.push(`esecuzione: il menu ${JSON.stringify(items)}`);
  await page.click(".menu.ctx button");
  const viaMenu = await page.evaluate(() => ({ mode: window.sashimi.st.mode, bar: window.sashimi.st.cur.bar, hint: document.getElementById("statusline").textContent }));
  if (viaMenu.mode !== "written" || viaMenu.bar !== 1 || !/pass 2/.test(viaMenu.hint)) problems.push(`esecuzione: la voce del menu ${JSON.stringify(viaMenu)}`);
  await page.keyboard.press("5");
  if ((await page.evaluate(() => window.sashimi.st.undo.length)) !== undoBefore + 1) problems.push("tornati allo scritto la tastiera non scrive");
  await page.evaluate(() => { const { st, S } = window.sashimi; delete st.song.bars[0].repeatStart; delete st.song.bars[1].repeatEnd; S.refresh(true); });
  // multitraccia di esecuzione da tastiera: frecce sulle battute suonate, Home e End, Invio torna allo scritto, Esc toglie la scelta
  await page.evaluate(() => { const { st, S, prefs, cmd } = window.sashimi; prefs.view = "track"; prefs.zoom = 300; st.song.bars[0].repeatStart = true; st.song.bars[1].repeatEnd = 3; S.goTo(0, 0); S.refresh(true); cmd("viewPerformance").run(); document.getElementById("score-scroll").scrollTop = 0; document.getElementById("score-scroll").focus(); });
  const pk = () => page.evaluate(() => ({ cell: window.sashimi.st.perfCell, mode: window.sashimi.st.mode, top: document.getElementById("score-scroll").scrollTop, hint: document.getElementById("statusline").textContent, n: window.sashimi.playedRows().length }));
  await page.keyboard.press("ArrowRight");
  let kb = await pk();
  if (kb.cell !== 0 || !/bar 1, pass 1/.test(kb.hint)) problems.push(`esecuzione da tastiera: prima freccia ${JSON.stringify(kb)}`);
  await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight");
  kb = await pk();
  if (kb.cell !== 2 || !/bar 1, pass 2/.test(kb.hint)) problems.push(`esecuzione da tastiera: la terza cella ${JSON.stringify(kb)}`);
  await page.keyboard.press("ArrowLeft");
  if ((await pk()).cell !== 1) problems.push("esecuzione da tastiera: freccia sinistra");
  await page.keyboard.press("End");
  kb = await pk();
  if (kb.cell !== kb.n - 1) problems.push(`esecuzione da tastiera: End ${JSON.stringify(kb)}`);
  const scrollable = await page.evaluate(() => { const sc = document.getElementById("score-scroll"); return sc.scrollHeight - sc.clientHeight; });
  const endTop = kb.top;
  if (scrollable < 100 || endTop < 200) problems.push(`esecuzione da tastiera: la vista non segue l'ultima cella (scorre ${endTop} su ${scrollable})`);
  await page.keyboard.press("Home");
  kb = await pk();
  if (kb.cell !== 0 || kb.top > endTop - 100) problems.push(`esecuzione da tastiera: Home non riporta la vista in alto ${JSON.stringify(kb)} dopo ${endTop}`);
  // la testina sta nella cella che suona: all'ultima battuta suonata la vista scende, anche se la sua battuta scritta è in cima
  const follow = await page.evaluate(() => { const { st, S, player, playedRows } = window.sashimi; delete st.song.bars[1].repeatEnd; st.song.bars[7].repeatEnd = 3; S.refresh(true); const rows = playedRows(), cell = rows.find(r => r.bar === 0 && r.pass === 3); document.getElementById("score-scroll").scrollTop = 0; player.onPosition(cell.bar, 0, cell.start + 0.01); return { top: document.getElementById("score-scroll").scrollTop, written: cell.bar, index: rows.indexOf(cell) }; });
  if (follow.top < 200) problems.push(`esecuzione: la testina non porta la vista alla cella che suona ${JSON.stringify(follow)}`);
  await page.evaluate(() => { const { st, S } = window.sashimi; st.play = null; st.song.bars[1].repeatEnd = 3; delete st.song.bars[7].repeatEnd; S.refresh(true); });
  await page.keyboard.press("Escape");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  kb = await pk();
  if (kb.cell !== null || kb.mode !== "performance") problems.push(`esecuzione da tastiera: Esc ${JSON.stringify(kb)}`);
  await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  const enter = await page.evaluate(() => ({ mode: window.sashimi.st.mode, bar: window.sashimi.st.cur.bar, hint: document.getElementById("statusline").textContent }));
  if (enter.mode !== "written" || enter.bar !== 0 || !/pass 2/.test(enter.hint)) problems.push(`esecuzione da tastiera: Invio ${JSON.stringify(enter)}`);
  await page.evaluate(() => { const { st, S, prefs } = window.sashimi; delete st.song.bars[0].repeatStart; delete st.song.bars[1].repeatEnd; prefs.zoom = 100; S.refresh(true); });
  // mappa a corsie: due gruppi con misure diverse si allineano solo al punto di sincronia; chiudere una corsia si ricorda
  await page.evaluate(() => { const { st, S, prefs } = window.sashimi; prefs.overviewOpen = true; prefs.collapsedGroups = []; st.song.groups = [{ id: "Chitarre", ts: [4, 4], bars: 8, tracks: [0, 1] }, { id: "Ritmica", ts: [3, 4], bars: 8, tracks: [2] }]; st.song.anchors = [{ at: { Chitarre: 0, Ritmica: 0 } }, { at: { Chitarre: 4, Ritmica: 4 } }]; S.refresh(true); });
  await page.waitForSelector("#ovlanes");
  const laneState = () => page.evaluate(() => ({ lanes: document.querySelectorAll(".ovlane").length, rows: document.querySelectorAll(".ovlanerow").length, sums: document.querySelectorAll(".ovsum").length, anchors: document.querySelectorAll(".ovanchor").length, saved: [...window.sashimi.prefs.collapsedGroups] }));
  const openLanes = await laneState();
  if (openLanes.lanes !== 2 || openLanes.rows !== 3 || openLanes.sums !== 0 || openLanes.anchors !== 2) problems.push(`corsie aperte: ${JSON.stringify(openLanes)}`);
  const xs = await page.evaluate(() => { const row = n => document.querySelectorAll(".ovlane")[n].querySelector(".ovlanerow"); const at = (r, i) => r.querySelectorAll(".ovc")[i].getBoundingClientRect().left; return { a1: at(row(0), 1), b1: at(row(1), 1), a4: at(row(0), 4), b4: at(row(1), 4) }; });
  if (Math.abs(xs.a4 - xs.b4) > 0.6 || Math.abs(xs.a1 - xs.b1) < 2) problems.push(`allineamento delle corsie: ${JSON.stringify(xs)}`);
  await page.screenshot({ path: process.env.SHOT_LANES ?? "/tmp/lanes.png" });
  const laneChips = await page.evaluate(() => [...document.querySelectorAll(".ovlane")].map(l => [...l.querySelectorAll(".ovlsec")].map(c => ({ t: c.textContent, x: Math.round(c.getBoundingClientRect().left), w: Math.round(c.getBoundingClientRect().width) }))));
  if (!laneChips[0].length || laneChips[0].length !== laneChips[1].length || laneChips[0][0].t !== laneChips[1][0].t) problems.push(`corsie: le sezioni non si vedono su ogni corsia ${JSON.stringify(laneChips)}`);
  if (laneChips[0].length > 1 && laneChips[0][1].x === laneChips[1][1].x) problems.push(`corsie: la seconda sezione sta allo stesso x su due corsie con misure diverse ${JSON.stringify(laneChips)}`);
  const tempoLane = () => page.evaluate(() => ({ open: document.querySelector('#ovlanes [data-tlane="tempo"]')?.getAttribute("aria-expanded"), segs: document.querySelectorAll("#ovlanes .ovtempo").length, saved: window.sashimi.prefs.lanesOpen.join() }));
  const tl0 = await tempoLane();
  if (tl0.open !== "false" || tl0.segs !== 0) problems.push(`corsie: il tempo parte chiuso ${JSON.stringify(tl0)}`);
  await page.click('#ovlanes [data-tlane="tempo"]');
  const tl1 = await tempoLane();
  if (tl1.open !== "true" || tl1.segs < 2 || tl1.saved !== "tempo") problems.push(`corsie: aprire il tempo ${JSON.stringify(tl1)}`);
  await page.locator("#ovlanes .ovtempo").first().click();
  await page.fill('dialog input[name="bpm"]', "77");
  await page.press('dialog input[name="bpm"]', "Enter");
  if ((await page.evaluate(() => window.sashimi.st.song.bars[0].tempo)) !== 77 || (await page.evaluate(() => document.querySelector("#ovlanes .ovtempo").textContent)) !== "♩ = 77") problems.push("corsie: scrivere il tempo da una corsia");
  await page.evaluate(() => window.sashimi.S.undo());
  await page.click('#ovlanes [data-tlane="tempo"]');
  if ((await tempoLane()).open !== "false") problems.push("corsie: richiudere il tempo");

  await page.click('[data-lane="Chitarre"]');
  const closed = await laneState();
  if (closed.sums !== 1 || closed.rows !== 2 || closed.saved.join() !== "Chitarre") problems.push(`corsia chiusa: ${JSON.stringify(closed)}`);
  await page.click('[data-lane="Chitarre"]');
  if ((await laneState()).saved.length !== 0) problems.push("riaprire la corsia non la toglie dall'elenco");
  await page.evaluate(() => { const { st, S } = window.sashimi; delete st.song.groups; delete st.song.anchors; S.refresh(true); });
  await page.waitForSelector("#ovgrid");
  // anteprima di stampa: le pagine seguono l'impaginazione, le scelte entrano nel documento e si annullano, il file non si scrive nel browser
  await page.evaluate(() => window.sashimi.cmd("printPreview").run());
  await page.waitForSelector("dialog.printpreview[open] .pp-page");
  const pp = () => page.evaluate(() => {
    const figs = [...document.querySelectorAll(".pp-page svg")], { st, buildPrint } = window.sashimi;
    return {
      pages: figs.length, count: document.querySelector(".pp-count").textContent, print: st.song.print ? JSON.parse(JSON.stringify(st.song.print)) : null,
      expected: buildPrint(st.song, st.song.print ?? { paper: "A4", orientation: "portrait", margins: { top: 15, right: 15, bottom: 15, left: 15 }, scale: 1, header: { title: true, artist: true, pageNumbers: true }, scope: "all", show: {} }, st.cur.track).pages.length,
      boxes: figs.map(f => f.getAttribute("viewBox")), bad: figs.filter(f => !f.querySelector("path,text,line,rect:not(:first-child)")).length,
      parsed: figs.map(f => new DOMParser().parseFromString(f.outerHTML, "image/svg+xml").querySelector("parsererror") === null).every(Boolean),
      empty: !!document.querySelector(".pp-empty"), exportOff: document.querySelector('[data-pp="export"]').disabled,
    };
  });
  const ppFirst = await pp();
  if (ppFirst.pages < 1 || ppFirst.pages !== ppFirst.expected || ppFirst.bad || !ppFirst.parsed) problems.push(`anteprima: ${JSON.stringify(ppFirst)}`);
  if (!ppFirst.boxes.every(b => b === "0 0 595.28 841.89")) problems.push(`anteprima: la pagina A4 non misura 595.28 x 841.89: ${ppFirst.boxes[0]}`);
  if (process.env.PP_OUT) {
    const { mkdirSync, writeFileSync } = await import("node:fs");
    mkdirSync(process.env.PP_OUT, { recursive: true });
    const svgs = await page.evaluate(() => [...document.querySelectorAll(".pp-page svg")].map(f => f.outerHTML));
    svgs.forEach((x, i) => writeFileSync(`${process.env.PP_OUT}/page${i + 1}.svg`, x));
  }
  const undoPre = await page.evaluate(() => window.sashimi.st.undo.length);
  await page.selectOption('dialog.printpreview select[name="orientation"]', "landscape");
  const ppLand = await pp();
  if (ppLand.print?.orientation !== "landscape" || !ppLand.boxes.every(b => b === "0 0 841.89 595.28") || ppLand.pages !== ppLand.expected) problems.push(`anteprima in orizzontale: ${JSON.stringify(ppLand)}`);
  await page.fill('dialog.printpreview input[name="scale"]', "200");
  await page.press('dialog.printpreview input[name="scale"]', "Tab");
  const ppBig = await pp();
  if (ppBig.print?.scale !== 2 || ppBig.pages < ppLand.pages || ppBig.pages !== ppBig.expected) problems.push(`anteprima a scala doppia: ${JSON.stringify(ppBig)}`);
  if ((await page.evaluate(() => window.sashimi.st.undo.length)) <= undoPre) problems.push("anteprima: le scelte non entrano nella cronologia");
  await page.selectOption('dialog.printpreview select[name="scope"]', "tracks");
  const ppNone = await pp();
  if (!ppNone.empty || !ppNone.exportOff || ppNone.pages !== 0 || ppNone.print?.scope?.tracks?.length !== 0) problems.push(`anteprima senza tracce: ${JSON.stringify(ppNone)}`);
  await page.check('dialog.printpreview input[name="track"][value="0"]');
  await page.selectOption('dialog.printpreview select[name="show-0"]', "tab");
  const ppOne = await pp();
  if (ppOne.pages < 1 || ppOne.print?.scope?.tracks?.join() !== "0" || ppOne.print?.show?.[0] !== "tab" || ppOne.exportOff) problems.push(`anteprima su una traccia: ${JSON.stringify(ppOne)}`);
  await page.click('[data-pp="export"]');
  const note = await page.textContent("dialog.printpreview .pp-note");
  if (!/app, not in the browser/.test(note ?? "")) problems.push(`anteprima: nel browser l'esportazione dice ${JSON.stringify(note)}`);
  await page.keyboard.press("Escape");
  await page.waitForSelector("dialog.printpreview", { state: "detached", timeout: 2000 }).catch(() => problems.push("anteprima: Esc non la chiude"));
  await page.evaluate(() => { const { S } = window.sashimi; for (let i = 0; i < 20; i++) S.undo(); });
  if ((await page.evaluate(() => window.sashimi.st.song.print ?? null)) !== null) problems.push("anteprima: annullando le scelte il documento non torna senza impostazioni di stampa");
  // corsia del tempo: chiusa mostra il riassunto, aperta i tratti; scrivere un valore passa dalla cronologia; si ricorda
  await page.evaluate(() => { const { st, S, prefs } = window.sashimi; prefs.overviewOpen = true; prefs.lanesOpen = []; st.cur.track = 0; st.cur.bar = 0; S.refresh(true); });
  await page.waitForSelector('[data-tlane="tempo"]');
  const tl = () => page.evaluate(() => ({
    expanded: document.querySelector('[data-tlane="tempo"]').getAttribute("aria-expanded"), segs: [...document.querySelectorAll(".ovtempo")].map(x => x.textContent), sum: document.querySelector(".ovlsum")?.textContent ?? null,
    saved: JSON.parse(localStorage.getItem("sashimi.prefs")).lanesOpen, tempos: window.sashimi.st.song.bars.map(b => b.tempo ?? null),
  }));
  const tClosed = await tl();
  if (tClosed.expanded !== "false" || tClosed.segs.length !== 0 || !/^♩ = \d+(–\d+)?$/.test(tClosed.sum ?? "")) problems.push(`corsia del tempo chiusa: ${JSON.stringify(tClosed)}`);
  await page.click('[data-tlane="tempo"]');
  const tOpen = await tl();
  if (tOpen.expanded !== "true" || tOpen.segs.length < 2 || tOpen.sum !== null || tOpen.saved.join() !== "tempo") problems.push(`corsia del tempo aperta: ${JSON.stringify(tOpen)}`);
  const geo = await page.evaluate(() => { const lane = document.querySelector(".ovtempo").getBoundingClientRect(), cell = document.querySelector('.cells[data-t="0"]').getBoundingClientRect(), now = document.querySelector("#ovnow").getBoundingClientRect(); return { gap: cell.top - lane.bottom, nowOff: Math.abs(now.top - (cell.top + 2)) }; });
  if (geo.gap < 0 || geo.nowOff > 1.5) problems.push(`corsia del tempo: le righe delle tracce non sono sotto di lei o il cursore è fuori posto ${JSON.stringify(geo)}`);
  const undoT = await page.evaluate(() => window.sashimi.st.undo.length);
  await page.locator(".ovtempo").first().click();
  await page.fill('dialog input[name="bpm"]', "90");
  await page.press('dialog input[name="bpm"]', "Enter");
  const tSet = await tl();
  if (tSet.tempos[0] !== 90 || tSet.segs[0] !== "♩ = 90" || (await page.evaluate(() => window.sashimi.st.undo.length)) !== undoT + 1) problems.push(`corsia del tempo: scrivere il valore ${JSON.stringify(tSet)}`);
  await page.evaluate(() => window.sashimi.S.undo());
  if ((await tl()).tempos[0] === 90) problems.push("corsia del tempo: annullare non toglie il valore");
  await page.focus('[data-tlane="tempo"]');
  await page.keyboard.press("Enter");
  const tShut = await tl();
  if (tShut.expanded !== "false" || tShut.saved.length !== 0 || !tShut.sum) problems.push(`corsia del tempo: richiudere da tastiera ${JSON.stringify(tShut)}`);

  // Le schede dei documenti: una per composizione, con punto delle modifiche, traccia, zoom e scorrimento propri.
  await page.setViewportSize({ width: 1100, height: 520 });
  await page.evaluate(() => { const { S, st, prefs } = window.sashimi; prefs.view = "score"; prefs.zoom = 200; S.goTo(0, 0); S.edit("titolo", () => { st.song.title = "Primo"; }); S.refresh(true); });
  const maxScroll = await page.evaluate(() => { const sc = document.getElementById("score-scroll"); sc.scrollTop = 140; return sc.scrollTop; });
  if (maxScroll < 100) problems.push(`schede: la pagina non scorre abbastanza per provare lo scorrimento (${maxScroll})`);
  const strip = () => page.evaluate(() => ({ hidden: document.getElementById("doctabs").hidden, tabs: [...document.querySelectorAll("#doctabs .doctab")].map(x => ({ title: x.querySelector(".ttl").textContent, dot: !!x.querySelector(".dot"), on: x.classList.contains("on") })) }));
  const oneTab = await strip();
  if (!oneTab.hidden) problems.push("schede: con un solo documento la barra dovrebbe stare nascosta");
  await page.evaluate(() => { const { st, prefs, load } = window.sashimi; const song = structuredClone(st.song); song.title = "Secondo"; load({ name: "secondo.score", song, format: "score", issues: [], source: { path: "/tmp/secondo.score", format: "score", version: "1", fingerprint: "00" } }, undefined, { tab: true }); prefs.zoom = 100; window.sashimi.S.refresh(true); });
  const twoTabs = await strip();
  if (twoTabs.hidden || twoTabs.tabs.length !== 2 || twoTabs.tabs[0].title !== "Primo" || twoTabs.tabs[1].title !== "Secondo" || !twoTabs.tabs[0].dot || twoTabs.tabs[1].dot || !twoTabs.tabs[1].on) problems.push(`schede: aperte due, barra sbagliata ${JSON.stringify(twoTabs)}`);
  await page.click('#doctabs .doctab:nth-child(1) [data-doctab]');
  const back1 = await page.evaluate(() => ({ zoom: window.sashimi.prefs.zoom, top: document.getElementById("score-scroll").scrollTop, title: window.sashimi.st.song.title }));
  if (back1.title !== "Primo" || back1.zoom !== 200 || Math.abs(back1.top - maxScroll) > 2) problems.push(`schede: tornando alla prima non tornano titolo, zoom e scorrimento ${JSON.stringify(back1)} contro ${maxScroll}`);
  await page.click('#doctabs .doctab:nth-child(2) [data-doctab]');
  const back2 = await page.evaluate(() => ({ zoom: window.sashimi.prefs.zoom, title: window.sashimi.st.song.title }));
  if (back2.title !== "Secondo" || back2.zoom !== 100) problems.push(`schede: tornando alla seconda ${JSON.stringify(back2)}`);
  // trascinare la seconda a sinistra della prima
  const box = sel => page.locator(sel).boundingBox();
  const b1 = await box('#doctabs .doctab:nth-child(1)'), b2 = await box('#doctabs .doctab:nth-child(2)');
  await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2);
  await page.mouse.down();
  await page.mouse.move(b2.x + b2.width / 2 - 20, b2.y + b2.height / 2, { steps: 4 });
  await page.mouse.move(b1.x + 6, b1.y + b1.height / 2, { steps: 8 });
  await page.mouse.up();
  const swapped = await strip();
  if (swapped.tabs.map(x => x.title).join() !== "Secondo,Primo" || !swapped.tabs[0].on) problems.push(`schede: trascinare non cambia l'ordine ${JSON.stringify(swapped)}`);
  // Ctrl+w sulla scheda con modifiche chiede conferma; annullare la lascia, confermare la chiude
  await page.click('#doctabs .doctab:nth-child(2) [data-doctab]');
  await page.keyboard.press("Control+w");
  if (!(await page.locator("dialog[open]").count())) problems.push("schede: Ctrl+w su un documento modificato non chiede conferma");
  await page.click("dialog[open] button:not(.primary)");
  if ((await strip()).tabs.length !== 2) problems.push("schede: annullare la chiusura non lascia la scheda");
  await page.keyboard.press("Control+w");
  await page.click("dialog[open] [data-yes]");
  const closedOne = await strip();
  if (closedOne.tabs.length !== 1 || closedOne.tabs[0].title !== "Secondo" || !closedOne.hidden) problems.push(`schede: dopo la chiusura ${JSON.stringify(closedOne)}`);
  // il clic centrale chiude subito una scheda senza modifiche, e chiusa l'ultima ne resta una nuova
  await page.evaluate(() => { const { st, load } = window.sashimi; const song = structuredClone(st.song); song.title = "Terzo"; load({ name: "terzo.score", song, format: "score", issues: [], source: { path: "/tmp/terzo.score", format: "score", version: "1", fingerprint: "01" } }, undefined, { tab: true }); });
  await page.click('#doctabs .doctab:nth-child(2) [data-doctab]', { button: "middle" });
  const midClose = await page.evaluate(() => ({ n: window.sashimi.tabs().tabs.length, title: window.sashimi.st.song.title, dialogs: document.querySelectorAll("dialog[open]").length }));
  if (midClose.n !== 1 || midClose.title !== "Secondo" || midClose.dialogs) problems.push(`schede: clic centrale ${JSON.stringify(midClose)}`);
  await page.keyboard.press("Control+w");
  const lastGone = await page.evaluate(() => ({ n: window.sashimi.tabs().tabs.length, dialogs: document.querySelectorAll("dialog[open]").length, title: window.sashimi.st.song.title }));
  if (lastGone.n !== 1 || lastGone.title === "Secondo") problems.push(`schede: chiusa l'ultima non ne nasce una nuova ${JSON.stringify(lastGone)}`);
  // lo stesso file non si apre due volte: la seconda apertura porta davanti la scheda che c'è
  const twice = await page.evaluate(() => { const { st, load, tabs } = window.sashimi; const open = () => load({ name: "x.score", song: structuredClone(st.song), format: "score", issues: [], source: { path: "/tmp/x.score", format: "score", version: "1", fingerprint: "02" } }, undefined, { tab: true }); const a = open(), b = open(); return { a, b, n: tabs().tabs.length, hint: document.getElementById("statusline").textContent }; });
  if (!twice.a || twice.b || twice.n !== 1 || !/già aperto/.test(twice.hint)) problems.push(`schede: lo stesso file aperto due volte ${JSON.stringify(twice)}`);
  if (errors.length) problems.push(`errori nella pagina: ${errors.join("; ")}`);
} finally {
  await browser.close();
  stop();
}
if (problems.length) { console.error(problems.join("\n")); process.exit(1); }
console.log("posto di lavoro: il profilo non muove nulla e il cursore segue la musica solo su richiesta");
