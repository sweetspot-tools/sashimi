// Griglia delle tracce: una riga disegnata per traccia, non un elemento per battuta.
import { type Group, type Song, type SyncAnchor, fretted } from "./model";
import { h } from "./dialogs";
import { TRACK, lucide } from "./icons";
import { hue, sections } from "./sections";
import { instrumentOf } from "./track";
import { type Lane, alignLanes, anchorXs, laneSpan, laneWidth, spanOnLane } from "./lanes";
import { t } from "./i18n";
import { laneSummary, segmentText, tempoSegments } from "./automation";

export const CELL = 24;
const filled = new WeakMap<object, boolean>();
const hasNotes = (cell: Song["tracks"][0]["bars"][0]) => {
  let f = filled.get(cell);
  if (f === undefined) filled.set(cell, (f = cell.some(v => v.some(b => b.notes.length > 0))));
  return f;
};
const path = (bars: Song["tracks"][0]["bars"], full: boolean) => {
  let d = "";
  bars.forEach((c, i) => { if (hasNotes(c) === full) d += `M${i * CELL + 5} 1h14a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4h-14a4 4 0 0 1-4-4v-14a4 4 0 0 1 4-4z`; });
  return d;
};
let frame = "", drawn: (object | null)[] = [], now = "", loopKey = "";

/** Il riquadro ridotto a una striscia: solo la traccia attiva, con i tasti per cambiarla e la battuta in cui si è. */
export function stripHtml(song: Song, track: number, bar: number): string {
  const tr = song.tracks[track], n = song.tracks.length;
  if (!tr) return "";
  const flag = (k: "mute" | "solo", label: string) => `<button type="button" class="ms" data-k="${k}" data-t="${track}" aria-pressed="${tr[k]}" title="${h(label)}" aria-label="${h(label)}">${k === "mute" ? "M" : "S"}</button>`;
  return `<div id="ovstrip" style="--c:${tr.color}"><button type="button" data-strip="-1" aria-label="${h(t("overview.prevTrack"))}" title="${h(t("overview.prevTrack"))}"${track === 0 ? " disabled" : ""}>‹</button><button type="button" class="tn" data-tr="${track}" title="${h(tr.name)} — ${h(instrumentOf(tr).label)}"><i></i>${h(tr.name)}</button><button type="button" data-strip="1" aria-label="${h(t("overview.nextTrack"))}" title="${h(t("overview.nextTrack"))}"${track >= n - 1 ? " disabled" : ""}>›</button>${flag("mute", t("overview.mute"))}${flag("solo", t("overview.solo"))}<span class="pos">${h(t("overview.position").replace("{track}", String(track + 1)).replace("{tracks}", String(n)).replace("{bar}", String(bar + 1)).replace("{bars}", String(song.bars.length)))}</span></div>`;
}

const QUARTER = CELL / 4;
/**
 * La mappa a corsie (prototipo): un gruppo, una corsia, con le sue stanghette. Le corsie si allineano ai punti di sincronia e solo lì:
 * le battute non portano numero, per non far credere che due gruppi abbiano la stessa battuta. Chiusa, una corsia mostra solo la sua estensione.
 */
export function lanesHtml(song: Song, lanes: Lane[], groups: Group[], anchors: SyncAnchor[], lanesOpen: string[] = []): string {
  const width = Math.ceil(laneWidth(lanes) * QUARTER), px = (q: number) => Math.round(q * QUARTER * 100) / 100;
  // Sezioni e tempo stanno sulle battute condivise del brano: ogni corsia le legge con la propria indicazione di battuta, come il riempimento delle celle,
  // e le mette dove cadono le sue battute. Nessun numero di battuta, perché le corsie non dicono di avere la stessa battuta.
  const named = sections(song).filter(x => x.name).map(x => ({ from: x.from, to: x.to, name: x.name!, hue: hue(x), nth: x.nth, count: x.count }));
  const segs = tempoSegments(song.bars), tempoOpen = lanesOpen.includes("tempo");
  const aux = (cls: string, inner: string) => (inner ? `<div class="ovlaneaux ${cls}">${inner}</div>` : "");
  const tools = tempoToggle(segs, tempoOpen);
  const body = lanes.map(l => {
    const g = groups.find(x => x.id === l.group)!, span = laneSpan(l), name = `${g.id} · ${g.ts[0]}/${g.ts[1]} · ${g.bars}`;
    const head = `<button type="button" class="ovlanehead" data-lane="${h(l.group)}" aria-expanded="${!l.collapsed}" title="${h(name)}"><span aria-hidden="true">${l.collapsed ? "▸" : "▾"}</span> ${h(name)}</button>`;
    const chips = aux("ovlanesec", spanOnLane(l, named).map(x => `<span class="ovlsec" style="--h:${x.hue};left:${px(x.x0)}px;width:${px(x.x1 - x.x0)}px" title="${h(x.name)}${x.count > 1 ? ` ${x.nth}/${x.count}` : ""}">${h(x.name)}</span>`).join(""));
    const steps = !tempoOpen ? "" : aux("ovlanetempo", spanOnLane(l, segs.map(s => ({ ...s, from: s.fromBar, to: s.toBar }))).map(x => `<button type="button" class="ovtempo" data-tempo="${x.fromBar}" style="left:${px(x.x0)}px;width:${px(x.x1 - x.x0)}px" title="${h(`${t("lane.tempo")}: ${segmentText(x)}`)}">${h(segmentText(x))}</button>`).join(""));
    const rows = l.collapsed
      ? `<div class="ovlanerow"><span class="ovsum" style="left:${px(span.x0)}px;width:${px(span.x1 - span.x0)}px"></span></div>`
      : chips + steps + (l.tracks.length ? l.tracks : [-1]).map(ti => {
        const tr = song.tracks[ti];
        return `<div class="ovlanerow"${tr ? ` style="--c:${h(tr.color)}"` : ""}>${tr ? `<span class="ovlabel">${h(tr.name)}</span>` : ""}${l.cells.map(c => `<i class="ovc${tr?.bars[c.from] && hasNotes(tr.bars[c.from]) ? " full" : ""}" style="left:${px(c.x0)}px;width:${px(c.x1 - c.x0) - 2}px"></i>`).join("")}</div>`;
      }).join("");
    return `<section class="ovlane" data-group="${h(l.group)}">${head}${rows}</section>`;
  }).join("");
  const marks = anchorXs(groups, anchors).map(x => `<i class="ovanchor" style="left:${px(x)}px"></i>`).join("");
  return `<div id="ovlanes" style="width:${width}px">${marks}${tools}${body}</div>`;
}

/** Il titolo della corsia del tempo: la apre o la chiude. Chiusa porta il riassunto accanto al nome. */
function tempoToggle(segs: ReturnType<typeof tempoSegments>, open: boolean): string {
  const name = t("lane.tempo"), label = open ? t("lane.close") : t("lane.open");
  return `<div class="ovlanetools"><button type="button" class="ovlt" data-tlane="tempo" aria-expanded="${open}" title="${h(label)}" aria-label="${h(`${name}: ${label}`)}"><span aria-hidden="true">${open ? "▾" : "▸"}</span> ${h(name)}</button>${open ? "" : `<span class="ovlsum">${h(laneSummary(segs))}</span>`}</div>`;
}

/**
 * La corsia del tempo, sotto i numeri delle battute: chiusa mostra solo il riassunto accanto al nome, aperta i tratti a tempo costante
 * (uno scatto ogni volta che il tempo cambia), ognuno da toccare per scrivere un altro valore.
 */
function tempoLaneHtml(segs: ReturnType<typeof tempoSegments>, open: boolean): string {
  const name = t("lane.tempo"), label = open ? t("lane.close") : t("lane.open");
  const head = `<div class="ovhead ovlanehead2" style="grid-row:3"><button type="button" class="ovlt" data-tlane="tempo" aria-expanded="${open}" title="${h(label)}" aria-label="${h(`${name}: ${label}`)}"><span aria-hidden="true">${open ? "▾" : "▸"}</span> ${h(name)}</button>${open ? "" : `<span class="ovlsum">${h(laneSummary(segs))}</span>`}</div>`;
  if (!open) return head;
  return head + segs.map(s => `<button type="button" class="ovtempo" data-tempo="${s.fromBar}" style="grid-row:3;grid-column:${s.fromBar + 2}/${s.toBar + 3}" title="${h(t("lane.segment").replace("{from}", String(s.fromBar + 1)).replace("{to}", String(s.toBar + 1)))}">${h(segmentText(s))}</button>`).join("");
}

/** Quando il riquadro cambia aspetto (griglia o striscia) la griglia va ricostruita al ritorno. */
export function resetOverview() { frame = ""; drawn = []; now = loopKey = ""; }

export function drawOverview(root: HTMLElement, song: Song, startOf: (bar: number) => string, onRebuild: () => void, collapsed: string[] = [], lanesOpen: string[] = []) {
  if (song.groups?.length) {
    // con gruppi indipendenti la mappa si dispone a corsie
    const lanes = alignLanes(song.groups, song.anchors ?? []).map(l => ({ ...l, collapsed: collapsed.includes(l.group) })), html = lanesHtml(song, lanes, song.groups, song.anchors ?? [], lanesOpen);
    if (frame !== html) { frame = html; drawn = []; now = loopKey = ""; root.innerHTML = html; onRebuild(); }
    return;
  }
  const n = song.bars.length, secs = sections(song).filter(x => x.name).map(x => ({ name: x.name!, i: x.from, at: startOf(x.from), hue: hue(x), nth: x.nth, count: x.count }));
  const segs = tempoSegments(song.bars), tempoOpen = lanesOpen.includes("tempo");
  const key = JSON.stringify([n, secs, tempoOpen, segs, song.tracks.map(t => [t.name, t.color, t.kind, t.instrument, t.strings.length, t.visible, t.mute, t.solo])]);
  if (key !== frame) {
    frame = key; drawn = []; now = loopKey = "";
    root.innerHTML = `<div id="ovgrid" style="--n:${n};--sec:${secs.length ? 18 : 4}px;--lane:${tempoOpen ? 26 : 20}px"><div class="ovhead ovcorner">Tracce<button type="button" data-cmd="newTrack">+ Aggiungi traccia</button></div><span class="ovbg" style="grid-row:1"></span><span class="ovbg" style="grid-row:2"></span>${tempoLaneHtml(segs, tempoOpen)}${secs.map((x, k) => `<button type="button" class="ovsec" data-bar="${x.i}" style="--h:${x.hue};grid-column:${x.i + 2}/${secs[k + 1] ? secs[k + 1].i + 2 : -1}" title="${h(x.name)}, da battuta ${x.i + 1}${x.at && `, a ${x.at}`}${x.count > 1 ? `. Collegata: occorrenza ${x.nth} di ${x.count}` : ""}"><span><em><b>${h(x.name)}</b>${x.count > 1 ? `<i class="times">${x.nth}/${x.count}</i>` : ""}</em><small>${x.at}</small></span></button>`).join("")}${song.bars.map((_, i) => `<button type="button" class="ovh0" data-h="${i}" data-bar="${i}" style="grid-column:${i + 2}" title="Battuta ${i + 1}"><span>${i % 4 === 0 || n < 33 ? i + 1 : ""}</span></button>`).join("")}
  ${song.tracks.map((t, ti) => `<div class="ovhead" data-track="${ti}" style="--c:${t.color};grid-row:${ti + 4}"><button type="button" class="tn" data-tr="${ti}" title="${h(t.name)} — ${h(instrumentOf(t).label)}${fretted(t) ? `, ${t.strings.length} corde` : ""}. Clic sulla traccia attiva per modificarla"><i></i>${h(t.name)}</button><button type="button" class="ms gear" data-set="${ti}" title="Strumento e corde" aria-label="Strumento e corde di ${h(t.name)}">${lucide(TRACK.settings)}</button><button type="button" class="ms" data-k="visible" data-t="${ti}" aria-pressed="${t.visible}" title="Mostra nella partitura completa" aria-label="Mostra ${h(t.name)}">${lucide(TRACK.visible)}</button><button type="button" class="ms" data-k="mute" data-t="${ti}" aria-pressed="${t.mute}" title="Muto" aria-label="Muto ${h(t.name)}">${lucide(t.mute ? TRACK.muted : TRACK.mute)}</button><button type="button" class="ms" data-k="solo" data-t="${ti}" aria-pressed="${t.solo}" title="Solo" aria-label="Solo ${h(t.name)}">${lucide(TRACK.solo)}</button><input type="range" data-live="volume" data-t="${ti}" min="0" max="100" value="${t.volume}" aria-label="Volume ${h(t.name)}"><input type="range" class="pan" data-live="pan" data-t="${ti}" min="-100" max="100" value="${t.pan}" aria-label="Panorama ${h(t.name)}"></div><div class="cells" data-t="${ti}" style="--c:${t.color};grid-row:${ti + 4}"><svg width="${n * CELL}" height="${CELL}"><path class="e"/><path class="f"/></svg></div>`).join("")}<i id="ovnow"></i><i id="ovplay" hidden></i></div>`;
    onRebuild();
  }
  const rows = root.querySelectorAll<SVGSVGElement>(".cells svg");
  song.tracks.forEach((t, i) => {
    if (drawn[i] !== t.bars) { drawn[i] = t.bars; rows[i].children[0].setAttribute("d", path(t.bars, false)); rows[i].children[1].setAttribute("d", path(t.bars, true)); }
    for (const k of ["volume", "pan"] as const) {
      const el = root.querySelector<HTMLInputElement>(`[data-live="${k}"][data-t="${i}"]`)!;
      if (+el.value !== t[k]) { el.value = String(t[k]); onRebuild(); }
    }
  });
}

export function markOverview(root: HTMLElement, track: number, bar: number, loop: [number, number] | null) {
  const at = `${track}:${bar}`;
  if (at !== now) {
    now = at;
    root.querySelectorAll(".now").forEach(x => x.classList.remove("now"));
    root.querySelector(`[data-h="${bar}"]`)?.classList.add("now");
    root.querySelector(`[data-track="${track}"]`)?.classList.add("now");
    const i = root.querySelector<HTMLElement>("#ovnow");
    if (i) i.style.transform = `translate(${bar * CELL}px,${track * CELL}px)`;
  }
  const lk = String(loop);
  if (lk !== loopKey) { loopKey = lk; root.querySelectorAll<HTMLElement>("[data-h]").forEach(x => x.classList.toggle("loop", !!loop && +x.dataset.h! >= loop[0] && +x.dataset.h! <= loop[1])); }
}
/** Posizione della riproduzione, 0..1 nella battuta; null la nasconde. */
export function playOverview(root: HTMLElement, bar: number | null, part = 0) {
  const i = root.querySelector<HTMLElement>("#ovplay");
  if (!i) return;
  i.hidden = bar === null;
  if (bar !== null) i.style.transform = `translateX(${(bar + part) * CELL}px)`;
}
