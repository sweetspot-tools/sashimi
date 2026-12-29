// Pannello inferiore: manico o pad della batteria, tastiera di pianoforte, piano roll.
import * as S from "./state";
import { prefs, st } from "./state";
import { Beat, DRUM_KIT, KEY_NAMES, Q, barTicks, beatTicks, fretted, midiOf, pitchName, soundingMidi } from "./model";
import { cmd } from "./commands";
import { player } from "./player";
import { createAudition } from "./harmony/audition";
import { clampGeometry, nudge, tabOrder } from "./harmony/geometry";
import { guideHooks, setGuide } from "./guideapi";
import { activeScale } from "./harmony/authored";
import { compatibleKey, scaleById } from "./harmony/catalog";
import { previewConfirm } from "./harmony/confirm";
import { Analysis, createGuidance, revisionOf } from "./harmony/engine";
import { ReviewItem, confidenceOf, dismiss, nextProposal, panelScale, restore, reviewList } from "./harmony/review";
import type { TonalProposal } from "./harmony/segment";
import { form } from "./dialogs";
import { chordInForce } from "./harmony/inforce";
import { lastResult } from "./harmony/memo";
import { PitchMark, ScaleContext, fretPitches, markPitch, scaleStatus } from "./harmony/overlay";

const root = document.getElementById("panel")!, guideEl = document.getElementById("guide")!;
const BLACK = [1, 3, 6, 8, 10];
const isBlack = (m: number) => BLACK.includes(m % 12);
const hear = (midi: number) => { const n = S.beat()?.notes.find(x => midiOf(S.track(), x) === midi); if (n) player.preview(S.track(), st.cur.track, [n]); };
const hearNote = () => { const n = S.note(); if (n) hear(midiOf(S.track(), n)); };

/**
 * Ascolto: modo esplicito del pannello (o Alt+clic al volo). Suona un insieme temporaneo senza toccare brano, cursore, selezione o cronologia.
 * L'insieme si svuota quando il pannello si chiude, si torna a scrivere, cambia traccia o brano, il suono si guasta, o scatta il panico.
 */
let auditTrack = -1, auditSong: unknown = null, lastMode: "insert" | "audition" = prefs.guide.mode;
const isAuditing = () => prefs.guide.mode === "audition";
const audition = createAudition({
  sound: midis => { auditTrack = st.cur.track; auditSong = st.song; player.audition(S.track(), st.cur.track, midis); },
  release: () => player.release(),
});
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
  if (on !== isAuditing()) setGuide({ mode: on ? "audition" : "insert" });
}
export function releaseAudition() { audition.release(); }
guideHooks.release = releaseAudition;
/** Sovrapposizione dell'accordo: spenta di default, personale come il resto della vista. */
export function setChordOverlay(on: boolean) { if (on !== prefs.guide.chord) setGuide({ chord: on }); }
const authoredChord = (): ScaleContext["chord"] => chordInForce(st.song, st.cur);
/** La scala del pannello: quella dichiarata, o la proposta derivata se affidabile e segnata come tale, o nessuna. Più l'accordo scritto in vigore. */
function scaleContext(): ScaleContext {
  const base = (gm ??= buildModel()).scale, chord = authoredChord();
  return { ...base, ...(chord ? { chord } : {}) };
}
/** Altezze scelte, in suono reale: quelle già sul movimento del cursore, e a parte l'insieme dell'ascolto. */
function selectedPitches(): { selected: number[]; auditioned: number[] } {
  const t = S.track(), shift = t.kind === "drums" ? 0 : t.transpose ?? 0;
  return { selected: (S.beat()?.notes ?? []).map(n => soundingMidi(t, n)), auditioned: audition.set.map(m => m + shift) };
}

/* ---------- proposte tonali: analisi attorno al cursore e revisione di tutto il brano ---------- */
/** L'analisi è un dato derivato: vive qui in memoria, non entra mai nel brano né nella cronologia. */
const guidance = createGuidance();
interface GuideModel { scale: ScaleContext; proposals: TonalProposal[]; items: ReviewItem[]; whole: boolean; stale: boolean; analysis: Analysis | null }
let gm: GuideModel | null = null;
const dismissedSet = () => new Set(prefs.dismissedProposals);
/** Nella riproduzione il pannello si ridisegna a ogni attacco ma il brano, la battuta del cursore e le scelte non cambiano: l'analisi non si rifà. */
const modelFor = lastResult((_rev: number, _bar: number, _song: unknown, _dismissed: unknown, _whole: boolean) => buildModel());
function buildModel(): GuideModel {
  let analysis: Analysis | null = null;
  try { analysis = guidance.current(st.song, st.cur.bar); } catch { analysis = null; /* un brano che l'analisi non sa leggere non rompe il pannello */ }
  const a = activeScale(st.song.bars, st.cur.bar)?.decl ?? null;
  const scale: ScaleContext = analysis ? panelScale(analysis, a, st.cur.bar) : a ? { source: "authored", decl: a } : { source: "none" };
  // una revisione completa vale solo per il contenuto per cui è stata fatta (l'annulla ridà un oggetto nuovo con lo stesso contenuto, un altro brano ha un contenuto diverso): altrimenti non si presenta più come proposta, né si può confermare
  let whole = wholeRun ? null : guidance.whole(), stale = false;
  if (whole) { try { stale = whole.stale || whole.revision !== revisionOf(st.song); } catch { stale = true; } }
  if (stale) whole = null;
  const shown = whole ?? analysis, proposals = shown?.proposals ?? [];
  return { scale, proposals, items: reviewList(proposals, dismissedSet()), whole: !!whole, stale, analysis };
}

let wholeRun: { aborted: boolean } | null = null, wholeNote = "", wholeSong: unknown = null, wholeRev = "";
/** Analizza tutta la composizione, a pezzi e interrompibile: si ferma se il pannello si chiude, se il brano cambia, o a richiesta. */
async function runWhole() {
  if (wholeRun) return;
  if (!prefs.guide.open) setGuide({ open: true });
  const signal = { aborted: false }, song = st.song;
  wholeRun = signal; wholeSong = song; wholeNote = ""; wholeRev = revisionOf(song);
  drawGuide();
  try {
    const r = await guidance.runWhole(song, signal);
    if (!r && !signal.aborted) wholeNote = "La composizione è cambiata durante l'analisi: riprova";
  } catch { wholeNote = "Analisi non riuscita"; }
  if (wholeRun === signal) wholeRun = null;
  drawGuide();
}
function cancelWhole(note = "Analisi interrotta") {
  if (!wholeRun) return;
  wholeRun.aborted = true; wholeRun = null; wholeNote = note;
}
guideHooks.whole = () => { void runWhole(); };

function moveToBar(bar: number) {
  st.cur.bar = bar; st.cur.beat = 0; st.anchor = null;
  S.clamp(); S.follow(); S.refresh();
}
/** Proposta seguente o precedente: sposta solo il cursore, non scrive nulla e non tocca la cronologia. */
function stepProposal(d: 1 | -1) {
  const m = buildModel(), item = nextProposal(m.items, st.cur.bar, d);
  if (!item) { st.hint = `${d === 1 ? "Nessuna proposta più avanti" : "Nessuna proposta più indietro"}${m.whole ? "" : ": analizza tutta la composizione per vederle tutte"}`; S.refresh(); return; }
  moveToBar(item.from);
  st.hint = item.label;
  S.refresh();
}
guideHooks.step = stepProposal;

/** La conferma passa da una finestra con ciò che cambia: scala (la migliore o un'alternativa), confini, armatura, scala assistente e grafia. Un solo passo annullabile. */
function openConfirm(p: TonalProposal) {
  const base = { at: p.from, key: true, scale: true, respell: true };
  const pv = previewConfirm(st.song, p, base);
  if (pv.diagnostics.length) { S.confirmTonal(p, base); return; }
  const name = (c: TonalProposal["best"]) => `${pitchName(c.tonic)} ${scaleById(c.scaleId)?.names.it ?? c.scaleId}`;
  const cands = [p.best, ...p.alternatives];
  const keyName = (c: TonalProposal["best"]) => KEY_NAMES.find(k => k[0] === compatibleKey(c.tonic, c.scaleId))?.[1] ?? "";
  const yn: [string, string][] = [["yes", "Sì"], ["no", "No"]];
  const extra = [pv.linked.length ? `si aggiornano anche le battute ${pv.linked.map(l => `${l.from + 1}-${l.to + 1}`).join(", ")}` : "", pv.skippedTracks.length ? `non si riscrivono le tracce ${pv.skippedTracks.map(t => st.song.tracks[t]?.name ?? t + 1).join(", ")}` : ""].filter(Boolean).join("; ");
  form(`Conferma la tonalità. Il suono delle note non cambia: ${pv.respellings.length} cambiano grafia, ${pv.replaced.length} dichiarazioni sostituite${extra ? `; ${extra}` : ""}`, [
    { id: "cand", label: "Scala", value: "0", options: cands.map((c, i) => [String(i), `${name(c)}, armatura ${keyName(c)}, affidabilità ${CONF[confidenceOf(c.confidence)]}`] as [string, string]) },
    { id: "at", label: "Dalla battuta", value: String(p.from + 1), type: "number", min: 1, max: st.song.bars.length },
    { id: "to", label: "Alla battuta", value: String(p.to + 1), type: "number", min: 1, max: st.song.bars.length },
    { id: "key", label: "Scrivi l'armatura", value: "yes", options: yn },
    { id: "scale", label: "Scrivi la scala assistente", value: "yes", options: yn },
    { id: "respell", label: "Adatta alterazioni e grafia", value: "yes", options: yn },
  ], v => {
    const chosen = cands[Number(v.cand)] ?? p.best;
    S.confirmTonal({ ...p, best: chosen }, { at: Math.round(+v.at) - 1, to: Math.round(+v.to) - 1, key: v.key === "yes", scale: v.scale === "yes", respell: v.respell === "yes" });
  }, "Conferma");
}

const CONF = { high: "alta", medium: "media", low: "bassa" } as const;
/** L'elenco delle proposte, la nota discreta sul possibile cambio di tonalità e il comando per rivedere tutto il brano. */
function reviewHtml(m: GuideModel): string {
  const running = !!wholeRun, off = dismissedSet();
  const hint = m.proposals.find(p => p.conflicts && !off.has(p.id));
  const note = hint ? `<div class="gnote" role="status">Possibile cambio di tonalità dalla battuta ${hint.from + 1}: ${pitchName(hint.best.tonic)} ${scaleById(hint.best.scaleId)?.names.it ?? ""}</div>` : "";
  const rows = m.items.map(i => `<li class="gitem${i.dismissed ? " off" : ""}" data-id="${i.id}"><span class="glabel">${i.label}</span><span class="gconf" title="Affidabilità della proposta">affidabilità ${CONF[i.confidence]}</span>${i.conflicts ? `<span class="gnote2">${i.governedBy === "scale" ? "diversa dalla scala dichiarata" : "diversa dall'armatura dichiarata"}</span>` : ""}${i.dismissed ? '<span class="gnote2">scartata</span>' : ""}<button type="button" data-rev="go" data-id="${i.id}">Vai</button><button type="button" data-rev="confirm" data-id="${i.id}">Conferma…</button><button type="button" data-rev="${i.dismissed ? "restore" : "dismiss"}" data-id="${i.id}">${i.dismissed ? "Ripristina" : "Scarta"}</button></li>`).join("");
  const empty = m.items.length ? "" : '<li class="gempty">Prove insufficienti: nessuna proposta, la scala non si indovina</li>';
  const head = `<span class="gtitle">${m.whole ? "Tutta la composizione" : m.analysis ? `Attorno al cursore, battute ${m.analysis.scope.from + 1}-${m.analysis.scope.to + 1}` : "Proposte"}</span>${m.stale ? '<span class="gstale" role="status">La revisione completa non è più attuale: rilanciala</span>' : ""}${wholeNote ? `<span class="gnote2" role="status">${wholeNote}</span>` : ""}`;
  const action = running ? '<span role="status">Analisi in corso…</span><button type="button" data-rev="cancel">Interrompi</button>' : '<button type="button" data-rev="whole">Analizza tutta la composizione</button>';
  return `${note}<div class="greview" role="region" aria-label="Proposte tonali"><div class="gbar">${head}<span class="grow"></span>${action}</div><ul class="glist">${rows}${empty}</ul></div>`;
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
  return `<svg viewBox="0 0 ${W} ${H}" style="height:${Math.max(132, H)}px"><rect class="wood" x="40" y="4" width="${F * 48}" height="${n * 17 - 1}"/>${Array.from({ length: F + 1 }, (_, f) => `<path class="${f ? "fr" : "nut"}" d="M${40 + f * 48} 4v${n * 17 - 1}"/>${f ? `<text x="${x(f)}" y="${H - 5}" text-anchor="middle">${f}</text>` : ""}`).join("")}${[3, 5, 7, 9, 15, 17, 19, 21].map(f => `<circle class="dot" cx="${x(f)}" cy="${4 + (n * 17 - 1) / 2}" r="4"/>`).join("")}${[12, 24].map(f => `<circle class="dot" cx="${x(f)}" cy="${y(1) + 8}" r="4"/><circle class="dot" cx="${x(f)}" cy="${y(n - 2) - 8}" r="4"/>`).join("")}${t.strings.map((_, s) => `<path class="st${s === st.cur.s ? " act" : ""}" stroke-width="${Math.min(4, 0.9 + s * 0.35)}" d="M4 ${y(s)}H${W - 8}"/>`).join("")}${tabOrder(t.strings.length, F).map(([s, f]) => { const m = t.strings[s], mk = markPitch(pitch(s, f), ctx, { chordOverlay: prefs.guide.chord, ...sel }); return `<rect class="hit${audition.set.includes(m + t.capo + f) ? " aud" : ""}" data-s="${s}" data-f="${f}" tabindex="0" role="button" x="${f ? 40 + (f - 1) * 48 : 0}" y="${y(s) - 8.5}" width="${f ? 48 : 40}" height="17" aria-label="${mk.ariaLabel}"><title>${mk.ariaLabel}</title></rect>${GLYPH(mk, x(f), y(s))}`; }).join("")}${sounding().flatMap(b => b.notes).map(q => `<g class="fn"><circle cx="${x(q.f)}" cy="${y(q.s)}" r="8"/><text x="${x(q.f)}" y="${y(q.s) + 3.5}" text-anchor="middle">${pitchName(midiOf(t, q))}</text></g>`).join("")}</svg>`;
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

/** Il tasto che è la tappa del Tab: ricordato tra un ridisegno e l'altro, perché la riproduzione ridisegna a ogni attacco. */
let kbFocus = 60;
function keyboard() {
  const t = S.track(), on = new Set(sounding().flatMap(b => b.notes.map(n => midiOf(t, n))));
  const ctx = scaleContext(), sel = selectedPitches(), shift = t.kind === "drums" ? 0 : t.transpose ?? 0;
  const [lo, hi] = range(), W = 23, whites: string[] = [], blacks: string[] = [];
  let x = 0;
  for (let m = 21; m <= 108; m++) {
    const c = `${on.has(m) ? " on" : ""}${audition.set.includes(m) ? " aud" : ""}${m < lo || m > hi ? " out" : ""}`, mk = markPitch(m + shift, ctx, { chordOverlay: prefs.guide.chord, ...sel }), title = `<title>${mk.ariaLabel}</title>`, label = ` aria-label="${mk.ariaLabel}"`;
    if (isBlack(m)) blacks.push(`<rect class="bk${c}" data-midi="${m}" tabindex="${m === kbFocus ? 0 : -1}" role="button" x="${x - 7}" y="1" width="14" height="72" rx="2"${label}>${title}</rect>${GLYPH(mk, x, 62)}`);
    else {
      whites.push(`<rect class="wk${c}" data-midi="${m}" tabindex="${m === kbFocus ? 0 : -1}" role="button" x="${x}" y="1" width="${W}" height="116" rx="2"${label}>${title}</rect>${GLYPH(mk, x + W / 2, 98)}${m % 12 === 0 ? `<text class="oct" x="${x + W / 2}" y="111" text-anchor="middle">Do${m / 12 - 1}</text>` : ""}`);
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
  instrument: () => (isAuditing() ? "Ascolto: clic per aggiungere o togliere un suono, nulla viene scritto" : fretted(S.track()) ? "Clic su una posizione per scriverla nel movimento attivo. Alt+clic ascolta senza scrivere" : "Clic su un pezzo per aggiungerlo o toglierlo dal movimento attivo. Alt+clic ascolta senza scrivere"),
  keyboard: () => (isAuditing() ? "Ascolto: clic per aggiungere o togliere un suono, nulla viene scritto" : "Clic su un tasto per aggiungere o togliere la nota dal movimento attivo. Alt+clic ascolta senza scrivere"),
  roll: () => "Clic sulla griglia per inserire una nota, trascinala in verticale per cambiare altezza, Canc per eliminarla",
};
const audControls = () => `<span class="scale-status" role="status">${scaleStatus(scaleContext())}</span><button type="button" data-aud="chord" aria-pressed="${prefs.guide.chord}" title="Segna le note dell'accordo in vigore">Accordo</button><span class="aud-set" aria-live="polite">${audition.set.map(m => `${pitchName(m)}${Math.floor(m / 12) - 1}`).join(" ")}</span><button type="button" data-aud="mode" aria-pressed="${isAuditing()}" title="Ascolto: suona senza scrivere">Ascolto</button>${isAuditing() || audition.set.length ? '<button type="button" data-aud="release" title="Tace subito ogni suono dell\'ascolto">Rilascia</button>' : ""}`;
export function drawPanel() {
  drawRoll();
  drawGuide();
}
/** Il piano roll resta agganciato in basso. */
function drawRoll() {
  const t = S.track();
  root.hidden = prefs.panel !== "roll";
  if (root.hidden) { root.innerHTML = ""; rollTrack = ""; return; }
  const k = rollKey();
  if (root.querySelector(".roll") && k === rollFrame) { rollNotes(); return rollFollow(); }
  rollFrame = k; drawnBars = []; drawnCells = [];
  const old = root.querySelector<HTMLElement>(".roll"), pos = old ? [old.scrollLeft, old.scrollTop] : null;
  const open = (id: "fretboard" | "keyboard", l: string) => `<button type="button" data-guide-open="${id}" aria-pressed="${prefs.guide.open && prefs.guide.view === id}">${l}</button>`;
  root.innerHTML = `<div class="phead"><div class="seg"><button type="button" data-panel="roll" aria-pressed="true">Piano roll</button>${open("fretboard", t.kind === "drums" ? "Batteria" : "Manico")}${open("keyboard", "Tastiera")}</div><span>${HINTS.roll()}</span><span class="grow"></span><button type="button" class="x" data-panel="none" aria-label="Chiudi il pannello" title="Chiudi">✕</button></div><div>${roll()}</div>`;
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

/** Il pannello guida fluttuante: manico o tastiera con la scala, mai un obbligo e sempre chiudibile. */
const viewport = () => ({ w: window.innerWidth, h: window.innerHeight });
function applyGeometry() {
  const g = clampGeometry(prefs.guide, viewport());
  Object.assign(guideEl.style, { left: `${g.x}px`, top: `${g.y}px`, width: `${g.w}px`, height: `${g.h}px` });
}
let lastGuideBeat = "";
function drawGuide(reuseModel = false) {
  const g = prefs.guide, t = S.track();
  guideEl.hidden = !g.open;
  gm = null;
  if (wholeRun && (!g.open || wholeSong !== st.song || (() => { try { return revisionOf(st.song) !== wholeRev; } catch { return true; } })())) cancelWhole(g.open ? "La composizione è cambiata durante l'analisi: riprova" : "");
  // l'insieme dell'ascolto non sopravvive a nulla di ciò che lo rende insicuro
  if (audition.set.length) {
    const why = !g.open ? "panel-closed" : auditSong !== st.song ? "document-changed" : auditTrack !== st.cur.track ? "track-changed" : lastMode === "audition" && g.mode !== "audition" ? "insert-mode" : null;
    if (why) audition.clear(why);
  }
  lastMode = g.mode;
  if (!g.open) { guideEl.innerHTML = ""; return; }
  applyGeometry();
  gm = modelFor(reuseModel, st.rev, st.cur.bar, st.song, prefs.dismissedProposals, !!wholeRun);
  // il pianoforte non ha un manico, la batteria non ha altezze: si mostra la vista equivalente
  const view = g.view === "keyboard" || t.kind === "keys" ? "keyboard" : t.kind === "drums" ? "pads" : "frets";
  const listTop = guideEl.querySelector(".glist")?.scrollTop ?? 0;
  const at = document.activeElement as HTMLElement | null, had = at && guideEl.contains(at) ? at.dataset : null;
  const keep = had && (had.rev ? `[data-rev="${had.rev}"]${had.id ? `[data-id="${had.id}"]` : ""}` : had.alt ? `[data-alt="${had.alt}"]` : had.f !== undefined ? `[data-s="${had.s}"][data-f="${had.f}"]` : had.midi ? `[data-midi="${had.midi}"]` : had.aud ? `[data-aud="${had.aud}"]` : had.guide ? `[data-guide="${had.guide}"]` : had.drag ? `[data-drag="${had.drag}"]` : "");
  const tab = (id: "fretboard" | "keyboard", l: string) => `<button type="button" data-guide="${id}" aria-pressed="${g.view === id}">${l}</button>`;
  guideEl.innerHTML = `<div class="ghead"><div class="ghandle" data-drag="move" tabindex="0" role="group" aria-label="Maniglia del pannello: trascina, oppure usa le frecce per spostarlo e Maiusc per passi grandi">Guida armonica</div><div class="seg">${tab("fretboard", t.kind === "drums" ? "Batteria" : "Manico")}${tab("keyboard", "Tastiera")}</div><span class="ghint">${HINTS[view === "keyboard" ? "keyboard" : "instrument"]()}</span><span class="grow"></span>${audControls()}<button type="button" class="x" data-guide="close" aria-label="Chiudi la guida armonica" title="Chiudi">✕</button></div>${reviewHtml(gm)}<div class="pbody gbody" role="group" aria-label="${view === "keyboard" ? "Tastiera" : t.kind === "drums" ? "Pad della batteria" : "Manico"}">${{ frets: fretboard, pads, keyboard }[view]()}</div><div class="gresize" data-drag="resize" tabindex="0" role="group" aria-label="Maniglia della misura: trascina, oppure usa le frecce per ridimensionare"></div>`;
  const list = guideEl.querySelector(".glist");
  if (list) list.scrollTop = listTop; // il ridisegno non riporta la lista in cima
  if (keep) {
    // un pulsante può cambiare nome (Scarta diventa Ripristina, Analizza diventa Interrompi): il fuoco resta nella stessa riga
    const back = guideEl.querySelector<HTMLElement>(keep) ?? (had?.id ? guideEl.querySelector<HTMLElement>(`.gitem[data-id="${had.id}"] button`) : null) ?? (had?.rev === "whole" || had?.rev === "cancel" ? guideEl.querySelector<HTMLElement>('[data-rev="whole"],[data-rev="cancel"]') : null);
    back?.focus({ preventScroll: true });
  }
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
  if (!p) return;
  if (prefs.guide.open) {
    const key = JSON.stringify(sounding().map(b => b.notes)) + p.bar;
    if (key !== lastGuideBeat) { lastGuideBeat = key; drawGuide(true); }
  }
  if (root.hidden) return;
  const head = document.getElementById("rollhead");
  if (!head) return;
  const x = barX(p.bar) + (onset / Q) * PXQ;
  if (x === headAt && head.hasAttribute("d")) return;
  headAt = x;
  const el = root.querySelector<HTMLElement>(".roll")!;
  head.setAttribute("d", `M${x} 0V${HEAD + rowList.length * rowH}`);
  if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 140) el.scrollLeft = x - 40;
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
const toScore = (e: MouseEvent) => { if (e.detail !== 0) document.getElementById("score-scroll")!.focus({ preventScroll: true }); };
function onPanelClick(e: MouseEvent) {
  const t = e.target as Element, f = t.closest<SVGElement>("[data-f]"), m = t.closest<HTMLElement>("[data-midi]"), p = t.closest<HTMLElement>("[data-panel]");
  const gd = t.closest<HTMLElement>("[data-guide]"), go = t.closest<HTMLElement>("[data-guide-open]"), rv = t.closest<HTMLElement>("[data-rev]");
  if (rv) {
    const id = rv.dataset.id ?? "", what = rv.dataset.rev, item = (gm ?? buildModel()).items.find(i => i.id === id), prop = (gm ?? buildModel()).proposals.find(x => x.id === id);
    if (what === "whole") void runWhole();
    else if (what === "cancel") { cancelWhole(); drawGuide(); }
    else if (what === "go" && item) moveToBar(item.from);
    else if (what === "confirm" && prop) openConfirm(prop);
    else if ((what === "dismiss" || what === "restore") && id) {
      const next = what === "dismiss" ? dismiss(dismissedSet(), id) : restore(dismissedSet(), id);
      prefs.dismissedProposals = [...next].slice(-200);
      S.savePrefs();
      drawGuide();
    }
    return;
  }
  if (gd) {
    const id = gd.dataset.guide!;
    if (id === "close") setGuide({ open: false }); else setGuide({ view: id === "keyboard" ? "keyboard" : "fretboard" });
    return;
  }
  if (go) {
    const id = go.dataset.guideOpen === "keyboard" ? "keyboard" : "fretboard", g = prefs.guide;
    setGuide(g.open && g.view === id ? { open: false } : { open: true, view: id });
    return;
  }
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
    toScore(e);
    return;
  }
  const au = t.closest<HTMLElement>("[data-aud]");
  if (au) {
    if (au.dataset.aud === "mode") setAuditionMode(!isAuditing()); else if (au.dataset.aud === "chord") setChordOverlay(!prefs.guide.chord); else releaseAudition();
    toScore(e);
    return;
  }
  if ((isAuditing() || e.altKey) && (f || m)) {
    const tr = S.track(), midi = m ? +m.dataset.midi! : tr.strings[+f!.dataset.s!] + tr.capo + +f!.dataset.f!;
    auditPick(midi);
    toScore(e);
    return;
  }
  if (chooseMidi !== null) { chooseMidi = null; drawPanel(); }
  if (f) { S.sounding(hearNote, () => S.setFret(+f.dataset.f!, +f.dataset.s!, true)); }
  if (m) { S.sounding(() => hear(+m.dataset.midi!), () => S.togglePitch(+m.dataset.midi!)); }
  if (p || f || m) toScore(e);
}
root.addEventListener("click", onPanelClick);
guideEl.addEventListener("click", onPanelClick);
/** Tasto destro su un tasto della tastiera di uno strumento a corde: se l'altezza si suona in più modi, elenca le posizioni. */
function onContext(e: MouseEvent) {
  const m = (e.target as Element).closest<HTMLElement>("[data-midi]");
  if (!m || !fretted(S.track())) return;
  e.preventDefault();
  const midi = +m.dataset.midi!;
  chooseMidi = S.fingerings(midi).length > 1 ? midi : null;
  drawPanel();
}
root.addEventListener("contextmenu", onContext);
guideEl.addEventListener("contextmenu", onContext);

/* ---------- pannello guida: spostamento, misura, tastiera ---------- */
let gdrag: { kind: "move" | "resize"; id: number; sx: number; sy: number; from: typeof prefs.guide } | null = null;
guideEl.addEventListener("pointerdown", e => {
  const h = (e.target as Element).closest<HTMLElement>("[data-drag]");
  if (!h || e.button) return;
  e.preventDefault();
  h.setPointerCapture?.(e.pointerId);
  gdrag = { kind: h.dataset.drag === "resize" ? "resize" : "move", id: e.pointerId, sx: e.clientX, sy: e.clientY, from: { ...prefs.guide } };
});
window.addEventListener("pointermove", e => {
  if (!gdrag || gdrag.id !== e.pointerId) return;
  const dx = e.clientX - gdrag.sx, dy = e.clientY - gdrag.sy, f = gdrag.from;
  prefs.guide = clampGeometry(gdrag.kind === "move" ? { ...f, x: f.x + dx, y: f.y + dy } : { ...f, w: f.w + dx, h: f.h + dy }, viewport());
  applyGeometry();
});
window.addEventListener("pointerup", e => {
  if (!gdrag || gdrag.id !== e.pointerId) return;
  gdrag = null;
  S.savePrefs();
});
window.addEventListener("resize", () => { if (prefs.guide.open) applyGeometry(); });
const focusHandle = (what: "move" | "resize") => guideEl.querySelector<HTMLElement>(`[data-drag="${what}"]`)?.focus();
guideHooks.focus = what => { if (!prefs.guide.open) setGuide({ open: true }); focusHandle(what); };
/** Tastiera nel pannello: le frecce sulla maniglia la spostano o la ridimensionano, Invio e Spazio attivano, Esc torna alla partitura. Nessuna trappola per il fuoco. */
guideEl.addEventListener("keydown", e => {
  const t = e.target as HTMLElement;
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); document.getElementById("score-scroll")!.focus({ preventScroll: true }); return; }
  const h = t.closest<HTMLElement>("[data-drag]");
  if (h && e.key.startsWith("Arrow")) {
    e.preventDefault(); e.stopPropagation(); // non arriva alle scorciatoie della partitura: il cursore di scrittura resta dov'è
    prefs.guide = nudge(prefs.guide, h.dataset.drag === "resize" ? "resize" : "move", e.key, e.shiftKey, viewport());
    applyGeometry();
    S.savePrefs();
    return;
  }
  const key = t.closest<HTMLElement>("[data-midi],[data-f]");
  if (key && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault(); e.stopPropagation(); // Spazio qui non avvia la riproduzione
    key.dispatchEvent(new MouseEvent("click", { bubbles: true, altKey: e.altKey }));
    return;
  }
  // tastiera: una sola tappa del Tab, le frecce scorrono le note
  const midi = t instanceof SVGElement && t.dataset.midi && t.dataset.f === undefined ? +t.dataset.midi : NaN;
  if (Number.isFinite(midi) && (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home" || e.key === "End")) {
    const keys = [...guideEl.querySelectorAll<SVGElement>("[data-midi]")].sort((a, b) => +a.dataset.midi! - +b.dataset.midi!);
    const i = keys.findIndex(k => +k.dataset.midi! === midi), to = e.key === "Home" ? 0 : e.key === "End" ? keys.length - 1 : Math.max(0, Math.min(keys.length - 1, i + (e.key === "ArrowRight" ? 1 : -1)));
    e.preventDefault(); e.stopPropagation();
    for (const k of keys) k.setAttribute("tabindex", "-1");
    keys[to].setAttribute("tabindex", "0");
    kbFocus = +keys[to].dataset.midi!;
    keys[to].focus({ preventScroll: true });
  }
});
