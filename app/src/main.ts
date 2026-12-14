import "@vexflow-fonts/bravura/index.css";
import "./style.css";
import * as S from "./state";
import { st, prefs } from "./state";
import { BarBox, Layout, layoutScore } from "./render";
import { Duration, KEY_NAMES, barTicks, beatTicks, fretted, pitchName, voiceTicks } from "./model";
import { Command, byGroup, cmd, commands, enabled, keyLabel, tip } from "./commands";
import { h } from "./dialogs";
import { player } from "./player";
import { instrumentOf, trackDialog } from "./track";
import { initOpen, load } from "./open";
import { fold, paletteHtml as customPalette, setIcons, toolMenu } from "./customize";
import { drawPanel, followPanel } from "./panel";
import { performance_ } from "./audio";

const $ = (id: string) => document.getElementById(id)!;
const app = $("app"), scroller = $("score-scroll"), scoreEl = $("score");

/* ---------- icone ---------- */
const measure = document.createElement("canvas").getContext("2d")!;
const iconCache = new Map<string, string>();
/** Centra un glifo Bravura in un riquadro 20×20 usando il suo ingombro reale. */
function glyphIcon(ch: string) {
  const hit = iconCache.get(ch);
  if (hit) return hit;
  measure.font = "100px Bravura";
  const m = measure.measureText(ch), w = m.actualBoundingBoxLeft + m.actualBoundingBoxRight, t = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
  const k = Math.min(17 / t, 18 / w, 0.3), x = 10 - ((m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 2) * k, y = 10 + ((m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2) * k;
  const s = `<svg viewBox="0 0 20 20" aria-hidden="true"><text class="m" font-size="${(100 * k).toFixed(1)}" x="${x.toFixed(1)}" y="${y.toFixed(1)}">${ch}</text></svg>`;
  iconCache.set(ch, s);
  return s;
}
const SHAPES: Record<string, string> = {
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
  const shape = SHAPES[c.id];
  if (shape) return `<svg viewBox="0 0 20 20" class="shape${["toStart", "toEnd", "prevBar", "nextBar", "play", "stop"].includes(c.id) ? " solid" : ""}" aria-hidden="true"><path d="${shape}"/></svg>`;
  return c.glyph ? glyphIcon(c.glyph) : `<span class="ti">${h(c.text ?? c.label)}</span>`;
};
const btn = (id: string) => { const c = cmd(id); return `<button type="button" data-cmd="${id}" aria-label="${h(c.label.replace("…", ""))}" title="${h(tip(c))}">${icon(c)}</button>`; };
const btns = (...ids: string[]) => ids.map(btn).join("");

/* ---------- menu ---------- */
const MENUS: [string, string[]][] = [
  ["File", ["new", "open", "-", "save", "saveAs", "saveTemplate", "-", "pdf", "midi"]],
  ["Modifica", ["undo", "redo", "-", "cut", "copy", "paste", "-", "selectBar", "selectAll", "-", "insBeat", "delBeat"]],
  ["Traccia", ["trackSettings", "-", "newTrack", "delTrack", "-", "trackUp", "trackDown", "-", "prevTrack", "nextTrack"]],
  ["Battuta", ["ts", "key", "tempo", "-", "repStart", "repEnd", "ending", "double", "segno", "coda", "-", "section", "-", "insBar", "addBar", "delBar"]],
  ["Nota", ["rest", "tie", "dot", "ddot", "triplet", "tuplet", "-", "up", "down", "flip", "strUp", "strDown", "-", "ghost", "dead", "staccato", "accent", "heavy", "fermata", "grace", "-", "chord", "text"]],
  ["Tecniche", byGroup("Tecniche").map(c => c.id)],
  ["Suono", ["play", "playStart", "-", "toStart", "prevBar", "nextBar", "toEnd", "-", "loop", "metro", "countIn"]],
  ["Visualizza", ["viewTrack", "viewScore", "-", "showBoth", "showStaff", "showTab", "-", "panel-roll", "panel-instrument", "panel-keyboard", "-", "sidebar", "overview", "-", "customize", "profSide", "profTop", "-", "themeAuto", "themeLight", "themeDark", "-", "zoomIn", "zoomOut", "zoomReset"]],
  ["Aiuto", ["search", "shortcuts"]],
];
$("menubar").innerHTML = `<div class="brand"><span class="brand-mark" aria-hidden="true"></span>Sashimi</div><nav role="menubar">${MENUS.map(([n], i) => `<button type="button" role="menuitem" aria-haspopup="true" aria-expanded="false" data-menu="${i}">${n}</button>`).join("")}</nav><div class="doc" id="doc"></div><button type="button" class="searchbtn" data-cmd="search" title="${h(tip(cmd("search")))}">Cerca un comando <kbd>${keyLabel("Ctrl+k")}</kbd></button>`;
let openMenu = -1;
function setMenu(i: number, focus = false) {
  document.querySelector(".menu")?.remove();
  openMenu = i;
  document.querySelectorAll<HTMLElement>("[data-menu]").forEach(b => b.setAttribute("aria-expanded", String(+b.dataset.menu! === i)));
  if (i < 0) return;
  const anchor = document.querySelector<HTMLElement>(`[data-menu="${i}"]`)!, r = anchor.getBoundingClientRect(), el = document.createElement("div");
  el.className = "menu"; el.setAttribute("role", "menu");
  el.style.left = `${r.left}px`; el.style.top = `${r.bottom + 2}px`;
  el.innerHTML = MENUS[i][1].map(id => {
    if (id === "-") return "<hr>";
    const c = cmd(id);
    return `<button type="button" role="menuitem" data-cmd="${id}" ${enabled(c) ? "" : "disabled"} title="${h(c.soon ?? "")}"><i>${c.on?.() ? "✓" : ""}</i><span>${h(c.label)}</span><kbd>${h(keyLabel(c.key))}</kbd></button>`;
  }).join("");
  document.body.append(el);
  if (focus) el.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
}
document.addEventListener("pointerdown", e => { if (openMenu >= 0 && !(e.target as Element).closest(".menu,[data-menu]")) setMenu(-1); });
$("menubar").addEventListener("pointerover", e => { const b = (e.target as Element).closest<HTMLElement>("[data-menu]"); if (b && openMenu >= 0 && +b.dataset.menu! !== openMenu) setMenu(+b.dataset.menu!); });

document.addEventListener("click", e => {
  const t = e.target as Element, m = t.closest<HTMLElement>("[data-menu]");
  if (m) return setMenu(+m.dataset.menu! === openMenu ? -1 : +m.dataset.menu!, e.detail === 0);
  const b = t.closest<HTMLElement>("[data-cmd]");
  if (b) {
    const c = cmd(b.dataset.cmd!);
    setMenu(-1);
    if (enabled(c)) c.run!();
    if (!document.querySelector("dialog[open]")) scroller.focus({ preventScroll: true });
  }
  const fd = t.closest<HTMLElement>("[data-fold]");
  if (fd) fold(fd.dataset.fold!);
  const tab = t.closest<HTMLElement>("[data-tab]");
  if (tab) { prefs.tab = tab.dataset.tab!; prefs.sidebarOpen = true; S.savePrefs(); S.refresh(); }
});

document.addEventListener("contextmenu", e => {
  const el = e.target as HTMLElement;
  if (el.matches("input,textarea")) return;
  e.preventDefault(); // il menu del browser non ha senso dentro l'app
  const b = el.closest<HTMLElement>(".grp [data-cmd]");
  if (b) { setMenu(-1); toolMenu(b.dataset.cmd!, e.clientX, e.clientY); }
});

/* ---------- barre ---------- */
const paletteHtml = () => customPalette(btns);
setIcons(id => icon(cmd(id)));
let topKey = "";
function drawTopPalette() {
  const html = prefs.profile === "horizontal" ? paletteHtml() : "";
  if (html !== topKey) $("palette-top").innerHTML = topKey = html;
}
const seg = (ids: [string, string][]) => `<div class="seg">${ids.map(([id, l]) => `<button type="button" data-cmd="${id}" title="${h(tip(cmd(id)))}">${l}</button>`).join("")}</div>`;

const TABS = [["notation", "Notazione"], ["song", "Brano"], ["review", "Revisione"]];
const field = (label: string, html: string) => `<label class="f"><span>${label}</span>${html}</label>`;
let sideKey = "";
function drawSidebar() {
  const tabs = TABS.filter(([id]) => id !== "notation" || prefs.profile === "sidebar"), tab = (tabs.find(([id]) => id === prefs.tab) ?? tabs[0])[0];
  const b = st.song.bars[st.cur.bar];
  let body = "";
  if (tab === "notation") body = paletteHtml();
  if (tab === "song") {
    const secs = st.song.bars.map((x, i) => ({ x, i })).filter(o => o.x.section);
    body = `<div class="pane">${field("Titolo", `<input data-f="title" value="${h(st.song.title)}">`)}${field("Autore", `<input data-f="artist" value="${h(st.song.artist)}">`)}
      <h3>Battuta ${st.cur.bar + 1}</h3>
      <div class="kv"><span>Tempo</span><button type="button" data-cmd="ts">${b.ts.join("/")}</button><span>Tonalità</span><button type="button" data-cmd="key">${h(KEY_NAMES.find(k => k[0] === b.key)![1])}</button><span>Velocità</span><button type="button" data-cmd="tempo">♩ = ${+tempoAt(st.cur.bar).toFixed(2)}</button><span>Sezione</span><button type="button" data-cmd="section">${h(b.section ?? "Nessuna")}</button></div>
      <h3>Struttura</h3>${secs.length ? `<ul class="secs">${secs.map((o, k) => `<li><button type="button" data-goto="${o.i}" class="${st.cur.bar >= o.i && st.cur.bar < (secs[k + 1]?.i ?? 1e9) ? "sel" : ""}"><span>${h(o.x.section!)}</span><small>batt. ${(secs[k + 1]?.i ?? st.song.bars.length) === o.i + 1 ? o.i + 1 : `${o.i + 1}–${secs[k + 1]?.i ?? st.song.bars.length}`}</small><small class="at">${startOf(o.i)}</small></button></li>`).join("")}</ul>` : "<p>Nessuna sezione. Aggiungine una dalla battuta attiva.</p>"}</div>`;
  }
  if (tab === "review") body = `<div class="pane">${st.file ? `<h3>File aperto</h3><p class="fname">${h(st.file.name)}<br>${h(st.file.format)}</p>${st.file.issues.length ? `<p>Il file originale non viene modificato. Questi elementi non sono riprodotti fedelmente:</p><ul class="issues">${st.file.issues.map((x, i) => `<li><button type="button" data-issue="${i}" title="Vai alla prossima occorrenza"><b>${x.level === "missing" ? "Non mostrato" : "Semplificato"}</b><span>${h(x.what)}</span><small>${x.count}</small></button></li>`).join("")}</ul>` : "<p>Tutto il contenuto riconosciuto è stato importato.</p>"}` : ""}<h3>Cronologia di questa sessione</h3>${st.undo.length ? `<ol class="hist">${st.undo.slice(-30).reverse().map(u => `<li>${h(u.label)}<small>batt. ${u.cur.bar + 1}</small></li>`).join("")}</ol>` : "<p>Nessuna modifica.</p>"}<p class="note">Commenti e proposte ricevute non sono ancora disponibili.</p></div>`;
  const html = `<div class="tabs" role="tablist">${tabs.map(([id, l]) => `<button type="button" role="tab" data-tab="${id}" aria-selected="${id === tab}">${l}</button>`).join("")}</div><div class="body">${body}</div>`;
  if (html === sideKey) return;
  const sb = $("sidebar"), top = sb.querySelector(".body")?.scrollTop ?? 0, same = sb.dataset.tab === tab;
  sideKey = html;
  sb.dataset.tab = tab;
  sb.innerHTML = html;
  if (same) sb.querySelector(".body")!.scrollTop = top;
}
$("sidebar").addEventListener("change", e => {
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
  st.song.tracks[+(el.dataset.t ?? st.cur.track)][k] = +el.value;
  player.mix();
};
$("sidebar").addEventListener("click", e => {
  const t = e.target as Element, g = t.closest<HTMLElement>("[data-goto]");
  const is = t.closest<HTMLElement>("[data-issue]");
  if (is) {
    const at = st.file!.issues[+is.dataset.issue!].at;
    const nx = at.find(([a, b]) => a > st.cur.track || (a === st.cur.track && b > st.cur.bar)) ?? at[0];
    if (nx) { Object.assign(st.cur, { track: nx[0], bar: nx[1], beat: 0, voice: 0 }); st.anchor = null; S.clamp(); S.follow(); S.refresh(true); }
  }
  if (g) { st.cur.bar = +g.dataset.goto!; S.moveBar(0); }
});
const tempoAt = (bar: number) => { for (let i = Math.min(bar, st.song.bars.length - 1); i >= 0; i--) if (st.song.bars[i].tempo) return st.song.bars[i].tempo!; return 120; };

$("toolbar").innerHTML = `${btns("sidebar")}<i class="sep"></i>${btns("undo", "redo")}<i class="sep"></i>${btns("cut", "copy", "paste")}<i class="sep"></i>${seg([["viewTrack", "Traccia"], ["viewScore", "Partitura"]])}${seg([["showStaff", "Note"], ["showBoth", "Note + Tab"], ["showTab", "Tab"]])}<i class="sep"></i>${btns("panel-roll", "panel-instrument", "panel-keyboard")}<span class="grow"></span>${seg([["profSide", "Laterale"], ["profTop", "Orizzontale"]])}`;
$("transport").innerHTML = `<div class="tgroup">${btns("toStart", "prevBar")}<button type="button" data-cmd="play" class="playbtn" id="playbtn"></button>${btns("nextBar", "toEnd")}</div>
  <div class="lcd"><b id="pos"></b><span id="clock"></span><button type="button" data-cmd="ts" id="lts"></button><button type="button" data-cmd="tempo" id="ltempo"></button></div>
  <div class="tgroup">${btns("loop", "metro", "countIn")}</div>
  <label class="speed">Velocità <input id="speed" type="range" min="25" max="150" step="5" value="100"><output id="speedv">100%</output></label>
  <span class="grow"></span><div class="zoom"><button type="button" data-cmd="zoomOut" aria-label="Riduci zoom">−</button><button type="button" data-cmd="zoomReset" id="zoomv" title="Zoom 100%"></button><button type="button" data-cmd="zoomIn" aria-label="Aumenta zoom">+</button></div>`;
$("speed").addEventListener("input", e => { player.speed = +(e.target as HTMLInputElement).value / 100; $("speedv").textContent = `${(e.target as HTMLInputElement).value}%`; });

/* ---------- partitura ---------- */
let lay: Layout;
const ids = () => (prefs.view === "score" ? st.song.tracks.map((_, i) => i).filter(i => st.song.tracks[i].visible) : [st.cur.track]);
function drawScore() {
  const z = prefs.zoom / 100, list = ids(), w = Math.max(420, Math.min(prefs.view === "score" ? 1500 : 1180, (scroller.clientWidth - 48) / z));
  lay = layoutScore(st.song, list.length ? list : [st.cur.track], Math.floor(w), st.cur.voice);
  scoreEl.innerHTML = `<svg width="${lay.width * z}" height="${lay.height * z}" viewBox="0 0 ${lay.width} ${lay.height}"><g id="under"></g>${lay.svg}<g id="over"></g></svg>`;
}
const boxOf = (tr: number, bar: number) => lay.boxes.find(b => b.track === tr && b.bar === bar);
const TAB = 11;
const strTop = (b: BarBox) => b.tabTop ?? b.staffTop!;
const boxBottom = (b: BarBox) => (b.tabTop !== null ? b.tabTop + (st.song.tracks[b.track].strings.length - 1) * TAB : b.staffTop! + 32);
let lastScroll = "";
function drawCursor() {
  const b = boxOf(st.cur.track, st.cur.bar), over = $("over"), under = $("under");
  if (!b) { over.innerHTML = ""; return; }
  const at = b.beats.find(x => x.voice === st.cur.voice && x.index === st.cur.beat) ?? b.beats.find(x => x.index === 0);
  const x = at?.x ?? b.x0 + 20, t = S.track(), top = (b.staffTop ?? b.tabTop!) - 8, bot = boxBottom(b) + 8;
  let u = `<rect class="curbar" x="${b.x0}" y="${top}" width="${b.x1 - b.x0}" height="${bot - top}"/>`;
  if (st.anchor) for (const s of S.selection()) {
    const bb = boxOf(st.cur.track, s.bar), q = bb?.beats.find(k => k.voice === st.cur.voice && k.index === s.beat);
    if (bb && q) { const nx = bb.beats.find(k => k.voice === st.cur.voice && k.index === s.beat + 1)?.x ?? bb.x1 + 6; u += `<rect class="sel" x="${q.x - 10}" y="${(bb.staffTop ?? bb.tabTop!) - 8}" width="${nx - q.x}" height="${boxBottom(bb) - (bb.staffTop ?? bb.tabTop!) + 16}"/>`; }
  }
  under.innerHTML = u;
  let o = `<rect class="curcol" x="${x - 9.5}" y="${top}" width="19" height="${bot - top}" rx="3"/>`;
  if (b.tabTop !== null) o += `<rect class="cur" x="${x - 9.5}" y="${b.tabTop + st.cur.s * TAB - 7}" width="19" height="14" rx="2.5"/>`;
  over.innerHTML = o + `<path id="playhead" d=""/>`;
  void t; void strTop;
  const key = `${st.cur.track}:${st.cur.bar}:${prefs.view}:${prefs.zoom}`;
  if (key !== lastScroll && !player.playing) { lastScroll = key; reveal(b); }
}
function reveal(b: BarBox) {
  const z = prefs.zoom / 100, off = scoreEl.offsetTop, y0 = b.top * z + off - 12, y1 = b.bottom * z + off + 12;
  if (y0 < scroller.scrollTop || b.system === 0) scroller.scrollTop = b.system === 0 && y1 < scroller.clientHeight ? 0 : y0;
  else if (y1 > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = Math.min(y0, y1 - scroller.clientHeight + 40);
}
let playBar = -1, playSecs = 0;
function drawPlayhead() {
  const ph = document.getElementById("playhead"), p = st.play;
  document.querySelector(".ovh")?.remove();
  if (!ph || !p) return ph?.setAttribute("d", "");
  const bs = lay.boxes.filter(b => b.bar === p.bar);
  if (!bs.length) return;
  const b = bs[0], pts = [...b.beats].sort((a, c) => a.tick - c.tick), cap = barTicks(st.song.bars[p.bar]);
  let a = { tick: 0, x: pts[0]?.x ?? b.x0 + 17 }, z = { tick: cap, x: b.x1 };
  for (const q of pts) { if (q.tick <= p.tick) a = q; else { z = q; break; } }
  const x = a.x + ((p.tick - a.tick) / Math.max(1, z.tick - a.tick)) * (z.x - a.x);
  ph.setAttribute("d", `M${x} ${(b.staffTop ?? b.tabTop!) - 10}V${boxBottom(bs[bs.length - 1]) + 10}`);
  const cell = document.querySelector<HTMLElement>(`#ovgrid [data-h="${p.bar}"]`);
  if (cell) { const i = document.createElement("i"); i.className = "ovh"; i.style.left = `${(p.tick / cap) * 100}%`; cell.append(i); }
  if (p.bar !== playBar) { playBar = p.bar; reveal(b); }
}
player.onPosition = (bar, tick, seconds) => { st.play = { bar, tick }; playSecs = seconds; drawPlayhead(); followPanel(); drawClock(); };
player.onStop = () => { st.play = null; playBar = -1; S.refresh(); };

function pick(e: PointerEvent) {
  const svg = scoreEl.querySelector("svg")!, r = svg.getBoundingClientRect(), z = prefs.zoom / 100, x = (e.clientX - r.left) / z, y = (e.clientY - r.top) / z;
  const b = lay.boxes.find(q => x >= q.x0 && x < q.x1 && y >= q.top && y < q.bottom);
  if (!b) return null;
  const t = st.song.tracks[b.track];
  const v = b.beats.some(q => q.voice === st.cur.voice) ? st.cur.voice : 0;
  const near = b.beats.filter(q => q.voice === v).sort((a, c) => Math.abs(a.x - x) - Math.abs(c.x - x))[0];
  let s = st.cur.s;
  if (b.tabTop !== null && y > b.tabTop - 8) s = Math.round((y - b.tabTop) / TAB);
  else { const bt = t.bars[b.bar][v]?.[near?.index ?? 0]; if (bt?.notes.length && !bt.notes.some(n => n.s === s)) s = bt.notes[0].s; }
  return { track: b.track, bar: b.bar, voice: v, beat: near?.index ?? 0, s: Math.max(0, Math.min(t.strings.length - 1, s)) };
}
let drag: { bar: number; beat: number; track: number } | null = null;
scoreEl.addEventListener("pointerdown", e => {
  const ed = (e.target as Element).closest<SVGElement>("[data-ed]");
  if (ed && !e.button) {
    // clic su un'indicazione: si modifica quella, dalla battuta in cui è scritta
    e.preventDefault();
    const at = ed.dataset.at?.split(",").map(Number), tr = !!at && at[0] !== st.cur.track;
    Object.assign(st.cur, at ? { track: at[0], voice: at[1], beat: at[2] } : { beat: 0 }, { bar: +ed.dataset.bar! });
    st.anchor = null; S.clamp(); S.follow();
    lastScroll = `${st.cur.track}:${st.cur.bar}:${prefs.view}:${prefs.zoom}`;
    S.refresh(tr);
    return cmd(ed.dataset.ed!).run!();
  }
  const p = pick(e);
  if (!p || e.button) return;
  const tr = p.track !== st.cur.track;
  if (e.shiftKey && !tr) st.anchor ??= { bar: st.cur.bar, beat: st.cur.beat }; else st.anchor = null;
  lastScroll = `${p.track}:${p.bar}:${prefs.view}:${prefs.zoom}`;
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
  lastScroll = `${p.track}:${p.bar}:${prefs.view}:${prefs.zoom}`;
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

let shownTrack = -1;
function drawOverview() {
  const n = st.song.bars.length, secs = st.song.bars.flatMap((b, i) => (b.section ? [{ name: b.section, i }] : []));
  $("overview").innerHTML = `<div id="ovgrid" style="--n:${n};--sec:${secs.length ? 18 : 4}px"><div class="ovhead ovcorner">Tracce<button type="button" data-cmd="newTrack">+ Aggiungi traccia</button></div><span class="ovbg" style="grid-row:1"></span><span class="ovbg" style="grid-row:2"></span>${secs.map((x, k) => `<button type="button" class="ovsec" data-bar="${x.i}" style="grid-column:${x.i + 2}/${secs[k + 1] ? secs[k + 1].i + 2 : -1}" title="${h(x.name)}, da battuta ${x.i + 1}${startOf(x.i) && `, a ${startOf(x.i)}`}"><span><b>${h(x.name)}</b><small>${startOf(x.i)}</small></span></button>`).join("")}${st.song.bars.map((_, i) => `<button type="button" class="ovh0" data-h="${i}" data-bar="${i}" style="grid-column:${i + 2}" title="Battuta ${i + 1}"><span>${i % 4 === 0 || n < 33 ? i + 1 : ""}</span></button>`).join("")}
  ${st.song.tracks.map((t, ti) => `<div class="ovhead" data-track="${ti}" style="--c:${t.color}"><button type="button" class="tn" data-tr="${ti}" title="${h(t.name)} — ${h(instrumentOf(t).label)}${fretted(t) ? `, ${t.strings.length} corde` : ""}. Clic sulla traccia attiva per modificarla"><i></i>${h(t.name)}</button><button type="button" class="ms gear" data-set="${ti}" title="Strumento e corde" aria-label="Strumento e corde di ${h(t.name)}"><svg viewBox="0 0 20 20" class="shape"><path d="M3 6h6M13 6h4M3 14h3M10 14h7M11 4v4M8 12v4"/></svg></button><button type="button" class="ms" data-k="visible" data-t="${ti}" aria-pressed="${t.visible}" title="Mostra nella partitura completa" aria-label="Mostra ${h(t.name)}"><svg viewBox="0 0 20 20" class="shape"><path d="M2 10q8-10 16 0q-8 10-16 0M10 7.5a2.5 2.5 0 1 0 .1 0"/></svg></button><button type="button" class="ms" data-k="mute" data-t="${ti}" aria-pressed="${t.mute}" title="Muto">M</button><button type="button" class="ms" data-k="solo" data-t="${ti}" aria-pressed="${t.solo}" title="Solo">S</button><input type="range" data-live="volume" data-t="${ti}" min="0" max="100" value="${t.volume}" aria-label="Volume ${h(t.name)}"><input type="range" class="pan" data-live="pan" data-t="${ti}" min="-100" max="100" value="${t.pan}" aria-label="Panorama ${h(t.name)}"></div>${t.bars.map((m, i) => `<button type="button" class="cell" data-t="${ti}" data-bar="${i}" tabindex="-1" aria-label="${h(t.name)}, battuta ${i + 1}" style="--c:${t.color}"${m.some(v => v.some(b => b.notes.length)) ? " data-full" : ""}></button>`).join("")}<span class="fill"></span>`).join("")}</div>`;
  $("overview").querySelectorAll<HTMLInputElement>("input[type=range]").forEach(paint);
  if (bubbleOn && !bubbleOn.isConnected) hideBubble();
  if (shownTrack !== st.cur.track) { shownTrack = st.cur.track; $("overview").querySelector(`[data-track="${shownTrack}"]`)?.scrollIntoView({ block: "nearest" }); }
}
$("overview").addEventListener("input", live);
$("overview").addEventListener("click", e => {
  const t = e.target as Element, ms = t.closest<HTMLElement>("[data-k]"), tn = t.closest<HTMLElement>("[data-tr]"), cell = t.closest<HTMLElement>("[data-bar]");
  const set = t.closest<HTMLElement>("[data-set]");
  if (set || (tn && +tn.dataset.tr! === st.cur.track)) {
    const i = +(set?.dataset.set ?? tn!.dataset.tr!);
    if (i !== st.cur.track) { st.cur.track = i; st.anchor = null; S.clamp(); S.follow(); S.refresh(true); }
    trackDialog(i);
  } else if (ms) { const tr = st.song.tracks[+ms.dataset.t!], k = ms.dataset.k as "mute" | "solo" | "visible"; tr[k] = !tr[k]; player.mix(); S.refresh(true); }
  else if (tn) { st.cur.track = +tn.dataset.tr!; st.anchor = null; S.clamp(); S.follow(); S.refresh(true); }
  else if (cell) {
    const tr = cell.dataset.t !== undefined && +cell.dataset.t !== st.cur.track;
    if (tr) st.cur.track = +cell.dataset.t!;
    st.anchor = null; Object.assign(st.cur, { bar: +cell.dataset.bar!, beat: 0 }); S.clamp(); S.follow();
    if (player.playing) void player.play(st.cur.bar, 0);
    S.refresh(tr);
  } else return;
  if (!document.querySelector("dialog[open]")) scroller.focus({ preventScroll: true });
});
$("overview-grip").addEventListener("pointerdown", e => {
  const y = e.clientY, h0 = prefs.overviewOpen ? prefs.overview : 0;
  const mv = (ev: PointerEvent) => { const v = h0 + y - ev.clientY; prefs.overviewOpen = v > 50; prefs.overview = Math.max(80, Math.min(innerHeight * 0.5, v)); layoutChrome(); };
  const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); S.savePrefs(); S.refresh(true); };
  addEventListener("pointermove", mv); addEventListener("pointerup", up);
});

const sideWidth = (w: number) => Math.round(Math.max(210, Math.min(innerWidth * 0.5, w)));
$("sidebar-grip").addEventListener("pointerdown", e => {
  e.preventDefault();
  const grip = e.currentTarget as HTMLElement, x = e.clientX, w0 = prefs.sidebarOpen ? $("sidebar").offsetWidth : 0;
  grip.setPointerCapture(e.pointerId);
  const mv = (ev: PointerEvent) => { const v = w0 + ev.clientX - x; if (ev.clientX === x) return; prefs.sidebarOpen = v > 120; if (prefs.sidebarOpen) prefs.sidebar = sideWidth(v); layoutChrome(); };
  const up = () => { for (const k of ["pointerup", "pointercancel"]) grip.removeEventListener(k, up); grip.removeEventListener("pointermove", mv); S.savePrefs(); S.refresh(); };
  grip.addEventListener("pointermove", mv); for (const k of ["pointerup", "pointercancel"]) grip.addEventListener(k, up);
});
$("sidebar-grip").addEventListener("dblclick", () => { prefs.sidebar = 262; prefs.sidebarOpen = true; S.savePrefs(); S.refresh(); });
$("sidebar-grip").addEventListener("keydown", e => {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  e.preventDefault(); e.stopPropagation();
  prefs.sidebar = sideWidth(prefs.sidebar + (e.key === "ArrowRight" ? 16 : -16)); prefs.sidebarOpen = true; S.savePrefs(); S.refresh();
});

const hear = () => { const n = S.note(); if (n && !n.tie) void player.preview(S.track(), st.cur.track, [n]); };

/* ---------- stato ---------- */
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
let seq: ReturnType<typeof performance_> = []; // ricalcolata a ogni modifica del brano
/** Minuto in cui la battuta suona la prima volta, ripetizioni comprese; vuoto se non viene mai suonata. */
const startOf = (bar: number) => { const o = seq.find(q => q.bar === bar); return o ? mmss(o.start) : ""; };
function drawClock() {
  const c = st.cur, bar = st.play?.bar ?? c.bar, tick = st.play?.tick ?? S.voice().slice(0, c.beat).reduce((a, b) => a + beatTicks(b), 0), [n, d] = st.song.bars[bar].ts;
  const o = seq.find(q => q.bar === bar), end = seq[seq.length - 1], now = st.play ? playSecs : o ? o.start + (tick / 20160) * o.spq : 0;
  $("pos").textContent = `${bar + 1}.${Math.min(n, Math.floor(tick / (80640 / d)) + 1)}`;
  $("clock").textContent = `${mmss(now)} / ${mmss(end ? end.start + end.dur : 0)}`;
  $("lts").textContent = `${n}/${d}`;
  $("ltempo").textContent = `♩ = ${+tempoAt(bar).toFixed(2)}`;
}
function layoutChrome() {
  app.dataset.profile = prefs.profile;
  document.documentElement.dataset.theme = prefs.theme;
  $("sidebar").hidden = !prefs.sidebarOpen;
  $("sidebar").style.width = `${sideWidth(prefs.sidebar)}px`;
  $("overview").style.height = prefs.overviewOpen ? `${prefs.overview}px` : "0";
  $("overview").hidden = !prefs.overviewOpen;
}
function refreshUi(doc: boolean) {
  if (doc) seq = performance_(st.song); // prima di tutto: i tempi delle sezioni dipendono da qui
  layoutChrome();
  $("doc").innerHTML = `<b>${h(st.song.title)}</b>${st.dirty ? `<span title="Modifiche non salvate">●</span>` : ""}${st.file?.issues.length ? `<button type="button" data-tab="review" title="Alcuni elementi del file non sono riprodotti fedelmente">${st.file.issues.length} avvisi</button>` : ""}`;
  drawSidebar();
  drawTopPalette();
  drawPanel();
  if (doc) { drawOverview(); drawScore(); player.mix(); }
  drawCursor(); drawPlayhead(); drawClock();
  document.querySelectorAll("#ovgrid .now").forEach(x => x.classList.remove("now"));
  document.querySelectorAll(`#ovgrid [data-h="${st.cur.bar}"], #ovgrid [data-track="${st.cur.track}"], #ovgrid .cell[data-t="${st.cur.track}"][data-bar="${st.cur.bar}"]`).forEach(x => x.classList.add("now"));
  document.querySelectorAll<HTMLElement>("#ovgrid [data-h]").forEach(x => x.classList.toggle("loop", !!player.loop && +x.dataset.h! >= player.loop[0] && +x.dataset.h! <= player.loop[1]));
  document.querySelectorAll<HTMLButtonElement>("#app [data-cmd]").forEach(x => {
    const c = cmd(x.dataset.cmd!);
    x.disabled = !enabled(c);
    if (c.on) x.setAttribute("aria-pressed", String(c.on()));
  });
  $("playbtn").innerHTML = `<svg viewBox="0 0 20 20" class="shape solid"><path d="${player.playing ? SHAPES.stop : SHAPES.play}"/></svg>`;
  $("playbtn").title = tip(cmd("play")); $("playbtn").setAttribute("aria-label", player.playing ? "Ferma" : "Riproduci");
  $("zoomv").textContent = `${prefs.zoom}%`;
  const t = S.track(), n = S.note(), sel = st.anchor ? S.selection().length : 0, used = voiceTicks(S.voice()), cap = barTicks(st.song.bars[st.cur.bar]);
  let sec = ""; for (let i = st.cur.bar; i >= 0 && !sec; i--) sec = st.song.bars[i].section ?? "";
  $("statusline").innerHTML = [t.name, sec, `Battuta ${st.cur.bar + 1} di ${st.song.bars.length}`, `Voce ${st.cur.voice + 1}`, !fretted(t) ? "" : `Corda ${st.cur.s + 1} (${pitchName(t.strings[st.cur.s])})`, n ? (fretted(t) ? `Tasto ${n.f}, ` : "") + S.noteName(t, t.strings[n.s] + t.capo + n.f) : "", sel ? `${sel} movimenti selezionati` : ""]
    .filter(Boolean).map(x => `<span>${h(x)}</span>`).join("") + (used && used !== cap ? `<span class="warn">Battuta ${used > cap ? "con troppe note" : "incompleta"}: ${+(used / 20160).toFixed(2)} di ${cap / 20160} semiminime</span>` : "") + (st.hint ? `<span class="${st.hint.startsWith("Preset «") ? "done" : "warn"}">${h(st.hint)}</span>` : "");
  st.hint = "";
}
S.onChange(refreshUi);

/* ---------- tastiera ---------- */
const keymap = new Map(commands.filter(c => c.key).map(c => [c.key!, c]));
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
  const onButton = el.matches("button") && !el.matches(".cell");
  if (onButton && (e.key === "Enter" || e.key === " " || e.key === "Tab")) return;
  if (el.matches("input[type=range]") && e.key.startsWith("Arrow")) return;
  const ctrl = e.ctrlKey || e.metaKey, k = e.key.length === 1 ? e.key.toLowerCase() : e.key, letter = /^[a-z]$/.test(k);
  const name = (ctrl ? "Ctrl+" : "") + (e.altKey ? "Alt+" : "") + (e.shiftKey && (letter || e.key.length > 1) ? "Shift+" : "") + k;
  const go = (fn: () => void) => { e.preventDefault(); fn(); };
  if (!ctrl && !e.altKey) {
    if (/^[0-9]$/.test(k)) return go(() => { S.typeFret(+k); hear(); });
    if (k === "+" || k === "-") return go(() => { const i = DURS.indexOf(S.beat()?.d ?? st.dur) + (k === "+" ? 1 : -1); if (DURS[i]) S.setDuration(DURS[i]); });
    if (k === "ArrowLeft" || k === "ArrowRight") return go(() => S.moveBeat(k === "ArrowRight" ? 1 : -1, e.shiftKey));
    if (!e.shiftKey && (k === "ArrowUp" || k === "ArrowDown")) return go(() => S.moveString(k === "ArrowUp" ? -1 : 1));
    if (k === "Home" || k === "End") return go(() => { st.anchor = null; st.cur.beat = k === "Home" ? 0 : S.voice().length; S.clamp(); S.refresh(); });
    if (k === "Tab" && document.activeElement === scroller) return go(() => S.moveBar(e.shiftKey ? -1 : 1));
    if (k === "Delete" || k === "Backspace") return go(S.removeNote);
    if (k === "Escape") return go(() => { if (player.playing) player.stop(); st.anchor = null; S.refresh(); });
  }
  const c = keymap.get(name);
  if (c) go(() => { if (enabled(c)) c.run!(); });
});

let rw = 0, ready = false;
new ResizeObserver(() => { if (ready && scroller.clientWidth !== rw) { rw = scroller.clientWidth; requestAnimationFrame(() => S.refresh(true)); } }).observe(scroller);
document.fonts.load("32px Bravura").then(() => {
  ready = true;
  layoutChrome();
  rw = scroller.clientWidth;
  S.refresh(true);
  scroller.focus({ preventScroll: true });
  initOpen();
});
if (import.meta.env.DEV) Object.assign(window, { sashimi: { S, st, prefs, cmd, player, load } });
