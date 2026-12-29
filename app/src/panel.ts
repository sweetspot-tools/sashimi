// Pannello inferiore: manico o pad della batteria, tastiera di pianoforte, piano roll.
import * as S from "./state";
import { prefs, st } from "./state";
import { Beat, DRUM_KIT, Q, barTicks, beatTicks, fretted, midiOf, pitchName, soundingMidi } from "./model";
import { cmd } from "./commands";
import { player } from "./player";
import { createAudition } from "./harmony/audition";
import { activeScale } from "./harmony/authored";
import { parseChordSymbol } from "./harmony/chords";
import { PitchMark, ScaleContext, fretPitches, markPitch, scaleStatus } from "./harmony/overlay";

const root = document.getElementById("panel")!;
const BLACK = [1, 3, 6, 8, 10];
const isBlack = (m: number) => BLACK.includes(m % 12);
const hear = (midi: number) => { const n = S.beat()?.notes.find(x => midiOf(S.track(), x) === midi); if (n) player.preview(S.track(), st.cur.track, [n]); };
const hearNote = () => { const n = S.note(); if (n) hear(midiOf(S.track(), n)); };

/**
 * Ascolto: modo esplicito del pannello (o Alt+clic al volo). Suona un insieme temporaneo senza toccare brano, cursore, selezione o cronologia.
 * L'insieme si svuota quando il pannello si chiude, si torna a scrivere, cambia traccia o brano, il suono si guasta, o scatta il panico.
 */
let auditing = false, auditTrack = -1, auditSong: unknown = null;
const audition = createAudition({
  sound: midis => { auditTrack = st.cur.track; auditSong = st.song; player.audition(S.track(), st.cur.track, midis); },
  release: () => player.release(),
});
export const auditionMode = () => auditing;
export const auditionSet = () => audition.set;
function dropAudition(reason: Parameters<typeof audition.clear>[0]) {
  const had = audition.set.length > 0;
  audition.clear(reason);
  if (had) drawPanel();
}
player.onAuditionFail = () => dropAudition("audio-unavailable");
player.onRelease = () => dropAudition("panic");
window.addEventListener("blur", () => dropAudition("panic"));
document.addEventListener("visibilitychange", () => { if (document.hidden) dropAudition("panic"); });
export function setAuditionMode(on: boolean) {
  if (on === auditing) return;
  auditing = on;
  if (!on) audition.clear("insert-mode");
  drawPanel();
}
export function releaseAudition() { audition.release(); }
/** Sovrapposizione dell'accordo: spenta di default, personale come il resto della vista. */
let chordOverlay = false;
export const chordOverlayOn = () => chordOverlay;
export function setChordOverlay(on: boolean) { if (on !== chordOverlay) { chordOverlay = on; drawPanel(); } }
/** L'accordo scritto in vigore al cursore: l'ultima sigla a o prima del movimento, sulla traccia e voce del cursore, poi sulla prima voce delle altre. */
function authoredChord(): ScaleContext["chord"] {
  const find = (ti: number, vi: number) => {
    for (let b = st.cur.bar; b >= 0; b--) {
      const v = st.song.tracks[ti]?.bars[b]?.[vi] ?? [];
      for (let i = b === st.cur.bar && ti === st.cur.track && vi === st.cur.voice ? st.cur.beat : v.length - 1; i >= 0; i--) {
        const c = v[i]?.chord && parseChordSymbol(v[i].chord!);
        if (c) return { chord: c, source: "authored" as const };
      }
    }
    return undefined;
  };
  return find(st.cur.track, st.cur.voice) ?? st.song.tracks.map((_, ti) => ti).filter(ti => ti !== st.cur.track).map(ti => find(ti, 0)).find(Boolean);
}
/** La scala dichiarata in vigore al cursore e l'accordo scritto. La scala derivata arriva con la proposta (Compiti 14 e 15). */
function scaleContext(): ScaleContext {
  const a = activeScale(st.song.bars, st.cur.bar), chord = authoredChord();
  return { ...(a ? { source: "authored" as const, decl: a.decl } : { source: "none" as const }), ...(chord ? { chord } : {}) };
}
/** Altezze scelte: quelle già sul movimento del cursore e l'insieme dell'ascolto, in suono reale. */
function selectedPitches(): number[] {
  const t = S.track(), shift = t.kind === "drums" ? 0 : t.transpose ?? 0;
  return [...(S.beat()?.notes ?? []).map(n => soundingMidi(t, n)), ...audition.set.map(m => m + shift)];
}
const GLYPH = (m: PitchMark, cx: number, cy: number) =>
  m.shape === "ring" ? `<circle class="gl ring" cx="${cx}" cy="${cy}" r="3.5"/>`
    : m.shape === "filled" ? `<circle class="gl filled" cx="${cx}" cy="${cy}" r="4.5"/>`
      : m.shape === "square" ? `<rect class="gl square" x="${cx - 3.5}" y="${cy - 3.5}" width="7" height="7"/>`
        : m.shape === "diamond" ? `<path class="gl diamond" d="M${cx} ${cy - 5}l5 5-5 5-5-5z"/>` : "";

/** Un clic dal pannello: ascolta invece di scrivere, in modo Ascolto o tenendo Alt. */
function auditPick(midi: number) { audition.toggle(midi); drawPanel(); }

/** Movimenti che suonano adesso, o quello sotto il cursore. */
function sounding(): Beat[] {
  const p = st.play;
  if (!p) return S.beat() ? [S.beat()!] : [];
  return (S.track().bars[p.bar] ?? []).flatMap(v => { let k = 0; for (const b of v) { k += beatTicks(b); if (k > p.tick) return [b]; } return []; });
}

function fretboard() {
  const ctx = scaleContext(), sel = selectedPitches(), pitch = fretPitches(S.track());
  const t = S.track(), n = t.strings.length, F = 24, W = 1200, H = n * 17 + 22, x = (f: number) => (f ? 40 + (f - 0.5) * 48 : 20), y = (s: number) => 12 + s * 17;
  return `<svg viewBox="0 0 ${W} ${H}" style="height:${Math.max(132, H)}px"><rect class="wood" x="40" y="4" width="${F * 48}" height="${n * 17 - 1}"/>${Array.from({ length: F + 1 }, (_, f) => `<path class="${f ? "fr" : "nut"}" d="M${40 + f * 48} 4v${n * 17 - 1}"/>${f ? `<text x="${x(f)}" y="${H - 5}" text-anchor="middle">${f}</text>` : ""}`).join("")}${[3, 5, 7, 9, 15, 17, 19, 21].map(f => `<circle class="dot" cx="${x(f)}" cy="${4 + (n * 17 - 1) / 2}" r="4"/>`).join("")}${[12, 24].map(f => `<circle class="dot" cx="${x(f)}" cy="${y(1) + 8}" r="4"/><circle class="dot" cx="${x(f)}" cy="${y(n - 2) - 8}" r="4"/>`).join("")}${t.strings.map((_, s) => `<path class="st${s === st.cur.s ? " act" : ""}" stroke-width="${Math.min(4, 0.9 + s * 0.35)}" d="M4 ${y(s)}H${W - 8}"/>`).join("")}${t.strings.map((m, s) => Array.from({ length: F + 1 }, (_, f) => { const mk = markPitch(pitch(s, f), ctx, { chordOverlay, selected: sel }); return `<rect class="hit${audition.set.includes(m + t.capo + f) ? " aud" : ""}" data-s="${s}" data-f="${f}" x="${f ? 40 + (f - 1) * 48 : 0}" y="${y(s) - 8.5}" width="${f ? 48 : 40}" height="17" aria-label="${mk.ariaLabel}"><title>${mk.ariaLabel}</title></rect>${GLYPH(mk, x(f), y(s))}`; }).join("")).join("")}${sounding().flatMap(b => b.notes).map(q => `<g class="fn"><circle cx="${x(q.f)}" cy="${y(q.s)}" r="8"/><text x="${x(q.f)}" y="${y(q.s) + 3.5}" text-anchor="middle">${pitchName(midiOf(t, q))}</text></g>`).join("")}</svg>`;
}

function pads() {
  const on = new Set(sounding().flatMap(b => b.notes.map(n => n.f)));
  return `<div class="pads">${DRUM_KIT.map(([m, l]) => `<button type="button" data-midi="${m}" class="${on.has(m) ? "on" : ""}${audition.set.includes(m) ? " aud" : ""}" aria-pressed="${on.has(m)}">${l}</button>`).join("")}</div>`;
}

/** L'altezza di cui l'elenco delle posizioni è aperto: solo mentre l'utente lo chiede, mai dopo un altro clic. */
let chooseMidi: number | null = null;
/** Le posizioni possibili di un'altezza, come pulsanti sotto la tastiera. Vuoto se non serve scegliere. */
function chooser(): string {
  if (chooseMidi === null) return "";
  const alts = S.fingerings(chooseMidi);
  if (alts.length < 2) { chooseMidi = null; return ""; }
  return `<div class="alts" role="group" aria-label="Posizioni di ${pitchName(chooseMidi)}${Math.floor(chooseMidi / 12) - 1}">${alts.map(p => `<button type="button" data-alt="${chooseMidi}:${p.s}:${p.f}">corda ${p.s + 1}, tasto ${p.f}</button>`).join("")}</div>`;
}

function keyboard() {
  const t = S.track(), on = new Set(sounding().flatMap(b => b.notes.map(n => midiOf(t, n))));
  const ctx = scaleContext(), sel = selectedPitches(), shift = t.kind === "drums" ? 0 : t.transpose ?? 0;
  const [lo, hi] = range(), W = 23, whites: string[] = [], blacks: string[] = [];
  let x = 0;
  for (let m = 21; m <= 108; m++) {
    const c = `${on.has(m) ? " on" : ""}${audition.set.includes(m) ? " aud" : ""}${m < lo || m > hi ? " out" : ""}`, mk = markPitch(m + shift, ctx, { chordOverlay, selected: sel }), title = `<title>${mk.ariaLabel}</title>`, label = ` aria-label="${mk.ariaLabel}"`;
    if (isBlack(m)) blacks.push(`<rect class="bk${c}" data-midi="${m}" x="${x - 7}" y="1" width="14" height="72" rx="2"${label}>${title}</rect>${GLYPH(mk, x, 62)}`);
    else {
      whites.push(`<rect class="wk${c}" data-midi="${m}" x="${x}" y="1" width="${W}" height="116" rx="2"${label}>${title}</rect>${GLYPH(mk, x + W / 2, 98)}${m % 12 === 0 ? `<text class="oct" x="${x + W / 2}" y="111" text-anchor="middle">Do${m / 12 - 1}</text>` : ""}`);
      x += W;
    }
  }
  return `<svg viewBox="0 0 ${x} 119">${whites.join("")}${blacks.join("")}</svg>${chooser()}`;
}

/* ---------- piano roll ---------- */
const PXQ = 46, HEAD = 16;
function range(): [number, number] {
  const t = S.track();
  return fretted(t) ? [Math.min(...t.strings) + t.capo, Math.min(108, Math.max(...t.strings) + t.capo + 24)] : [21, 108];
}
/** Altezze delle righe, dall'alto. */
function rows(): number[] {
  const t = S.track();
  if (t.kind === "drums") {
    const extra = new Set(t.bars.flat(2).flatMap(b => b.notes.map(n => n.f)).filter(f => !DRUM_KIT.some(d => d[0] === f)));
    return [...DRUM_KIT.map(d => d[0]), ...extra];
  }
  const [lo, hi] = range();
  return Array.from({ length: hi - lo + 1 }, (_, i) => hi - i);
}
/** Inizio di ogni battuta, più la fine dell'ultima: si ricalcola con la griglia. */
let starts: number[] = [0];
const barX = (bar: number) => starts[Math.min(bar, starts.length - 1)];
let rowList: number[] = [], rowH = 13, rollTrack = "", rollAt = "";

// Le note stanno in un gruppo per battuta: si riscrive solo il gruppo che cambia.
let rollFrame = "", drawnBars: string[] = [], drawnCells: object[] = [];
const rollKey = () => { const t = S.track(); return `${t.kind}|${t.strings}|${t.capo}|${rows()}|${JSON.stringify(st.song.bars.map(b => [b.ts, b.section]))}`; };
function rollNotes() {
  const t = S.track(), cells = S.snap.tracks[st.cur.track].bars, at = new Map(rowList.map((m, i) => [m, HEAD + i * rowH])), grid = document.getElementById("rollgrid")!, groups = grid.querySelectorAll("g");
  cells.forEach((cell, m) => {
    const x0 = starts[m], here = m === st.cur.bar, key = `${t.color}|${st.cur.voice}|${here ? `${st.cur.beat},${st.cur.s}` : ""}`;
    if (drawnCells[m] !== cell || drawnBars[m] !== key) {
      drawnCells[m] = cell; drawnBars[m] = key;
      let ev = "";
      cell.forEach((v, vi) => {
        let k = 0;
        v.forEach((bt, bi) => {
          const x = x0 + (k / Q) * PXQ, w = (beatTicks(bt) / Q) * PXQ, cur = here && vi === st.cur.voice && bi === st.cur.beat;
          for (const n of bt.notes) {
            const y = at.get(midiOf(t, n));
            if (y === undefined) continue;
            ev += `<rect class="ev${vi !== st.cur.voice ? " dim" : ""}${n.tie ? " tied" : ""}${cur && n.s === st.cur.s ? " cur" : ""}" data-n="${m},${vi},${bi},${n.s}" x="${x + 0.5}" y="${y + 1}" width="${Math.max(3, w - 1.5)}" height="${rowH - 2}" rx="2.5" fill="${t.color}"><title>${S.noteName(t, midiOf(t, n))}</title></rect>`;
          }
          k += beatTicks(bt);
        });
      });
      groups[m].innerHTML = ev;
    }
    if (here) {
      const v = cell[st.cur.voice] ?? [], b = v[st.cur.beat], k = v.slice(0, st.cur.beat).reduce((a, q) => a + beatTicks(q), 0), el = document.getElementById("rollbeat")!;
      el.setAttribute("x", String(x0 + (k / Q) * PXQ));
      el.setAttribute("width", String(b ? (beatTicks(b) / Q) * PXQ : 0));
    }
  });
}

function roll() {
  const t = S.track(), drums = t.kind === "drums";
  rowList = rows(); rowH = drums ? 15 : 13;
  starts = [0];
  for (const b of st.song.bars) starts.push(starts[starts.length - 1] + (barTicks(b) / Q) * PXQ);
  const W = barX(st.song.bars.length), H = HEAD + rowList.length * rowH, KW = drums ? 104 : 52;
  const keys = rowList.map((m, i) => drums
    ? `<text class="dl" x="6" y="${HEAD + i * rowH + 12}">${S.noteName(t, m)}</text>`
    : `<rect class="${isBlack(m) ? "bk" : "wk"}" data-key="${m}" x="0" y="${HEAD + i * rowH}" width="${isBlack(m) ? 32 : KW}" height="${rowH}"/>${m % 12 === 0 ? `<text class="kl" x="${KW - 4}" y="${HEAD + i * rowH + 10}" text-anchor="end" pointer-events="none">Do${m / 12 - 1}</text>` : ""}`).join("");
  let g = rowList.map((m, i) => (drums ? i % 2 : isBlack(m)) ? `<rect class="rb" x="0" y="${HEAD + i * rowH}" width="${W}" height="${rowH}"/>` : "").join("");
  if (!drums) g += rowList.map((m, i) => (m % 12 === 0 ? `<path class="go" d="M0 ${HEAD + (i + 1) * rowH}H${W}"/>` : "")).join("");
  st.song.bars.forEach((b, m) => {
    const x0 = barX(m), step = 4 / b.ts[1];
    g += `<path class="gb" d="M${x0} 0V${H}"/><text x="${x0 + 4}" y="11">${m + 1}${b.section ? ` ${b.section.replace(/[<&]/g, "")}` : ""}</text>`;
    for (let i = 1; i < b.ts[0]; i++) g += `<path class="gl" d="M${x0 + i * step * PXQ} ${HEAD}V${H}"/>`;
  });
  return `<div class="roll"><svg class="keys" width="${KW}" height="${H}">${keys}</svg><svg id="rollgrid" width="${W}" height="${H}">${g}<rect id="rollbeat" class="curb" y="${HEAD}" height="${H - HEAD}"/>${st.song.bars.map(() => "<g></g>").join("")}<path id="rollhead"/></svg></div>`;
}

const HINTS = {
  instrument: () => (auditing ? "Ascolto: clic per aggiungere o togliere un suono, nulla viene scritto" : fretted(S.track()) ? "Clic su una posizione per scriverla nel movimento attivo. Alt+clic ascolta senza scrivere" : "Clic su un pezzo per aggiungerlo o toglierlo dal movimento attivo. Alt+clic ascolta senza scrivere"),
  keyboard: () => (auditing ? "Ascolto: clic per aggiungere o togliere un suono, nulla viene scritto" : "Clic su un tasto per aggiungere o togliere la nota dal movimento attivo. Alt+clic ascolta senza scrivere"),
  roll: () => "Clic sulla griglia per inserire una nota, trascinala in verticale per cambiare altezza, Canc per eliminarla",
};
let lastBeat = "";
const audControls = () => `<span class="scale-status" role="status">${scaleStatus(scaleContext())}</span><button type="button" data-aud="chord" aria-pressed="${chordOverlay}" title="Segna le note dell'accordo in vigore">Accordo</button><span class="aud-set" aria-live="polite">${audition.set.map(m => `${pitchName(m)}${Math.floor(m / 12) - 1}`).join(" ")}</span><button type="button" data-aud="mode" aria-pressed="${auditing}" title="Ascolto: suona senza scrivere">Ascolto</button>${auditing ? '<button type="button" data-aud="release" title="Tace subito ogni suono dell\'ascolto">Rilascia</button>' : ""}`;
export function drawPanel() {
  const mode = prefs.panel, t = S.track();
  root.hidden = mode === "none" || !(mode in HINTS);
  if (audition.set.length && (root.hidden || auditTrack !== st.cur.track || auditSong !== st.song)) audition.clear(root.hidden ? "panel-closed" : auditSong !== st.song ? "document-changed" : "track-changed");
  if (root.hidden) { root.innerHTML = ""; rollTrack = ""; return; }
  // il pianoforte non ha un manico, la batteria non ha altezze: si mostra la vista equivalente
  const view = mode === "roll" ? "roll" : t.kind === "keys" ? "keyboard" : t.kind === "drums" ? "pads" : mode === "instrument" ? "frets" : "keyboard";
  if (view === "roll") {
    const k = rollKey();
    if (root.querySelector(".roll") && k === rollFrame) { rollNotes(); return rollFollow(); }
    rollFrame = k; drawnBars = []; drawnCells = [];
  }
  const old = root.querySelector<HTMLElement>(".roll"), pos = old ? [old.scrollLeft, old.scrollTop] : null;
  const tab = (id: "roll" | "instrument" | "keyboard", l: string) => `<button type="button" data-panel="${id}" aria-pressed="${mode === id}">${l}</button>`;
  root.innerHTML = `<div class="phead"><div class="seg">${tab("roll", "Piano roll")}${tab("instrument", t.kind === "drums" ? "Batteria" : "Manico")}${tab("keyboard", "Tastiera")}</div><span>${HINTS[view === "pads" ? "instrument" : view === "frets" ? "instrument" : view]()}</span><span class="grow"></span>${view === "roll" ? "" : audControls()}<button type="button" class="x" data-panel="none" aria-label="Chiudi il pannello" title="Chiudi">✕</button></div><div class="${view === "roll" ? "" : "pbody"}">${{ roll, frets: fretboard, pads, keyboard }[view]()}</div>`;
  if (view !== "roll") { rollTrack = ""; return; }
  rollNotes();
  const el = root.querySelector<HTMLElement>(".roll")!, key = `${st.cur.track}:${t.kind}:${rowList.length}`, now = `${st.cur.bar}:${st.cur.beat}`;
  if (pos && rollTrack === key) { el.scrollLeft = pos[0]; el.scrollTop = pos[1]; }
  else {
    const all = t.bars.flat(2).flatMap(b => b.notes.map(n => rowList.indexOf(midiOf(t, n)))), mid = all.length ? (Math.min(...all) + Math.max(...all)) / 2 : rowList.length / 2;
    el.scrollTop = HEAD + mid * rowH - el.clientHeight / 2;
    rollAt = "";
  }
  rollTrack = key;
  if (rollAt !== now) rollFollow();
}
/** Tiene in vista la battuta attiva. */
function rollFollow() {
  if (!st.play) document.getElementById("rollhead")!.removeAttribute("d");
  const el = root.querySelector<HTMLElement>(".roll")!, now = `${st.cur.bar}:${st.cur.beat}`;
  if (rollAt !== now && !drag && !player.playing) {
    const x = barX(st.cur.bar), w = barX(st.cur.bar + 1) - x, vis = el.clientWidth - 110;
    if (x < el.scrollLeft || x + w > el.scrollLeft + vis) el.scrollLeft = Math.max(0, x - 40);
  }
  rollAt = now;
}

/** Durante la riproduzione: cursore del piano roll e tasti accesi. Si muove solo a ogni nuovo attacco. */
let headAt = -1;
export function followPanel(onset: number) {
  const p = st.play;
  if (root.hidden || !p) return;
  const head = document.getElementById("rollhead");
  if (head) {
    const x = barX(p.bar) + (onset / Q) * PXQ;
    if (x === headAt && head.hasAttribute("d")) return;
    headAt = x;
    const el = root.querySelector<HTMLElement>(".roll")!;
    head.setAttribute("d", `M${x} 0V${HEAD + rowList.length * rowH}`);
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 140) el.scrollLeft = x - 40;
    return;
  }
  const key = JSON.stringify(sounding().map(b => b.notes)) + p.bar;
  if (key !== lastBeat) { lastBeat = key; drawPanel(); }
}

let drag: { pointer: number } | null = null;
const rowAt = (e: PointerEvent) => { const r = document.getElementById("rollgrid")!.getBoundingClientRect(); return rowList[Math.max(0, Math.min(rowList.length - 1, Math.floor((e.clientY - r.top - HEAD) / rowH)))]; };
root.addEventListener("pointerdown", e => {
  const t = e.target as Element, grid = t.closest("#rollgrid"), key = t.closest<HTMLElement>("[data-key]");
  if (e.button) return;
  if (key) { const p = S.place(+key.dataset.key!, S.track(), []); if (p) player.preview(S.track(), st.cur.track, [p]); return; }
  if (!grid) return;
  e.preventDefault();
  document.getElementById("score-scroll")!.focus({ preventScroll: true });
  const ev = t.closest<SVGElement>("[data-n]");
  if (ev) {
    const [bar, voice, beat, s] = ev.dataset.n!.split(",").map(Number);
    Object.assign(st.cur, { bar, voice, beat, s }); st.anchor = null; S.follow();
    drag = { pointer: e.pointerId };
    S.sounding(hearNote, S.refresh);
    return;
  }
  const r = grid.getBoundingClientRect(), x = e.clientX - r.left, midi = rowAt(e);
  if (e.clientY - r.top < HEAD) return;
  let bar = 0; while (bar < st.song.bars.length - 1 && barX(bar + 1) <= x) bar++;
  S.sounding(() => hear(midi), () => S.insertAt(bar, Math.min(barTicks(st.song.bars[bar]) - 1, ((x - barX(bar)) / PXQ) * Q), midi));
});
/** Nota o battuta sotto il puntatore nel piano roll. */
export function rollAtPoint(e: MouseEvent): { bar: number; note?: { voice: number; beat: number; s: number } } | null {
  const t = e.target as Element, grid = t.closest("#rollgrid"), n = t.closest<SVGElement>("[data-n]")?.dataset.n!;
  if (!grid) return null;
  if (n) { const [bar, voice, beat, s] = n.split(",").map(Number); return { bar, note: { voice, beat, s } }; }
  const x = e.clientX - grid.getBoundingClientRect().left;
  let bar = 0; while (bar < st.song.bars.length - 1 && barX(bar + 1) <= x) bar++;
  return { bar };
}
window.addEventListener("pointermove", e => {
  if (!drag || drag.pointer !== e.pointerId) return;
  const n = S.note(), midi = rowAt(e);
  if (!n || midiOf(S.track(), n) === midi) return;
  S.sounding(() => hear(midi), () => S.repitch(midi));
});
window.addEventListener("pointerup", () => (drag = null));
root.addEventListener("click", e => {
  const t = e.target as Element, f = t.closest<SVGElement>("[data-f]"), m = t.closest<HTMLElement>("[data-midi]"), p = t.closest<HTMLElement>("[data-panel]");
  if (p) {
    const id = p.dataset.panel!;
    if (id === "none") { prefs.panel = "none"; S.savePrefs(); S.refresh(true); } else if (prefs.panel !== id) cmd(`panel-${id}`).run!();
  }
  const alt = t.closest<HTMLElement>("[data-alt]");
  if (alt) {
    // una posizione scelta dall'elenco: scrive proprio quella, senza muovere il cursore
    const [midi, s, fret] = alt.dataset.alt!.split(":").map(Number);
    chooseMidi = null;
    S.sounding(() => hear(midi), () => S.togglePitch(midi, { s, f: fret }));
    document.getElementById("score-scroll")!.focus({ preventScroll: true });
    return;
  }
  const au = t.closest<HTMLElement>("[data-aud]");
  if (au) {
    if (au.dataset.aud === "mode") setAuditionMode(!auditing); else if (au.dataset.aud === "chord") setChordOverlay(!chordOverlay); else releaseAudition();
    document.getElementById("score-scroll")!.focus({ preventScroll: true });
    return;
  }
  if ((auditing || e.altKey) && (f || m)) {
    const tr = S.track(), midi = m ? +m.dataset.midi! : tr.strings[+f!.dataset.s!] + tr.capo + +f!.dataset.f!;
    auditPick(midi);
    document.getElementById("score-scroll")!.focus({ preventScroll: true });
    return;
  }
  if (chooseMidi !== null) { chooseMidi = null; drawPanel(); }
  if (f) { S.sounding(hearNote, () => S.setFret(+f.dataset.f!, +f.dataset.s!, true)); }
  if (m) { S.sounding(() => hear(+m.dataset.midi!), () => S.togglePitch(+m.dataset.midi!)); }
  if (p || f || m) document.getElementById("score-scroll")!.focus({ preventScroll: true });
});
/** Tasto destro su un tasto della tastiera di uno strumento a corde: se l'altezza si suona in più modi, elenca le posizioni. */
root.addEventListener("contextmenu", e => {
  const m = (e.target as Element).closest<HTMLElement>("[data-midi]");
  if (!m || !fretted(S.track())) return;
  e.preventDefault();
  const midi = +m.dataset.midi!;
  chooseMidi = S.fingerings(midi).length > 1 ? midi : null;
  drawPanel();
});
