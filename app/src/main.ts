import "@vexflow-fonts/bravura/index.css";
import "./style.css";
import * as S from "./state";
import { G, display, voiceFocus } from "./render";
import { st, prefs } from "./state";
import { setScoreDark } from "./ink";
import { appliedScale, applyUiScale } from "./uiscale";
import { TAB_IDS, afterStop, hintTabs, moveTab, overviewPx, resizeOverview, scoreZoom, showOf, sideMode, sidebarTab, stepOverview, supportsOf, toggleOverview, trackDropIndex, visibleTabs, withTabHidden } from "./workspace";
import { buildPrint } from "./printpages";
import { commentsAt, nearby } from "./nearby";
import { type Category, type Indicator, indicatorsAt } from "./indicators";
import { groupsAt } from "./experiments/selector";
import { ex } from "./experiments/store";
import { trackPaneHtml } from "./trackpane";
import { outputLabel, statusKinds, statusPass } from "./status";
import { Duration, KEY_NAMES, barTicks, beatTicks, fretted, pitchName, voiceTicks } from "./model";
import { type PerfCell, cellAt, performanceRows, performanceSong, stepCell } from "./performance";
import { Command, moveTrack, applyKeys, cmd, commands, enabled, keyLabel, keyName, tip } from "./commands";
import { registerAssistant } from "./ai";
import { confirmDialog, form, h, message, setSearchIcon } from "./dialogs";
import { badgeHtml, issuesHtml, toggleImpact } from "./compatview";
import { indicatorBars, Impact } from "./compat";
import { MAX_BPM, MIN_BPM, segmentText, setTempo, tempoSegments, toggleOpen } from "./automation";
import { openCompare } from "./history/compareView";
import { receivePackage, reviewChange, reviewClick, reviewHtml, sendPackage } from "./history/reviewPanel";
import { beginHistory } from "./history/lifecycle";
import { buildPackage } from "./history/package";
import { RevisionLog } from "./history/revisions";
import { docHistory } from "./history/session";
import { player } from "./player";
import { afterStop as afterPracticeStop, hooks as practiceHooks, practiceStatus } from "./practicemode";
import { cursorKey, transport } from "./transport";
import { trackDialog } from "./track";
import { Box, ScoreView } from "./view";
import { CELL, drawOverview, markOverview, playOverview, resetOverview, stripHtml } from "./overview";
import { initOpen, load } from "./open";
import { installConsolidationHost } from "./closehost";
import { setHeldOnlyHere } from "./recoverysession";
import { drawSessionMarks, groupMarkers, markers, markersHtml } from "./markers";
import { exportSource } from "./experiments/exportSource";
import { session } from "./savefile";
import { resetTabs, setHooks, syncTab, tabs as docTabs } from "./docs";
import { bindTabs, tabsHtml } from "./doctabs";
import { activateTab, moveTabTo, onSwapped, requestClose } from "./tabactions";
import * as docs from "./docs";
import { customizing, fold, initCustomize, paletteHtml as customPalette, resetTools, setIcons, toggleCustomize, toolMenu } from "./customize";
import { drawPanel, followPanel, rollAtPoint } from "./panel";
import { type Item, MENU, openContext } from "./context";
import { hue, linkedImpact, sections } from "./sections";
import { performance_ } from "./audio";
import { applySwitch, switchPlan } from "./experiments/playback";
import { drawScopeCue, initExperimentUi, updateSquare } from "./experiments/ui";
import { getLocalePref, setLocale, t, type LocalePref } from "./i18n";
import { Play, Search, Settings, Square, createElement, type IconNode } from "lucide";
import { LUCIDE, lucide } from "./icons";
import { mascotSrc } from "./mascot";
import { initTooltips } from "./tooltip";
import { TOP_IDS } from "./toolbar";
import { openSettings } from "./settings";

const $ = (id: string) => document.getElementById(id)!;
const app = $("app"), scroller = $("score-scroll"), scoreEl = $("score");

/* ---------- icone ---------- */
const measure = document.createElement("canvas").getContext("2d")!;
const iconCache = new Map<string, string>();
const STROKE_H = new Set([G.downBow, G.upBow]);
const DYN = new Set(Object.values(G.dyn));
/** Centra un glifo Bravura in un riquadro 20×20 usando il suo ingombro reale. */
function glyphIcon(ch: string) {
  const hit = iconCache.get(ch);
  if (hit) return hit;
  measure.font = "100px Bravura";
  const m = measure.measureText(ch), w = m.actualBoundingBoxLeft + m.actualBoundingBoxRight, t = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
  // le due pennate (giù e su) hanno la stessa altezza: il glifo "su" è molto più alto di quello "giù" a parità di corpo
  const k = Math.min(17 / t, 18 / w, STROKE_H.has(ch) ? 12 / t : DYN.has(ch) ? 0.18 : 0.3), x = 10 - ((m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 2) * k, y = 10 + ((m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2) * k;
  const s = `<svg viewBox="0 0 20 20" aria-hidden="true"><text class="m" font-size="${(100 * k).toFixed(1)}" x="${x.toFixed(1)}" y="${y.toFixed(1)}">${ch}</text></svg>`;
  iconCache.set(ch, s);
  return s;
}
const SHAPES: Record<string, string> = {
  customize: "M4 16l1-4 8.5-8.5 3 3L8 15zM12 5l3 3",
  undo: "M5 8h7a4 4 0 0 1 0 8H8M8 4 4 8l4 4", redo: "M15 8H8a4 4 0 0 0 0 8h4M12 4l4 4-4 4",
  cut: "M6 4l8 9M14 4l-8 9M5 13a2 2 0 1 0 .1 0M15 13a2 2 0 1 0 .1 0", copy: "M7 7h9v9H7zM4 13V4h9", paste: "M6 5H4v12h12V5h-2M7 3h6v4H7z",
  toStart: "M5 4v12M15 4l-7 6 7 6z", toEnd: "M15 4v12M5 4l7 6-7 6z", prevBar: "M13 4l-7 6 7 6z", nextBar: "M7 4l7 6-7 6z",
  loop: "M4 9a5 5 0 0 1 5-4h6M12 2l3 3-3 3M16 11a5 5 0 0 1-5 4H5M8 18l-3-3 3-3", metro: "M7 3h6l3 14H4zM10 13l5-8",
  play: "M6 3l11 7-11 7z", stop: "M5 5h10v10H5z", sidebar: "M3 4h14v12H3zM8 4v12", "panel-instrument": "M2 6h16M2 10h16M2 14h16M6 4v12M12 4v12", "panel-keyboard": "M3 4h14v12H3zM7.7 4v12M12.3 4v12M6.5 4v6h2.4V4M11.1 4v6h2.4V4", "panel-roll": "M3 3v14h14M6 13h4M9 9.5h5M13 6h4", search: "M9 4a5 5 0 1 0 .1 0M13 13l4 4",
  slideShift: "M4 15L16 5", slideLegato: "M4 16L16 9M4 8q6-6 12-3", slideIn: "M3 15l8-5M14 8a2 2 0 1 0 .1 0", slideOut: "M9 10l8 5M6 8a2 2 0 1 0 .1 0",
  bend: "M4 16q9 0 9-11M10 8l3-4 3 4", vib: "M3 10q2-4 4 0t4 0 4 0 2-2", vibWide: "M2 10q2.5-8 5 0t5 0 5 0", tie: "M3 7q7 8 14 0",
  cresc: "M16 5L4 10l12 5", dim: "M4 5l12 5-12 5", double: "M8 3v14M12 3v14", repStart: "M5 3v14M8.5 3v14M13 8v.1M13 12v.1", repEnd: "M15 3v14M11.5 3v14M7 8v.1M7 12v.1",
  insBar: "M4 3v14M16 3v14M10 7v6M7 10h6", delBar: "M4 3v14M16 3v14M7 10h6", addBar: "M5 3v14M13 6v8M9 10h8", strUp: "M10 16V4M5 9l5-5 5 5", strDown: "M10 4v12M5 11l5 5 5-5",
};
const icon = (c: Command) => {
  if (LUCIDE[c.id]) return lucide(LUCIDE[c.id], ["toStart", "toEnd", "prevBar", "nextBar"].includes(c.id) ? "solid" : "");
  const shape = SHAPES[c.id];
  if (shape) return `<svg viewBox="0 0 20 20" class="shape${["toStart", "toEnd", "prevBar", "nextBar", "play", "stop"].includes(c.id) ? " solid" : ""}" aria-hidden="true"><path d="${shape}"/></svg>`;
  return c.glyph ? glyphIcon(c.glyph) : `<span class="ti">${h(c.text ?? c.label)}</span>`;
};
const btn = (id: string) => { const c = cmd(id); return `<button type="button" data-cmd="${id}" aria-label="${h(c.label.replace("…", ""))}" title="${h(tip(c))}">${icon(c)}</button>`; };
const btns = (...ids: string[]) => ids.map(btn).join("");

/* ---------- menu ---------- */
const MENUS: [string, string[]][] = [
  ["menu.file", ["new", "open", "-", "save", "saveAs", "saveTemplate", "-", "printPreview", "pdf", "midi", "-", "closeTab"]],
  ["menu.edit", ["undo", "redo", "-", "cut", "copy", "copyAll", "paste", "pasteBlock", "-", "selectBar", "selectAll", "-", "insBeat", "delBeat"]],
];
function setLang(locale: LocalePref) {
  setLocale(locale);
  prefs.locale = getLocalePref();
  S.savePrefs();
  redrawLang();
}
function redrawLang() {
  openMenu = -1;
  drawMenubar();
  drawToolbar();
  drawTransport();
  S.refresh();
}
document.addEventListener("open-settings", () => openSettings(setLang));
document.addEventListener("locale-change", redrawLang);
const ico = (i: IconNode) => { const e = createElement(i); e.setAttribute("class", "shape"); e.setAttribute("aria-hidden", "true"); return e.outerHTML; };
const drawMenubar = () => {
  $("menubar").innerHTML = `<div class="brand"><img id="app-mascot" class="app-mark" src="${mascotSrc(prefs.theme)}" width="24" height="24" alt="Sashimi"></div><nav role="menubar" class="words">${MENUS.map(([key], i) => (key === "menu.help" ? "" : `<button type="button" role="menuitem" aria-haspopup="true" aria-expanded="false" data-menu="${i}">${t(key as any)}</button>`)).join("")}</nav><div class="doc" id="doc"></div>`;
};
initTooltips();
drawMenubar();
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => S.refresh());

/* ---------- barre ---------- */
const paletteHtml = () => customPalette(btns);
setIcons(id => icon(cmd(id)));
setSearchIcon(icon);
initCustomize([$("palette-top"), $("sidebar")]);
document.addEventListener("click", e => { if ((e.target as Element).closest("[data-resettools]")) resetTools(); });
let topKey = "";
function drawTopPalette() {
  const html = prefs.profile === "horizontal" ? paletteHtml() : "";
  if (html !== topKey) $("palette-top").innerHTML = topKey = html;
}
const seg = (ids: [string, string][]) => `<div class="seg">${ids.map(([id, l]) => `<button type="button" data-cmd="${id}" title="${h(tip(cmd(id)))}" aria-label="${h(l)}">${LUCIDE[id] ? lucide(LUCIDE[id]) : l}</button>`).join("")}</div>`;

const TAB_LABEL: Record<string, "tab.notation" | "tab.track" | "tab.composition" | "tab.review"> = { notation: "tab.notation", track: "tab.track", composition: "tab.composition", review: "tab.review" };
const field = (label: string, html: string) => `<label class="f"><span>${label}</span>${html}</label>`;
let sideKey = "";
function drawSidebar() {
  const tabs = visibleTabs(prefs), tab = sidebarTab(prefs, null);
  const hints = new Set(hintTabs(nearby(st.song, st.cur, st.file?.issues ?? []), tab));
  const b = st.song.bars[st.cur.bar];
  let body = "";
  if (tab === "notation") body = paletteHtml();
  if (tab === "track") {
    const tr = st.song.tracks[st.cur.track];
    body = trackPaneHtml(tr, tr ? display.of(tr) : "both", tr ? supportsOf(tr) : [], { both: cmd("showBoth").label, staff: cmd("showStaff").label, tab: cmd("showTab").label });
  }
  if (tab === "composition") {
    const secs = sections(S.snap).filter(x => x.name);
    body = `<div class="pane"><section class="card"><h3>Canzone</h3>${field(t("sidebar.title"), `<input data-f="title" value="${h(st.song.title)}">`)}${field(t("sidebar.artist"), `<input data-f="artist" value="${h(st.song.artist)}">`)}
      </section><section class="card here"><h3>Posizione</h3><p class="where">Battuta ${st.cur.bar + 1} di ${st.song.bars.length}${(sections(S.snap).find(x => st.cur.bar >= x.from && st.cur.bar <= x.to)?.name) ? ` · ${h(sections(S.snap).find(x => st.cur.bar >= x.from && st.cur.bar <= x.to)!.name!)}` : ""}</p>
      <div class="kv"><span>Tempo</span><button type="button" data-cmd="ts">${b.ts.join("/")}</button><span>Tonalità</span><button type="button" data-cmd="key" title="${h(KEY_NAMES.find(k => k[0] === b.key)![1])}">${h(KEY_NAMES.find(k => k[0] === b.key)![1])}</button><span>Velocità</span><button type="button" data-cmd="tempo">${h(tempoText(st.cur.bar))}</button></div></section><section class="card"><h3>Struttura</h3>${secs.length ? `<ul class="secs">${secs.map(o => `<li><button type="button" data-goto="${o.from}" style="--h:${hue(o)}" title="${o.count > 1 ? (o.nth > 1 ? `Ripetizione ${o.nth} di ${o.count}: ogni modifica vale anche per le altre occorrenze; si sgancia dal menu del tasto destro. ` : `Originale, ripetuta ${o.count - 1} volt${o.count > 2 ? "e" : "a"}: ogni modifica vale anche per le ripetizioni. `) : o.twin ? "Uguale a un'altra sezione, ma non collegata. " : ""}Doppio clic per selezionare, trascina per spostare (con Ctrl per ripeterla)" class="${st.cur.bar >= o.from && st.cur.bar <= o.to ? "sel" : ""}"><span><b>${h(o.name!)}</b>${o.count > 1 ? `<i class="times">${o.nth}/${o.count}</i>` : o.twin ? `<i class="times free">=</i>` : ""}</span><small>batt. ${o.from === o.to ? o.from + 1 : `${o.from + 1}–${o.to + 1}`}</small><small class="at">${startOf(o.from)}</small></button></li>`).join("")}</ul>` : "<p>Nessuna sezione. Aggiungine una dalla battuta attiva.</p>"}<button type="button" class="wbtn" data-cmd="arrange">Montaggio…</button></section>
      </div>`;
  }
  if (tab === "review") body = `<div class="pane">${st.file ? `<h3>File aperto</h3><p class="fname">${h(st.file.name)}<br>${h(st.file.format)}</p>${issuesHtml(st.file.issues)}` : ""}${sessionMarksHtml()}${reviewHtml()}</div>`;
  const editing = customizing(), shown = new Set(tabs), off = editing ? TAB_IDS.filter(id => !shown.has(id) && (id !== "notation" || prefs.profile === "sidebar")) : [];
  const tools = (id: string, on: boolean) => editing ? `<span class="tabtools"><button type="button" data-tabmove="${id}:-1" aria-label="${h(t("tabs.left"))}" title="${h(t("tabs.left"))}">‹</button><button type="button" data-tabmove="${id}:1" aria-label="${h(t("tabs.right"))}" title="${h(t("tabs.right"))}">›</button><button type="button" data-tabhide="${id}:${on ? 1 : 0}" aria-label="${h(t(on ? "tabs.hide" : "tabs.show"))}" title="${h(t(on ? "tabs.hide" : "tabs.show"))}">${on ? "−" : "+"}</button></span>` : "";
  const html = `<div class="tabs${editing ? " editing" : ""}" role="tablist">${off.map(id => `<span class="tabslot off"><button type="button" role="tab" data-tab="${id}" aria-selected="false" disabled>${t(TAB_LABEL[id])}</button>${tools(id, false)}</span>`).join("")}${tabs.map(id => `<span class="tabslot"><button type="button" role="tab" data-tab="${id}" aria-selected="${id === tab}"${hints.has(id) ? ' class="hint"' : ""}>${t(TAB_LABEL[id])}${hints.has(id) ? `<i class="dot" aria-hidden="true"></i><span class="sr">${h(t("tab.hint"))}</span>` : ""}</button>${tools(id, true)}</span>`).join("")}</div><div class="body">${body}</div>`;
  if (html === sideKey) return;
  const sb = $("sidebar"), top = sb.querySelector(".body")?.scrollTop ?? 0, same = sb.dataset.tab === tab;
  sideKey = html;
  sb.dataset.tab = tab;
  sb.innerHTML = html;
  if (same) sb.querySelector(".body")!.scrollTop = top;
}
$("sidebar").addEventListener("change", e => {
  if (reviewChange(e)) return;
  const el = e.target as HTMLInputElement, f = el.dataset.f, v = el.value;
  if (!f) return;
  S.edit("Proprietà", () => {
    if (f === "title") st.song.title = v;
    if (f === "artist") st.song.artist = v;
  });
});
const live = (e: Event) => {
  const el = e.target as HTMLInputElement, k = el.dataset.live as "volume" | "pan" | undefined;
  if (!k) return;
  S.setTrackFlag(+(el.dataset.t ?? st.cur.track), k, +el.value, false);
  player.mix();
};
$("sidebar").addEventListener("click", e => {
  if (reviewClick(e)) return;
  const t = e.target as Element, g = t.closest<HTMLElement>("[data-goto]");
  const is = t.closest<HTMLElement>("[data-issue]");
  const impact = t.closest<HTMLElement>("[data-impact]");
  if (impact) { toggleImpact(impact.dataset.impact as Impact); S.refresh(); return; }
  if (t.closest("[data-compare]")) {
    const was = st.saved;
    if (!was || !was.bars.length) message("Confronto", "Non c'è ancora uno stato salvato con cui confrontare.");
    else openCompare(was, S.originalNow(), ["Ultimo salvataggio", "Ora"]);
  }
  const mk = t.closest<HTMLElement>("[data-bar][data-track]");
  if (mk && !is && !g) { S.goTo(+mk.dataset.track!, +mk.dataset.bar!); return; }
  if (is) {
    const at = st.file!.issues[+is.dataset.issue!].at;
    const nx = at.find(([a, b]) => a > st.cur.track || (a === st.cur.track && b > st.cur.bar)) ?? at[0];
    if (nx) S.goTo(nx[0], nx[1]);
  }
  if (g && !dragged) goSection(+g.dataset.goto!);
  dragged = false;
});
/* Trascinando una sezione dell'elenco la si sposta nel brano; con Ctrl se ne aggiunge una ripetizione. */
let dragged = false;
$("sidebar").addEventListener("pointerdown", e => {
  const el = (e.target as Element).closest<HTMLElement>(".secs [data-goto]");
  if (!el || e.button) return;
  const list = el.closest("ul")!, idx = (b: HTMLElement) => sections(S.snap).findIndex(x => x.from === +b.dataset.goto!);
  const i = idx(el), x0 = e.clientX, y0 = e.clientY, box = el.getBoundingClientRect(), line = document.createElement("i");
  let ghost: HTMLElement | null = null, to: number | null = null;
  line.className = "dropline"; dragged = false;
  const mv = (ev: PointerEvent) => {
    if (!ghost) {
      if (Math.abs(ev.clientY - y0) < 5 && Math.abs(ev.clientX - x0) < 5) return;
      ghost = document.createElement("ul"); ghost.className = "secs ghost secghost"; ghost.append(el.closest("li")!.cloneNode(true)); ghost.style.width = `${box.width}px`;
      document.body.append(ghost, line); el.classList.add("lifted"); dragged = true;
    }
    ghost.style.left = `${box.left}px`; ghost.style.top = `${box.top + ev.clientY - y0}px`;
    const body = list.closest<HTMLElement>(".body")!, R = body.getBoundingClientRect();
    if (ev.clientY > R.bottom - 20) body.scrollTop += 8; else if (ev.clientY < R.top + 20) body.scrollTop -= 8;
    const items = [...list.querySelectorAll<HTMLElement>("[data-goto]")], L = list.getBoundingClientRect();
    to = null; line.hidden = true;
    if (ev.clientX < L.left - 40 || ev.clientX > L.right + 40) return;
    const near = items.map(b => ({ b, r: b.getBoundingClientRect() })).sort((p, q) => Math.abs(p.r.top + p.r.height / 2 - ev.clientY) - Math.abs(q.r.top + q.r.height / 2 - ev.clientY))[0];
    const after = ev.clientY > near.r.top + near.r.height / 2;
    to = idx(near.b) + (after ? 1 : 0);
    line.hidden = false;
    Object.assign(line.style, { left: `${near.r.left}px`, top: `${(after ? near.r.bottom + 1 : near.r.top - 3)}px`, width: `${near.r.width}px`, height: "3px" });
  };
  const end = (ev: PointerEvent) => {
    removeEventListener("pointermove", mv); removeEventListener("pointerup", end); removeEventListener("pointercancel", end);
    ghost?.remove(); line.remove(); el.classList.remove("lifted");
    if (!ghost || ev.type !== "pointerup" || to === null) return;
    if (ev.ctrlKey) S.addSection(i, to); else S.moveSection(i, to);
    // si va a vedere dove è finita, nella partitura e nella panoramica
    lastScroll = here(); view.showAtTop(st.cur.track, st.cur.bar);
    const cell = $("overview").querySelector<HTMLElement>(`[data-h="${st.cur.bar}"]`), ov = $("overview");
    if (cell) ov.scrollLeft = Math.max(0, cell.offsetLeft - 330 - 3 * cell.offsetWidth);
  };
  addEventListener("pointermove", mv); addEventListener("pointerup", end); addEventListener("pointercancel", end);
});
/** Un clic porta alla sezione, due la selezionano. L'elenco può ridisegnarsi tra i due, quindi li si conta qui. */
let lastSection = { bar: -1, at: 0 };
function goSection(bar: number) {
  const now = performance.now(), twice = lastSection.bar === bar && now - lastSection.at < 450;
  lastSection = { bar: twice ? -1 : bar, at: now };
  if (twice) return S.selectBars(...S.sectionAt(bar));
  st.cur.bar = bar;
  S.moveBar(0);
}
/** Il tempo in vigore su una battuta come si scrive in partitura: unità, valore e, se c'è, dove arriva. */
const tempoText = (bar: number) => { const at = Math.min(bar, st.song.bars.length - 1); const seg = tempoSegments(st.song.bars).find(x => x.fromBar <= at && at <= x.toBar); return seg ? segmentText(seg) : "♩ = 120"; };

const drawToolbar = () => {
  const hid = new Set(customizing() ? [] : prefs.topHidden), ok = (ids: string[]) => ids.filter(i => !hid.has(i));
  const group = (ids: string[]) => (ok(ids).length ? btns(...ok(ids)) : "");
  const pick = (pairs: [string, string][]) => { const p = pairs.filter(([id]) => !hid.has(id)); return p.length ? seg(p) : ""; };
  const sep = (...parts: string[]) => parts.filter(Boolean).join('<i class="sep"></i>');
  const left = sep(group(["sidebar"]), group(["undo", "redo"]), group(["cut", "copy", "paste"]),
    pick([["viewTrack", t("toolbar.track")], ["viewScore", t("toolbar.score")]]) + pick([["showStaff", t("toolbar.notes")], ["showBoth", t("toolbar.notesTab")], ["showTab", t("toolbar.tab")]]),
    group(["panel-roll", "panel-instrument", "panel-keyboard"]));
  const right = sep(group(["printPreview"]) + pick([["profSide", t("toolbar.sidebar")], ["profTop", t("toolbar.horizontal")]]));
  $("toolbar").innerHTML = `${left}<span class="grow"></span><span id="edithint" hidden>Clic su un pulsante per mostrarlo o nasconderlo</span><button type="button" data-resettools id="resettools" class="txt" hidden>${t("toolbar.reset")}</button><button type="button" data-cmd="customize" id="endcustom" class="txt" hidden>Fine</button>${right}${right ? '<i class="sep"></i>' : ""}<button type="button" data-cmd="settings" aria-label="Impostazioni" title="${h(tip(cmd("settings")))}">${ico(Settings)}</button><button type="button" class="searchbtn" data-cmd="search" title="${h(tip(cmd("search")))}">${ico(Search)}<span>${t("search.command")}</span><kbd>${keyLabel("Ctrl+k")}</kbd></button>`;
};
const drawTransport = () => {
  $("transport").innerHTML = `<div class="tgroup">${btns("toStart", "prevBar")}<button type="button" data-cmd="play" class="playbtn" id="playbtn"></button>${btns("pause", "nextBar", "toEnd")}</div>
  <div class="lcd"><b id="pos"></b><span id="pass"></span><span id="clock"></span><button type="button" data-cmd="ts" id="lts"></button><button type="button" data-cmd="tempo" id="ltempo"></button></div>
  <div class="tgroup">${btns("loop", "metro", "countIn")}</div>
  <label class="speed">${t("toolbar.speed")} <input id="speed" type="range" min="25" max="150" step="5" value="100"><output id="speedv">100%</output></label>
  <span id="outstate" class="outstate" role="status"></span><span class="grow"></span><div class="zoom"><button type="button" data-cmd="zoomOut" aria-label="${t("toolbar.zoomOut")}">${lucide(LUCIDE.zoomOut)}</button><button type="button" data-cmd="zoomReset" id="zoomv" title="Zoom 100%"></button><button type="button" data-cmd="zoomIn" aria-label="${t("toolbar.zoomIn")}">${lucide(LUCIDE.zoomIn)}</button></div>`;
  $("speed").addEventListener("input", e => { player.speed = +(e.target as HTMLInputElement).value / 100; $("speedv").textContent = `${(e.target as HTMLInputElement).value}%`; });
// lo studio cambia la velocità da solo: il cursore e il numero la seguono
practiceHooks.speed = s => { const v = String(Math.round(s * 100)); ($("speed") as HTMLInputElement).value = v; $("speedv").textContent = `${v}%`; };
practiceHooks.change = () => S.refresh();
};
drawToolbar();
drawTransport();

/* ---------- partitura ---------- */
const ids = () => (prefs.view === "score" ? st.song.tracks.map((_, i) => i).filter(i => st.song.tracks[i].visible) : [st.cur.track]);
const view = new ScoreView(scoreEl, scroller, $("page") as HTMLCanvasElement);
initExperimentUi(view);
function drawScore() {
  const z = scoreZoom(prefs.zoom, appliedScale()), list = ids();
  const w = Math.max(420, scroller.clientWidth / z);
  voiceFocus.v = prefs.dimVoices ? st.cur.voice : null;
  view.update(st.mode === "performance" ? performanceSong(S.snap) : S.snap, list.length ? list : [st.cur.track], Math.floor(w / 8) * 8, z, true, st.perSystem); // a passi: trascinando la barra non si reimpagina a ogni pixel
}
const TAB = 11;
const boxBottom = (b: Box) => (b.tabTop !== null ? b.tabTop + (st.song.tracks[b.track].strings.length - 1) * TAB : b.staffTop! + 32);
let lastScroll = "";
const here = (c: { track: number; bar: number } = st.cur) => `${c.track}:${c.bar}:${prefs.view}:${prefs.zoom}`;
function drawCursor(follow = true) {
  if (st.mode === "performance") {
    // qui le battute sono quelle suonate: si segue la cella scelta, non la battuta scritta del cursore
    const k = `perf:${st.perfCell}:${prefs.view}:${prefs.zoom}`;
    if (follow && st.perfCell !== null && k !== lastScroll && !player.playing) { lastScroll = k; view.reveal(ids()[0] ?? st.cur.track, st.perfCell); }
  } else if (follow && here() !== lastScroll && !player.playing) { lastScroll = here(); view.reveal(st.cur.track, st.cur.bar); }
  view.draw();
}
/** Movimento sotto il cursore, in coordinate della pagina. */
function cursorAt(b: Box) {
  const at = b.beats.find(x => x.voice === st.cur.voice && x.index === st.cur.beat) ?? b.beats.find(x => x.index === 0);
  return { x: at?.x ?? b.x0 + 20, top: (b.staffTop ?? b.tabTop!) - 8, bottom: boxBottom(b) + 8 };
}
S.onAsk(confirmDialog);
/** Nel multitraccia di esecuzione si evidenzia la battuta suonata scelta, su tutte le tracce visibili: il cursore di scrittura non c'è. */
function tintPerformance(c: CanvasRenderingContext2D) {
  if (st.perfCell === null) return;
  c.fillStyle = "#8e6be038";
  for (const id of ids()) {
    const b = view.box(id, st.perfCell);
    if (b) { const y = (b.staffTop ?? b.tabTop!) - 8; c.fillRect(b.x0, y, b.x1 - b.x0, boxBottom(b) + 8 - y); }
  }
}
view.tint = c => {
  if (st.mode === "performance") return tintPerformance(c);
  const b = view.box(st.cur.track, st.cur.bar);
  if (!b) return;
  const { top, bottom } = cursorAt(b);
  c.fillStyle = "#6140b00d";
  c.fillRect(b.x0, top, b.x1 - b.x0, bottom - top);
  if (!st.anchor) return;
  // della selezione si disegna solo ciò che è a schermo
  const [from, to] = view.visibleBars(), v = st.cur.voice, [p, q] = [st.anchor, st.cur].sort((x, y) => x.bar - y.bar || x.beat - y.beat);
  c.fillStyle = "#8e6be038";
  for (let m = Math.max(from, p.bar); m <= Math.min(to, q.bar); m++) {
    const bb = view.box(st.cur.track, m);
    if (!bb) continue;
    const y = (bb.staffTop ?? bb.tabTop!) - 8, beats = bb.beats.filter(k => k.voice === v), n = S.voice(m).length;
    for (const k of beats) if (k.index < n && (m > p.bar || k.index >= p.beat) && (m < q.bar || k.index <= q.beat)) {
      const nx = beats.find(o => o.index === k.index + 1)?.x ?? bb.x1 + 6;
      c.fillRect(k.x - 10, y, nx - k.x, boxBottom(bb) - y + 8);
    }
  }
};
/** Il gruppetto di indicatori vicino alla battuta attiva: ciò che ha il cursore e non è nella scheda aperta. Sparisce mentre suona. */
const IND_STYLE: Record<Category, { glyph: string; color: string }> = { events: { glyph: "◆", color: "#6140b0" }, experiment: { glyph: "◇", color: "#127a6c" }, state: { glyph: "●", color: "#b8452a" } };
let cluster: { x: number; y: number; w: number; h: number; ind: Indicator }[] = [];
const indicatorsNow = () => {
  const song = S.workingSong(), at = { track: st.cur.track, bar: st.cur.bar };
  return indicatorsAt(song, st.cur.bar, { experiments: groupsAt(song, ex.exp, st.cur).length, comments: commentsAt(song, at), pendingReview: docHistory().proposals.filter(p => !p.closed).length });
};
function drawCluster(c: CanvasRenderingContext2D, b: Box) {
  cluster = [];
  if (player.playing) return;
  c.save();
  c.font = "600 10.5px system-ui, sans-serif"; c.textBaseline = "middle";
  let x = b.x0 + 4;
  const y = b.top + 3, hgt = 15;
  for (const ind of indicatorsNow()) {
    const st_ = IND_STYLE[ind.category], label = ind.overflow ? `… ${ind.count}` : `${st_.glyph}${ind.count > 1 ? ` ${ind.count}` : ""}`, w = Math.ceil(c.measureText(label).width) + 10;
    c.fillStyle = `${st_.color}22`; c.strokeStyle = st_.color; c.lineWidth = 1;
    c.beginPath(); c.roundRect(x, y, w, hgt, 7); c.fill(); c.stroke();
    c.fillStyle = st_.color; c.fillText(label, x + 5, y + hgt / 2 + 0.5);
    cluster.push({ x, y, w, h: hgt, ind });
    x += w + 4;
  }
  c.restore();
}
/** I segni di sessione: dove il brano dice qualcosa che il file esterno, già scritto da Sashimi, non dice. Nessuno prima di un'accettazione. */
let marksFor: { verified: unknown; song: unknown; accepted: boolean; groups: ReturnType<typeof groupMarkers> } | null = null;
function sessionGroups(): ReturnType<typeof groupMarkers> {
  const d = session.direct;
  if (!d) return [];
  const song = exportSource();
  if (!marksFor || marksFor.verified !== d.verified || marksFor.song !== song || marksFor.accepted !== d.accepted) marksFor = { verified: d.verified, song, accepted: d.accepted, groups: groupMarkers(markers(d, song)) };
  return marksFor.groups;
}
const sessionMarksHtml = () => markersHtml(sessionGroups());
/** Un segno piccolo nell'angolo delle battute dove il file importato ha perso qualcosa che incide sulla musica. Il testo sta nell'elenco degli avvisi. */
const marksOf = new WeakMap<object, Map<string, number>>();
function drawCompatMarks(c: CanvasRenderingContext2D) {
  const issues = st.file?.issues;
  if (!issues?.length) return;
  let by = marksOf.get(issues);
  if (!by) marksOf.set(issues, (by = indicatorBars(issues)));
  if (!by.size) return;
  const [from, to] = view.visibleBars();
  c.save();
  c.strokeStyle = "#b45309"; c.fillStyle = "#b4530922"; c.lineWidth = 1.3;
  for (const key of by.keys()) {
    const [track, bar] = key.split(":").map(Number);
    if (bar < from || bar > to) continue;
    const q = view.box(track, bar);
    if (!q) continue;
    const x = q.x1 - 9, y = q.top + 7;
    c.beginPath(); c.moveTo(x, y - 5); c.lineTo(x + 5, y); c.lineTo(x, y + 5); c.lineTo(x - 5, y); c.closePath(); c.fill(); c.stroke();
  }
  c.restore();
}
view.over = c => {
  if (st.mode === "performance") { cluster = []; return; }
  updateSquare();
  drawScopeCue(c, (track, bar) => { const q = view.box(track, bar); return q && { x0: q.x0, x1: q.x1, y: boxBottom(q) + 12 }; }, view.visibleBars());
  drawCompatMarks(c);
  drawSessionMarks(c, sessionGroups(), (track, bar) => view.box(track, bar) ?? null, view.visibleBars());
  const b = view.box(st.cur.track, st.cur.bar);
  if (b) drawCluster(c, b); else cluster = [];
  if (b) {
    const { x, top, bottom } = cursorAt(b);
    c.fillStyle = "#6140b014"; c.beginPath(); c.roundRect(x - 9.5, top, 19, bottom - top, 3); c.fill();
    if (b.tabTop !== null) { c.strokeStyle = "#6140b0"; c.lineWidth = 1.8; c.beginPath(); c.roundRect(x - 9.5, b.tabTop + st.cur.s * TAB - 7, 19, 14, 2.5); c.stroke(); }
  }
  if (!st.play || playX === null) return;
  const at = view.span(st.play.bar);
  if (!at) return;
  const y = (at[0].staffTop ?? at[0].tabTop!) - 10;
  c.fillStyle = "#d9502f"; c.fillRect(playX - 1, y, 2, boxBottom(at[1]) + 10 - y);
};
let playBar = -1, playSecs = 0, playX: number | null = null;
/** La riproduzione avanza di attacco in attacco: tra uno e l'altro non si ridisegna nulla. */
let rowsOf: { snap: unknown; rows: PerfCell[] } | null = null;
/** Le battute suonate del brano com'è adesso; si ricalcolano solo quando il brano cambia. */
const playedRows = (): PerfCell[] => (rowsOf?.snap === S.snap ? rowsOf.rows : (rowsOf = { snap: S.snap, rows: performanceRows(S.snap) }).rows);
function drawPlayhead() {
  // nel multitraccia di esecuzione la riga ha una cella per battuta suonata: la testina sta nella cella del secondo che suona, non nella battuta scritta
  const w = st.play, p = w && st.mode === "performance" ? { bar: Math.max(0, cellAt(playedRows(), playSecs)), tick: w.tick } : w, on = p && view.onset(p.bar, p.tick), x = on ? on.x : null;
  if (on) followPanel(on.tick);
  if (x === playX && (!p || p.bar === playBar)) return;
  playX = x;
  playOverview($("overview"), w ? w.bar : null);
  if (p && p.bar !== playBar) { playBar = p.bar; view.reveal(view.span(p.bar) ? view.span(p.bar)![0].track : st.cur.track, p.bar); }
  view.draw();
}
player.onPosition = (bar, tick, seconds) => { st.play = { bar, tick }; playSecs = seconds; drawPlayhead(); drawClock(); };
player.onError = message => { st.hint = message; S.refresh(); };
player.onPass = () => drawClock();
player.onPause = () => S.refresh(); // la posizione resta in st.play: la testina si vede ferma dove la musica si è fermata
const drawOutput = () => { $("outstate").dataset.bad = String(player.output.audio === "error" || player.output.midi === "error" || player.output.external === "lost"); put("outstate", h(outputLabel(player.output))); };
player.onOutput = drawOutput;
display.of = t => showOf(prefs, t.id, supportsOf(t), t.show); // che cosa si vede di una traccia è una scelta personale
player.onStop = () => { afterPracticeStop(); transport.stop(cursorKey(st.cur)); st.cur = afterStop(st.cur, st.play, false); st.play = null; playBar = -1; S.refresh(); }; // fermare non sposta il cursore di scrittura: lo sposta solo "Porta il cursore dove suona la musica"
player.plan = switchPlan;
player.onSwitch = (groupId, altId) => { const ok = applySwitch(groupId, altId); if (!ok) S.refresh(); return ok; };

function pick(e: MouseEvent) {
  const at = view.hit(e.clientX, e.clientY);
  if (!at) return null;
  const { x, y, box: b } = at;
  const t = st.song.tracks[b.track];
  // la voce è sempre quella scelta (pulsanti in basso o Ctrl+1…4), anche dove non ha ancora note: un clic non la cambia
  const v = st.cur.voice;
  const near = b.beats.filter(q => q.voice === v).sort((a, c) => Math.abs(a.x - x) - Math.abs(c.x - x))[0];
  let s = st.cur.s;
  if (b.tabTop !== null && y > b.tabTop - 8) s = Math.round((y - b.tabTop) / TAB);
  else { const bt = t.bars[b.bar][v]?.[near?.index ?? 0]; if (bt?.notes.length && !bt.notes.some(n => n.s === s)) s = bt.notes[0].s; }
  return { track: b.track, bar: b.bar, voice: v, beat: near?.index ?? 0, s: Math.max(0, Math.min(t.strings.length - 1, s)) };
}
/** Menu del tasto destro. Fuori dalla selezione il cursore si sposta sul punto cliccato, dentro la selezione resta tutto com'è. */
function contextAt(e: MouseEvent, el: Element) {
  const { clientX: x, clientY: y } = e, many = () => !!st.anchor && st.anchor.bar !== st.cur.bar;
  const inside = (p: { track: number; bar: number; beat?: number }) => {
    if (!st.anchor || p.track !== st.cur.track) return false;
    const [a, z] = [st.anchor, st.cur].sort((q, r) => q.bar - r.bar || q.beat - r.beat), past = (q: { bar: number; beat: number }) => p.bar - q.bar || (p.beat === undefined ? 0 : p.beat - q.beat);
    return past(a) >= 0 && past(z) <= 0;
  };
  const goTrack = (track: number) => { if (track === st.cur.track) return; st.cur.track = track; st.anchor = null; S.clamp(); S.follow(); S.refresh(true); };
  const note = (p: typeof st.cur) => {
    if (!inside(p)) { const tr = p.track !== st.cur.track; st.anchor = null; lastScroll = here(p); st.cur = { ...p }; S.clamp(); S.follow(); S.refresh(tr); }
    openContext(st.anchor ? `${S.selection().length} movimenti selezionati` : `Battuta ${p.bar + 1}`, MENU.note(many()), x, y);
  };
  // la battuta si seleziona: si vede su che cosa agisce il menu
  const bar = (track: number, m: number) => {
    if (!inside({ track, bar: m })) { goTrack(track); lastScroll = here({ track, bar: m }); S.selectBars(m, m); }
    const n = many() ? Math.abs(st.anchor!.bar - st.cur.bar) + 1 : 1;
    openContext(n > 1 ? `${n} battute selezionate` : `Battuta ${m + 1}`, MENU.bar(n > 1), x, y);
  };
  const section = (m: number) => { const r = S.sectionAt(m); S.selectBars(...r); openContext(`Sezione ${st.song.bars[r[0]].section ?? ""}`, MENU.section(), x, y); };

  if (st.mode === "performance") {
    // ogni battuta suonata ha un solo gesto: tornare al punto scritto
    const at = el.closest("#score-scroll") && view.hit(x, y);
    if (!at) return;
    st.perfCell = at.box.bar; S.refresh();
    const cell = performanceRows(st.song)[at.box.bar];
    return openContext(t("perf.pass").replace("{bar}", String(cell.bar + 1)).replace("{pass}", String(cell.pass)), [{ label: t("perf.edit"), run: () => cmd("editAtWritten").run!() }], x, y);
  }
  if (el.closest("#score-scroll")) {
    if (e.button !== 2) { // tasto Menu della tastiera
      const b = view.box(st.cur.track, st.cur.bar);
      if (!b) return;
      const c = cursorAt(b), at = view.screen(c.x + 12, c.top + 20);
      return openContext(`Battuta ${st.cur.bar + 1}`, MENU.note(many()), at.x, at.y);
    }
    const q = view.zone(x, y);
    if (q?.cmd === "section") return section(q.bar);
    const p = pick(e), at = view.hit(x, y);
    if (!p || !at) return;
    const near = at.box.beats.find(b => b.voice === p.voice && b.index === p.beat), top = (at.box.staffTop ?? at.box.tabTop!) - 14;
    const onBeat = near && Math.abs(near.x - at.x) < 14 && at.y > top && at.y < boxBottom(at.box) + 12 && p.beat < (st.song.tracks[p.track].bars[p.bar][p.voice]?.length ?? 0);
    return onBeat && !(q && !q.at) ? note(p) : bar(p.track, p.bar);
  }
  const roll = rollAtPoint(e);
  if (roll) return roll.note ? note({ track: st.cur.track, bar: roll.bar, ...roll.note }) : bar(st.cur.track, roll.bar);
  const goto = el.closest<HTMLElement>("[data-goto]"), sec = el.closest<HTMLElement>(".ovsec"), head = el.closest<HTMLElement>("[data-track]"), cells = el.closest<HTMLElement>(".cells"), num = el.closest<HTMLElement>("[data-h]");
  if (goto) return section(+goto.dataset.goto!);
  if (sec) return section(+sec.dataset.bar!);
  if (head) { goTrack(+head.dataset.track!); return openContext(S.track().name, MENU.track(), x, y); }
  if (cells) return bar(+cells.dataset.t!, Math.min(st.song.bars.length - 1, Math.floor((x - cells.getBoundingClientRect().left) / CELL)));
  if (num) bar(st.cur.track, +num.dataset.h!);
}
let drag: { bar: number; beat: number; track: number } | null = null;
let lastZone = { cmd: "", bar: -1, at: 0, x: 0, y: 0 };
let lastPress = { bar: -1, at: 0, x: 0, y: 0 };
/** Il gruppetto sotto il puntatore, se c'è: un clic lo apre, e non sposta il cursore. */
const chipAt = (x: number, y: number) => { const at = view.hit(x, y); return at ? cluster.find(k => at.x >= k.x && at.x <= k.x + k.w && at.y >= k.y && at.y <= k.y + k.h) : undefined; };
let chip: ReturnType<typeof chipAt>;
scroller.addEventListener("click", e => {
  const k = chip; chip = undefined;
  if (!k) return;
  const rows: Item[] = k.ind.detail.map(label => ({ label, run: () => {}, off: true }));
  openContext(`${t("ind.open")} ${st.cur.bar + 1}`, [...rows, "-", "ts", "tempo", "tempoRamp", "pickup", "marker", "key", "-", "repStart", "repEnd", "ending", "double", "section"], e.clientX, e.clientY);
});
/** Nel multitraccia di esecuzione un clic sceglie la battuta suonata e dice il suo giro; il doppio clic torna al punto scritto. */
function chooseCell(i: number | null) {
  st.perfCell = i;
  const cell = i === null ? null : playedRows()[i];
  st.hint = cell ? t("perf.pass").replace("{bar}", String(cell.bar + 1)).replace("{pass}", String(cell.pass)) : "";
  S.refresh();
}
function pickPerformance(e: MouseEvent) {
  const at = view.hit(e.clientX, e.clientY);
  chooseCell(at ? at.box.bar : null);
}
scroller.addEventListener("dblclick", e => { if (st.mode === "performance" && (e.target === scroller || e.target === scoreEl)) { pickPerformance(e); if (st.perfCell !== null) cmd("editAtWritten").run!(); } });
scroller.addEventListener("pointerdown", e => {
  if (e.target !== scroller && e.target !== scoreEl) return;
  if (st.mode === "performance") { if (!e.button && !(e.target === scroller && e.offsetX > scroller.clientWidth)) pickPerformance(e); return; }
  chip = e.button ? undefined : chipAt(e.clientX, e.clientY);
  if (chip) { e.preventDefault(); return; }
  if (e.target === scroller && e.offsetX > scroller.clientWidth) return; // barra di scorrimento
  let q = e.button ? null : view.zone(e.clientX, e.clientY);
  if (q?.dbl) {
    // indicazione che si apre con il doppio clic: il primo clic resta alla battuta
    const again = lastZone.cmd === q.cmd && lastZone.bar === q.bar && e.timeStamp - lastZone.at < 400 && Math.hypot(e.clientX - lastZone.x, e.clientY - lastZone.y) < 8;
    lastZone = { cmd: again ? "" : q.cmd, bar: q.bar, at: e.timeStamp, x: e.clientX, y: e.clientY };
    if (!again) q = null;
  }
  if (q) {
    // clic su un'indicazione: si modifica quella, dalla battuta in cui è scritta
    e.preventDefault();
    const tr = (!!q.at || q.cmd === "clef") && q.track !== null && q.track !== st.cur.track;
    Object.assign(st.cur, q.at ? { track: q.track ?? st.cur.track, voice: q.at[0], beat: q.at[1] } : q.cmd === "clef" && q.track !== null ? { track: q.track, beat: 0 } : { beat: 0 }, { bar: q.bar });
    st.anchor = null; S.clamp(); S.follow();
    lastScroll = here();
    S.refresh(tr);
    return cmd(q.cmd).run!();
  }
  const p = pick(e);
  if (!p || e.button) return;
  const tr = p.track !== st.cur.track;
  // doppio clic in una battuta: si seleziona tutta
  const twice = !e.shiftKey && !tr && lastPress.bar === p.bar && e.timeStamp - lastPress.at < 400 && Math.hypot(e.clientX - lastPress.x, e.clientY - lastPress.y) < 8;
  lastPress = { bar: twice ? -1 : p.bar, at: e.timeStamp, x: e.clientX, y: e.clientY };
  if (twice) return S.selectBars(p.bar, p.bar);
  if (e.shiftKey && !tr) st.anchor ??= { bar: st.cur.bar, beat: st.cur.beat }; else st.anchor = null;
  lastScroll = here(p);
  st.cur = p; S.follow(); drag = p;
  if (player.playing) void player.play(p.bar, S.voice().slice(0, p.beat).reduce((a, q) => a + beatTicks(q), 0));
  S.refresh(tr);
});
window.addEventListener("pointermove", e => {
  if (!drag || !(e.buttons & 1)) return;
  const p = pick(e);
  if (!p || p.track !== drag.track || (p.bar === st.cur.bar && p.beat === st.cur.beat)) return;
  st.anchor ??= { bar: drag.bar, beat: drag.beat };
  Object.assign(st.cur, { bar: p.bar, beat: Math.min(p.beat, Math.max(0, S.voice(p.bar).length - 1)) });
  lastScroll = here(p);
  S.refresh();
});
window.addEventListener("pointerup", () => (drag = null));

/* ---------- tracce ---------- */
/* cursori: parte colorata e rotellina */
const paint = (el: HTMLInputElement) => {
  const p = (+el.value - +el.min) / (+el.max - +el.min), from = el.dataset.live === "pan" ? 0.5 : 0; // il panorama parte dal centro
  el.style.setProperty("--a", String(Math.min(p, from))); el.style.setProperty("--b", String(Math.max(p, from)));
};
// etichetta con il valore, sopra il pallino
const bubble = document.createElement("div");
bubble.id = "bubble"; bubble.hidden = true; bubble.setAttribute("aria-hidden", "true");
document.body.append(bubble);
let bubbleOn: HTMLInputElement | null = null;
const hideBubble = () => { bubble.hidden = true; bubbleOn = null; };
const showBubble = (el: HTMLInputElement) => {
  const v = +el.value, r = el.getBoundingClientRect(), p = (v - +el.min) / (+el.max - +el.min);
  bubbleOn = el;
  bubble.textContent = el.dataset.live === "pan" ? (v ? `${v < 0 ? "Sinistra" : "Destra"} ${Math.abs(v)}` : "Centro") : el.dataset.live === "volume" ? `Volume ${v}` : `${v}%`;
  bubble.hidden = false;
  const w = bubble.offsetWidth;
  bubble.style.left = `${Math.max(4, Math.min(innerWidth - w - 4, r.left + 4 + (r.width - 8) * p - w / 2))}px`;
  bubble.style.top = `${r.top - bubble.offsetHeight - 2}px`;
};
const slider = (e: Event) => (e.target as Element).closest?.<HTMLInputElement>("input[type=range]") ?? null;
document.addEventListener("pointerover", e => { const el = slider(e); if (el && !e.buttons) showBubble(el); });
document.addEventListener("pointerout", e => { if (slider(e) === bubbleOn && !e.buttons) hideBubble(); });
document.addEventListener("pointerup", e => { if (bubbleOn && slider(e) !== bubbleOn) hideBubble(); });
document.addEventListener("focusout", e => { if (slider(e) === bubbleOn) hideBubble(); });
document.addEventListener("scroll", hideBubble, true);
document.addEventListener("input", e => { const el = slider(e); if (el) { paint(el); showBubble(el); } });
paint($("speed") as HTMLInputElement);
let wheelAt = 0, wheelOn: Element | null = null, wheelSum = 0;
document.addEventListener("wheel", e => {
  const el = (e.target as Element).closest<HTMLInputElement>("input[type=range]");
  // uno scorrimento iniziato altrove continua: passare sopra un cursore non deve cambiarlo
  if (e.timeStamp - wheelAt > 250) { wheelOn = el; wheelSum = 0; }
  wheelAt = e.timeStamp;
  if (!el || el !== wheelOn || e.ctrlKey) return;
  e.preventDefault();
  wheelSum -= e.deltaMode ? e.deltaY * 40 : e.deltaY;
  const n = Math.trunc(wheelSum / 40);
  if (!n) return;
  wheelSum -= n * 40;
  el.value = String(+el.value + Math.sign(n) * Math.min(3, Math.abs(n)) * (el.dataset.live === "volume" ? 2 : 5));
  el.dispatchEvent(new Event("input", { bubbles: true }));
}, { passive: false });

let shownTrack = -1, stripKey = "", gridShown = true;
function drawTracks() {
  const root = $("overview");
  if (!prefs.overviewOpen) {
    const html = stripHtml(S.snap, st.cur.track, st.cur.bar);
    if (html !== stripKey || gridShown) { stripKey = html; gridShown = false; root.innerHTML = html; }
    return;
  }
  if (!gridShown) { gridShown = true; stripKey = ""; resetOverview(); }
  drawOverview(root, S.snap, startOf, () => {
    root.querySelectorAll<HTMLInputElement>("input[type=range]").forEach(paint);
    if (bubbleOn && !bubbleOn.isConnected) hideBubble();
  }, prefs.collapsedGroups, prefs.lanesOpen);
}
$("overview").addEventListener("input", live);
/** Chiude o apre la corsia di un gruppo nella mappa; si ricorda tra una sessione e l'altra. */
$("overview").addEventListener("click", e => {
  const lane = (e.target as Element).closest<HTMLElement>("[data-lane]");
  if (!lane) return;
  const id = lane.dataset.lane!;
  prefs.collapsedGroups = prefs.collapsedGroups.includes(id) ? prefs.collapsedGroups.filter(x => x !== id) : [...prefs.collapsedGroups, id];
  S.savePrefs(); S.refresh(true);
  $("overview").querySelector<HTMLElement>(`[data-lane="${CSS.escape(id)}"]`)?.focus();
});
/** La corsia del tempo: il titolo la apre o la chiude (si ricorda), un tratto aperto si tocca per scrivere un altro valore da quella battuta. */
$("overview").addEventListener("click", e => {
  const el = e.target as Element, toggle = el.closest<HTMLElement>("[data-tlane]"), seg = el.closest<HTMLElement>("[data-tempo]");
  if (toggle) {
    prefs.lanesOpen = toggleOpen(prefs.lanesOpen, toggle.dataset.tlane!);
    S.savePrefs(); S.refresh(true);
    $("overview").querySelector<HTMLElement>(`[data-tlane="${CSS.escape(toggle.dataset.tlane!)}"]`)?.focus();
  }
  if (seg && tempoSegments(st.song.bars).some(s => s.fromBar === +seg.dataset.tempo! && s.rampTo !== undefined)) {
    // un tratto con rampa si cambia dalla finestra della rampa, che ha anche la battuta finale
    st.cur = { ...st.cur, bar: +seg.dataset.tempo!, beat: 0 }; st.anchor = null; S.refresh();
    cmd("tempoRamp").run?.();
  } else if (seg) {
    const from = +seg.dataset.tempo!, now = tempoSegments(st.song.bars).find(s => s.fromBar === from)?.bpm ?? 120;
    form(t("lane.tempo"), [{ id: "bpm", label: t("lane.tempoField").replace("{bar}", String(from + 1)), type: "number", min: MIN_BPM, max: MAX_BPM, value: String(now) }],
      v => S.edit(t("lane.tempo"), () => void setTempo(st.song.bars, from, Number(v.bpm))));
  }
});
$("overview").addEventListener("click", e => {
  const t = e.target as Element, ms = t.closest<HTMLElement>("[data-k]"), tn = t.closest<HTMLElement>("[data-tr]"), cell = t.closest<HTMLElement>("[data-bar],.cells");
  const set = t.closest<HTMLElement>("[data-set]"), strip = t.closest<HTMLElement>("[data-strip]");
  if (strip) { const i = st.cur.track + +strip.dataset.strip!; if (i >= 0 && i < st.song.tracks.length) { st.cur.track = i; st.anchor = null; S.clamp(); S.follow(); S.refresh(true); } }
  else if (set || (tn && +tn.dataset.tr! === st.cur.track)) {
    const i = +(set?.dataset.set ?? tn!.dataset.tr!);
    if (i !== st.cur.track) { st.cur.track = i; st.anchor = null; S.clamp(); S.follow(); S.refresh(true); }
    trackDialog(i);
  } else if (ms) { const i = +ms.dataset.t!, k = ms.dataset.k as "mute" | "solo" | "visible"; S.setTrackFlag(i, k, !st.song.tracks[i][k]); player.mix(); }
  else if (tn) { st.cur.track = +tn.dataset.tr!; st.anchor = null; S.clamp(); S.follow(); S.refresh(true); }
  else if (cell) {
    const tr = cell.dataset.t !== undefined && +cell.dataset.t !== st.cur.track;
    if (tr) st.cur.track = +cell.dataset.t!;
    st.anchor = null; Object.assign(st.cur, { bar: cell.dataset.bar ? +cell.dataset.bar : Math.floor((e.clientX - cell.getBoundingClientRect().left) / CELL), beat: 0 }); S.clamp(); S.follow();
    if (player.playing) void player.play(st.cur.bar, 0);
    S.refresh(tr);
  } else return;
  if (!document.querySelector("dialog[open]")) scroller.focus({ preventScroll: true });
});
$("overview-grip").addEventListener("pointerdown", e => {
  e.preventDefault();
  const y = e.clientY, h0 = overviewPx(prefs), kept = prefs.overview;
  const mv = (ev: PointerEvent) => { const r = resizeOverview(h0, ev.clientY - y, innerHeight); prefs.overviewOpen = r.open; prefs.overview = r.open ? Math.round(r.height) : kept; layoutChrome(); };
  const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); S.savePrefs(); S.refresh(true); };
  addEventListener("pointermove", mv); addEventListener("pointerup", up);
});
$("overview-grip").addEventListener("keydown", e => {
  const next = e.key === "Enter" ? toggleOverview(prefs) : e.key === "ArrowUp" || e.key === "ArrowDown" ? stepOverview(prefs, e.key === "ArrowUp" ? "up" : "down", innerHeight) : null;
  if (!next) return;
  e.preventDefault(); e.stopPropagation();
  prefs.overviewOpen = next.open; prefs.overview = Math.round(next.height); S.savePrefs(); layoutChrome(); S.refresh(true);
});
/** Le tracce si riordinano da tastiera (Alt con le frecce sul nome) o trascinando il nome tra le righe. */
$("overview").addEventListener("keydown", e => {
  const tn = (e.target as Element).closest<HTMLElement>("[data-tr]");
  if (!tn || !e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
  e.preventDefault(); e.stopPropagation();
  const from = +tn.dataset.tr!, to = from + (e.key === "ArrowUp" ? -1 : 1);
  if (to < 0 || to >= st.song.tracks.length) return;
  moveTrack(from, to);
  $("overview").querySelector<HTMLElement>(`[data-tr="${to}"]`)?.focus();
});
$("overview").addEventListener("pointerdown", e => {
  const tn = (e.target as Element).closest<HTMLElement>(".ovhead [data-tr]");
  if (!tn || e.button || prefs.overviewOpen === false) return;
  const heads = () => [...$("overview").querySelectorAll<HTMLElement>(".ovhead[data-track]")], from = +tn.dataset.tr!, y0 = e.clientY;
  let line: HTMLElement | null = null, slot = from;
  const mv = (ev: PointerEvent) => {
    if (!line) {
      if (Math.abs(ev.clientY - y0) < 5) return;
      line = document.createElement("i"); line.className = "dropline"; document.body.append(line);
    }
    const rows = heads().map(r => r.getBoundingClientRect());
    slot = rows.findIndex(r => ev.clientY < r.top + r.height / 2);
    if (slot < 0) slot = rows.length;
    const edge = slot < rows.length ? rows[slot].top : rows[rows.length - 1].bottom, box = $("overview").getBoundingClientRect();
    Object.assign(line.style, { left: `${box.left + 8}px`, top: `${edge - 1}px`, width: `${box.width - 16}px`, height: "2px" });
  };
  const end = (ev: Event) => {
    removeEventListener("pointermove", mv); removeEventListener("pointerup", end); removeEventListener("pointercancel", end);
    const moved = line !== null; line?.remove();
    if (moved) { suppressClick = true; if (ev.type === "pointerup") moveTrack(from, trackDropIndex(from, slot)); }
  };
  addEventListener("pointermove", mv); addEventListener("pointerup", end); addEventListener("pointercancel", end);
});
let suppressClick = false;
$("overview").addEventListener("click", e => { if (suppressClick) { suppressClick = false; e.stopImmediatePropagation(); } }, true);
// un trascinamento finito fuori dal punto di partenza non produce un clic: il segno non deve inghiottire quello del gesto dopo
$("overview").addEventListener("pointerdown", () => { suppressClick = false; }, true);

const sideWidth = (w: number) => Math.round(Math.max(210, Math.min(innerWidth * 0.5, w)));
$("sidebar-grip").addEventListener("pointerdown", e => {
  e.preventDefault();
  const grip = e.currentTarget as HTMLElement, x = e.clientX, w0 = prefs.sidebarOpen ? $("sidebar").offsetWidth : 0;
  grip.setPointerCapture(e.pointerId);
  const mv = (ev: PointerEvent) => { const v = w0 + (ev.clientX - x) * (prefs.side === "right" ? -1 : 1); if (ev.clientX === x) return; prefs.sidebarOpen = v > 120; if (prefs.sidebarOpen) prefs.sidebar = sideWidth(v); layoutChrome(); };
  const up = () => { for (const k of ["pointerup", "pointercancel"]) grip.removeEventListener(k, up); grip.removeEventListener("pointermove", mv); S.savePrefs(); S.refresh(); };
  grip.addEventListener("pointermove", mv); for (const k of ["pointerup", "pointercancel"]) grip.addEventListener(k, up);
});
$("sidebar-grip").addEventListener("dblclick", () => { prefs.sidebar = 262; prefs.sidebarOpen = true; S.savePrefs(); S.refresh(); });
$("sidebar-grip").addEventListener("keydown", e => {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  e.preventDefault(); e.stopPropagation();
  prefs.sidebar = sideWidth(prefs.sidebar + (e.key === "ArrowRight" === (prefs.side === "left") ? 16 : -16)); prefs.sidebarOpen = true; S.savePrefs(); S.refresh();
});

const hear = () => { const n = S.note(); if (n && !n.tie) player.preview(S.track(), st.cur.track, [n]); };

/* ---------- stato ---------- */
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
let seq: ReturnType<typeof performance_> = []; // ricalcolata a ogni modifica del brano
/** Minuto in cui la battuta suona la prima volta, ripetizioni comprese; vuoto se non viene mai suonata. */
const startOf = (bar: number) => { const o = seq.find(q => q.bar === bar); return o ? mmss(o.start) : ""; };
function drawClock() {
  const c = st.cur, bar = st.play?.bar ?? c.bar, tick = st.play?.tick ?? S.voice().slice(0, c.beat).reduce((a, b) => a + beatTicks(b), 0), [n, d] = st.song.bars[bar].ts;
  const o = seq.find(q => q.bar === bar), end = seq[seq.length - 1], now = st.play ? playSecs : o ? o.start + (tick / 20160) * o.spq : 0;
  put("pos", `${bar + 1}.${Math.min(n, Math.floor(tick / (80640 / d)) + 1)}`);
  const pn = player.passNow;
  put("pass", pn ? `<span title="${h(statusPass(pn.pass, pn.of))}">↻ ${pn.pass}/${pn.of}</span>` : "");
  put("clock", `${mmss(now)} / ${mmss(end ? end.start + end.dur : 0)}`);
  put("lts", `${n}/${d}`);
  put("ltempo", tempoText(bar));
}
function layoutChrome() {
  app.dataset.profile = prefs.profile;
  app.dataset.side = prefs.side;
  app.dataset.sidemode = sideMode(innerWidth, sideWidth(prefs.sidebar));
  setScoreDark(prefs.scoreDark);
  document.documentElement.dataset.theme = prefs.theme;
  $("sidebar").hidden = !prefs.sidebarOpen;
  $("sidebar").style.width = `${sideWidth(prefs.sidebar)}px`;
  const ov = $("overview"), grip = $("overview-grip");
  ov.style.height = `${overviewPx(prefs)}px`;
  ov.classList.toggle("thin", !prefs.overviewOpen);
  grip.setAttribute("aria-valuenow", String(overviewPx(prefs)));
  grip.setAttribute("aria-valuemin", String(overviewPx({ overview: 0, overviewOpen: false })));
  grip.setAttribute("aria-valuemax", String(Math.round(innerHeight * 0.5)));
}
// ogni scrittura nel documento costa un ridisegno: si scrive solo ciò che cambia
const shown: Record<string, string> = {};
/** Il cambio di voce sta in basso, vicino alla partitura: non è uno strumento di scrittura come quelli del pannello. */
const voicesHtml = () => `<span class="voices" role="group" aria-label="Voce">Voce${[1, 2, 3, 4].map(n => `<button type="button" data-cmd="voice${n}" aria-pressed="${st.cur.voice === n - 1}" title="Voce ${n}: parte indipendente nello stesso rigo (Ctrl+${n})">${n}</button>`).join("")}<button type="button" data-cmd="voiceDim" aria-pressed="${!prefs.dimVoices}" title="Sfuma le altre voci: se è spento si vedono tutte uguali">Tutte</button></span>`;
const put = (id: string, html: string) => { if (shown[id] !== html) $(id).innerHTML = shown[id] = html; };
let lastAt = "", resting = 0;
function drawTools() {
  drawSidebar();
  drawTopPalette();
  document.querySelectorAll<HTMLButtonElement>("#app [data-cmd]").forEach(x => {
    const c = cmd(x.dataset.cmd!);
    if (customizing() && x.closest("#toolbar") && TOP_IDS.includes(x.dataset.cmd!)) { x.disabled = false; x.classList.toggle("off", prefs.topHidden.includes(x.dataset.cmd!)); return; }
    const off = !enabled(c), on = c.on ? String(c.on()) : null;
    if (x.disabled !== off) x.disabled = off;
    if (on !== null && x.getAttribute("aria-pressed") !== on) x.setAttribute("aria-pressed", on);
  });
}
let tbKey = "", tabsKey = "";
/** La barra delle schede si ridisegna solo se ciò che mostra è cambiato. */
function drawTabs() {
  syncTab();
  const w = docTabs(), key = JSON.stringify(w) + getLocalePref();
  if (key === tabsKey) return;
  tabsKey = key;
  put("doctabs", tabsHtml(w));
  $("doctabs").hidden = w.tabs.length < 2;
}
function refreshUi(doc: boolean) {
  const tk = prefs.topHidden.join() + customizing(); if (tk !== tbKey) { tbKey = tk; drawToolbar(); }
  const mark = document.getElementById("app-mascot") as HTMLImageElement | null, want = mascotSrc(prefs.theme);
  if (mark && !mark.src.endsWith(want)) mark.src = want;
  if (doc) seq = performance_(st.song); // prima di tutto: i tempi delle sezioni dipendono da qui
  layoutChrome();
  drawTabs();
  put("doc", `<b>${h(st.song.title)}</b>${st.dirty ? `<span title="Modifiche non salvate">●</span>` : ""}${st.file ? badgeHtml(st.file.issues) : ""}`);
  // finché il cursore corre, pulsanti e pannello laterale aspettano: si aggiornano una volta sola, quando si ferma
  const at = JSON.stringify([st.cur, st.anchor]), moving = !doc && at !== lastAt;
  lastAt = at;
  clearTimeout(resting);
  if (moving) resting = window.setTimeout(drawTools, 120); else drawTools();
  drawPanel();
  if (doc || !prefs.overviewOpen) drawTracks();
  if (doc) { drawScore(); player.mix(); }
  drawCursor(); drawPlayhead(); drawClock();
  if (awake) player.wake(S.track());
  markOverview($("overview"), st.cur.track, st.cur.bar, player.loop);
  if (shownTrack !== st.cur.track) { shownTrack = st.cur.track; $("overview").querySelector(`[data-track="${shownTrack}"]`)?.scrollIntoView({ block: "nearest" }); }
  drawOutput();
  put("playbtn", lucide(player.playing ? Square : Play, "solid"));
  $("playbtn").title = tip(cmd("play")); $("playbtn").setAttribute("aria-label", player.playing ? "Ferma" : "Riproduci");
  $("resettools").hidden = !customizing();
  $("endcustom").hidden = !customizing();
  $("edithint").hidden = !customizing();
  app.classList.toggle("editing", customizing());
  put("zoomv", `${prefs.zoom}%`);
  const t = S.track(), n = S.note(), sel = st.anchor ? S.selection().length : 0, used = voiceTicks(S.voice()), cap = barTicks(st.song.bars[st.cur.bar]);
  let sec = ""; for (let i = st.cur.bar; i >= 0 && !sec; i--) sec = st.song.bars[i].section ?? "";
  const link = linkedImpact(S.snap, st.cur.bar);
  if (st.only) sec = `${sec}, la prossima modifica vale solo ${st.only === "full" ? "per questa occorrenza" : "per questa occorrenza e questa traccia"}`;
  if (link) { const o = sections(S.snap).find(x => st.cur.bar >= x.from && st.cur.bar <= x.to); sec = `${sec}${o ? ` ${o.nth}/${o.count}` : ""}, ogni modifica vale anche per ${link.occurrences === 1 ? "un'altra occorrenza" : `altre ${link.occurrences} occorrenze`}`; }
  const voiceNow = st.cur.voice + 1;
  put("statusline", statusKinds({
    track: t.name, section: sec, bar: st.cur.bar + 1, bars: st.song.bars.length, beat: st.cur.beat + 1, beats: S.voice().length, voice: voiceNow,
    string: fretted(t) ? st.cur.s + 1 : undefined, stringName: fretted(t) ? pitchName(t.strings[st.cur.s]) : undefined,
    fret: n && fretted(t) ? n.f : undefined, noteName: n ? S.noteName(t, t.strings[n.s] + t.capo + n.f) : undefined, selection: sel,
  }).map(x => x.kind === "voice" ? voicesHtml() : `<span>${h(x.text)}</span>`).join("") + (used && used !== cap ? `<span class="warn">Battuta ${used > cap ? "con troppe note" : "incompleta"}: ${+(used / 20160).toFixed(2)} di ${cap / 20160} semiminime</span>` : "") + (practiceStatus() ? `<span class="done" id="practicestatus">${h(practiceStatus())}</span>` : "") + (st.hint ? `<span class="${st.hint.startsWith("Preset «") ? "done" : "warn"}">${h(st.hint)}</span>` : ""));
  st.hint = "";
}
S.onChange(refreshUi);

// Le schede. Cambiare documento rimette zoom e traccia subito, lo scorrimento solo dopo il ridisegno (prima non c'è altezza da scorrere).
resetTabs();
$("doctabs").setAttribute("aria-label", t("doctab.list"));
let scrollBack: number | null = null;
setHooks({
  place: () => ({ track: st.cur.track, scrollTop: scroller.scrollTop, zoom: prefs.zoom }),
  restore: p => {
    if (prefs.zoom !== p.zoom) { prefs.zoom = p.zoom; S.savePrefs(); }
    scrollBack = p.scrollTop;
    lastScroll = here();
  },
});
onSwapped(() => {
  S.refresh(true);
  if (scrollBack !== null) scroller.scrollTop = scrollBack;
  scrollBack = null;
});
bindTabs($("doctabs"), { activate: activateTab, close: requestClose, move: moveTabTo });

let openMenu = -1;
function setMenu(i: number, focus = false) {
  document.querySelector(".menu")?.remove();
  openMenu = i;
  document.querySelectorAll<HTMLElement>("[data-menu]").forEach(b => b.setAttribute("aria-expanded", String(+b.dataset.menu! === i)));
  if (i < 0) return;
  const anchor = document.querySelector<HTMLElement>(`[data-menu="${i}"]`)!, r = anchor.getBoundingClientRect(), el = document.createElement("div");
  el.className = "menu"; el.setAttribute("role", "menu");
  el.style.top = `${r.bottom + 2}px`;
  el.innerHTML = MENUS[i][1].map(id => {
    if (id === "-") return "<hr>";
    const c = cmd(id);
    return `<button type="button" role="menuitem" data-cmd="${id}" ${enabled(c) ? "" : "disabled"} title="${h(c.soon ?? "")}"><i>${c.on?.() ? "✓" : ""}</i><span>${h(c.label)}</span><kbd>${h(keyLabel(c.key))}</kbd></button>`;
  }).join("");
  document.body.append(el);
  el.style.left = `${Math.max(4, Math.min(r.left, innerWidth - el.offsetWidth - 4))}px`;
  if (focus) el.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
}
document.addEventListener("pointerdown", e => { if (openMenu >= 0 && !(e.target as Element).closest(".menu,[data-menu]")) setMenu(-1); });
$("menubar").addEventListener("pointerover", e => { const b = (e.target as Element).closest<HTMLElement>("[data-menu]"); if (b && openMenu >= 0 && +b.dataset.menu! !== openMenu) setMenu(+b.dataset.menu!); });

document.addEventListener("click", e => {
  const t = e.target as Element, m = t.closest<HTMLElement>("[data-menu]");
  if (m) return setMenu(+m.dataset.menu! === openMenu ? -1 : +m.dataset.menu!, e.detail === 0);
  const b = t.closest<HTMLElement>("[data-cmd]");
  if (b && customizing() && b.closest("#toolbar") && TOP_IDS.includes(b.dataset.cmd!)) {
    const id = b.dataset.cmd!;
    prefs.topHidden = prefs.topHidden.includes(id) ? prefs.topHidden.filter(x => x !== id) : [...prefs.topHidden, id];
    S.savePrefs(); S.refresh();
    return;
  }
  if (b) {
    const c = cmd(b.dataset.cmd!);
    setMenu(-1);
    if (enabled(c)) c.run!();
    if (!document.querySelector("dialog[open]")) scroller.focus({ preventScroll: true });
  }
  const fd = t.closest<HTMLElement>("[data-fold]");
  if (fd) fold(fd.dataset.fold!);
  const mv = t.closest<HTMLElement>("[data-tabmove]"), hd = t.closest<HTMLElement>("[data-tabhide]");
  if (mv) { const [id, d] = mv.dataset.tabmove!.split(":"); Object.assign(prefs, moveTab(prefs, id, +d as -1 | 1)); S.savePrefs(); S.refresh(); return; }
  if (hd) { const [id, on] = hd.dataset.tabhide!.split(":"); Object.assign(prefs, withTabHidden(prefs, id, on === "1")); S.savePrefs(); S.refresh(); return; }
  const tab = t.closest<HTMLElement>("[data-tab]");
  if (tab) { prefs.tab = tab.dataset.tab!; prefs.sidebarOpen = true; S.savePrefs(); S.refresh(); }
});

document.addEventListener("contextmenu", e => {
  const el = e.target as HTMLElement;
  if (el.matches("input,textarea")) return;
  e.preventDefault();
  const b = el.closest<HTMLElement>(".grp [data-cmd]");
  setMenu(-1);
  const tb = el.closest<HTMLElement>("#toolbar [data-cmd]");
  if (tb && TOP_IDS.includes(tb.dataset.cmd!)) { const id = tb.dataset.cmd!; return openContext(cmd(id).label.replace("…", ""), [{ label: "Nascondi dalla barra", run: () => { prefs.topHidden = [...prefs.topHidden, id]; S.savePrefs(); S.refresh(); } }, { label: "Personalizza le barre…", run: toggleCustomize }], e.clientX, e.clientY); }
  if (b) return toolMenu(b.dataset.cmd!, e.clientX, e.clientY);
  if (!document.querySelector("dialog[open]")) contextAt(e, el);
});

// l'uscita audio resta aperta finché si usa l'app, così ogni nota parte subito; altrove si libera
let awake = true, dozing = 0;
addEventListener("focus", () => { clearTimeout(dozing); awake = true; player.wake(S.track()); });
addEventListener("blur", () => { dozing = window.setTimeout(() => { awake = false; player.sleep(); }, 10000); });

/* ---------- tastiera ---------- */
registerAssistant(commands);
applyKeys();
const keymap = () => new Map(commands.filter(c => c.key).map(c => [c.key!, c]));
const DURS: Duration[] = [1, 2, 4, 8, 16, 32, 64];
document.addEventListener("keydown", e => {
  if (document.querySelector("dialog[open]")) return;
  if (openMenu >= 0) {
    const items = [...document.querySelectorAll<HTMLElement>(".menu button:not(:disabled)")], i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") { setMenu(-1); scroller.focus(); e.preventDefault(); }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus(); }
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); setMenu((openMenu + (e.key === "ArrowRight" ? 1 : -1) + MENUS.length) % MENUS.length, true); }
    return;
  }
  const el = e.target as HTMLElement, typing = el.matches("input:not([type=range]),select,textarea");
  if (typing) { if (e.key === "Enter" || e.key === "Escape") { el.blur(); scroller.focus({ preventScroll: true }); } return; }
  const onButton = el.matches("button");
  if (onButton && (e.key === "Enter" || e.key === " " || e.key === "Tab")) return;
  if (el.matches("input[type=range]") && e.key.startsWith("Arrow")) return;
  const ctrl = e.ctrlKey || e.metaKey, k = e.key.length === 1 ? e.key.toLowerCase() : e.key, name = keyName(e);
  const go = (fn: () => void) => { e.preventDefault(); fn(); };
  if (!ctrl && !e.altKey && st.mode === "performance") {
    // le battute suonate si scorrono con le frecce; Invio torna al punto scritto, Esc toglie la scelta
    const n = playedRows().length;
    if (!e.shiftKey && (k === "ArrowRight" || k === "ArrowLeft" || (k === "Tab" && document.activeElement === scroller))) return go(() => chooseCell(stepCell(n, st.perfCell, k === "ArrowLeft" ? -1 : 1)));
    if (k === "Tab" && e.shiftKey && document.activeElement === scroller) return go(() => chooseCell(stepCell(n, st.perfCell, -1)));
    if (k === "Home" || k === "End") return go(() => chooseCell(n ? (k === "Home" ? 0 : n - 1) : null));
    if (k === "Enter" && st.perfCell !== null && document.activeElement === scroller) return go(() => cmd("editAtWritten").run!());
    if (k === "Escape" && st.perfCell !== null && !player.playing && !player.paused && !customizing()) return go(() => chooseCell(null));
  }
  if (!ctrl && !e.altKey) {
    if (/^[0-9]$/.test(k)) return go(() => { S.sounding(hear, () => S.typeFret(+k)); });
    if (k === "+" || k === "-") return go(() => { const i = DURS.indexOf(S.beat()?.d ?? st.dur) + (k === "+" ? 1 : -1); if (DURS[i]) S.setDuration(DURS[i]); });
    if (k === "ArrowLeft" || k === "ArrowRight") return go(() => S.moveBeat(k === "ArrowRight" ? 1 : -1, e.shiftKey));
    if (!e.shiftKey && (k === "ArrowUp" || k === "ArrowDown")) return go(() => S.moveString(k === "ArrowUp" ? -1 : 1));
    if (k === "Home" || k === "End") return go(() => { st.anchor = null; st.cur.beat = k === "Home" ? 0 : S.voice().length; S.clamp(); S.refresh(); });
    if (k === "Tab" && document.activeElement === scroller) return go(() => S.moveBar(e.shiftKey ? -1 : 1));
    if (k === "Delete" || k === "Backspace") return go(S.removeNote);
    if (k === "Escape") return go(() => { if (customizing()) return toggleCustomize(); if (player.playing || player.paused) player.stop(); st.anchor = null; S.refresh(); });
  }
  const c = keymap().get(name);
  if (c) go(() => { if (enabled(c)) c.run!(); });
});

let ready = false;
new ResizeObserver(() => {
  if (!ready) return;
  layoutChrome();
  drawScore();
  view.drawNow();
}).observe(scroller);
document.fonts.load("32px Bravura").then(() => {
  ready = true;
  layoutChrome();
  void applyUiScale(prefs.uiScale).then(r => { if (!r.ok) st.hint = r.error; S.refresh(true); }); // la scala scelta si rimette all'avvio
  S.refresh(true);
  beginHistory(); // il brano con cui si parte è la prima versione della cronologia
  scroller.focus({ preventScroll: true });
  initOpen();
  installConsolidationHost();
  setHeldOnlyHere(() => sessionGroups().length > 0);
});
if (import.meta.env.DEV) Object.assign(window, { sashimi: { S, st, prefs, cmd, commands, player, load, view, cluster: () => cluster, history: { docHistory, receivePackage, sendPackage, RevisionLog, buildPackage }, buildPrint, docs, tabs: docTabs, playedRows } });
