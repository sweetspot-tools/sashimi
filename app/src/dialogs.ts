import * as S from "./state";
import { st } from "./state";
import { TRACK_COLORS, Track, TUNINGS, emptySong, newTrack } from "./model";
import { commands, enabled, keyLabel, tip } from "./commands";
import { player } from "./player";

export interface Field { id: string; label: string; value: string; type?: "text" | "number"; min?: number; max?: number; options?: [string, string][] }
const dlg = () => document.getElementById("dialog") as HTMLDialogElement;
export const h = (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const back = () => document.getElementById("score-scroll")!.focus({ preventScroll: true });

export function form(title: string, fields: Field[], done: (v: Record<string, string>) => void, ok = "Applica") {
  const d = dlg();
  d.className = "";
  d.innerHTML = `<form method="dialog"><h2>${h(title)}</h2>${fields.map(f => `<label>${h(f.label)}${f.options
    ? `<select name="${f.id}">${f.options.map(([v, l]) => `<option value="${h(v)}"${v === f.value ? " selected" : ""}>${h(l)}</option>`).join("")}</select>`
    : `<input name="${f.id}" type="${f.type ?? "text"}" value="${h(f.value)}"${f.min !== undefined ? ` min="${f.min}" max="${f.max}"` : ""}>`}</label>`).join("")}
    <div class="actions"><button type="button" data-cancel>Annulla</button><button type="submit" class="primary">${h(ok)}</button></div></form>`;
  const fm = d.querySelector("form")!;
  d.querySelector("[data-cancel]")!.addEventListener("click", () => d.close());
  fm.addEventListener("submit", e => {
    e.preventDefault();
    const v = Object.fromEntries(fields.map(f => [f.id, (fm.elements.namedItem(f.id) as HTMLInputElement).value]));
    d.close();
    done(v);
  });
  d.onclose = back;
  d.showModal();
  const first = fm.querySelector<HTMLInputElement>("input,select")!;
  first.focus();
  if (first instanceof HTMLInputElement) first.select();
}

export function openSearch() {
  const d = dlg();
  d.className = "search";
  d.innerHTML = `<input type="search" placeholder="Cerca un comando" aria-label="Cerca un comando"><ul></ul>`;
  const input = d.querySelector("input")!, ul = d.querySelector("ul")!;
  let sel = 0, hits = commands;
  const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const go = (i: number) => { const c = hits[i]; if (!c || !enabled(c)) return; d.close(); c.run!(); };
  const draw = () => {
    const q = norm(input.value).split(/\s+/);
    hits = commands.filter(c => q.every(w => norm(`${c.label} ${c.group} ${c.words ?? ""}`).includes(w))).slice(0, 60);
    sel = Math.max(0, Math.min(sel, hits.length - 1));
    ul.innerHTML = hits.map((c, i) => `<li data-i="${i}" class="${i === sel ? "sel" : ""}${enabled(c) ? "" : " off"}" title="${h(tip(c))}"><span>${h(c.label)}</span><small>${h(c.group)}</small><kbd>${h(keyLabel(c.key))}</kbd></li>`).join("") || `<li class="off">Nessun comando trovato</li>`;
    ul.querySelector(".sel")?.scrollIntoView({ block: "nearest" });
  };
  input.oninput = () => { sel = 0; draw(); };
  input.onkeydown = e => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); sel += e.key === "ArrowDown" ? 1 : -1; draw(); }
    if (e.key === "Enter") { e.preventDefault(); go(sel); }
  };
  ul.onclick = e => { const li = (e.target as Element).closest<HTMLElement>("[data-i]"); if (li) go(+li.dataset.i!); };
  d.onclose = back;
  draw();
  d.showModal();
}

export function showShortcuts() {
  const d = dlg();
  d.className = "wide";
  const rows = [["Tasto 0–9", "Inserisci il tasto sulla corda attiva"], ["← →", "Movimento precedente / successivo"], ["↑ ↓", "Cambia corda"], ["Maiusc+← →", "Estendi la selezione"], ["+ / −", "Durata più breve / più lunga"], ["Canc", "Elimina la nota"], ["Tab", "Battuta successiva"]];
  d.innerHTML = `<h2>Scorciatoie da tastiera</h2><dl>${rows.concat(commands.filter(c => c.key).map(c => [keyLabel(c.key), c.label.replace("…", "")])).map(([k, l]) => `<div><dt><kbd>${h(k)}</kbd></dt><dd>${h(l)}</dd></div>`).join("")}</dl><div class="actions"><button type="button" class="primary">Chiudi</button></div>`;
  d.querySelector("button")!.onclick = () => d.close();
  d.onclose = back;
  d.showModal();
}

export function newTrackDialog() {
  form("Aggiungi traccia", [
    { id: "kind", label: "Strumento", value: "electric", options: [["electric", "Chitarra elettrica"], ["acoustic", "Chitarra acustica"], ["bass", "Basso"], ["keys", "Pianoforte"], ["drums", "Batteria"]] },
    { id: "name", label: "Nome (vuoto = nome dello strumento)", value: "" },
  ], v => S.edit("Aggiungi traccia", () => {
    const names: Record<string, string> = { electric: "Chitarra elettrica", acoustic: "Chitarra acustica", bass: "Basso", keys: "Pianoforte", drums: "Batteria" };
    st.song.tracks.push(newTrack(v.kind as Track["kind"], v.name.trim() || names[v.kind], st.song.bars.length, TRACK_COLORS[st.song.tracks.length % TRACK_COLORS.length]));
    Object.assign(st.cur, { track: st.song.tracks.length - 1, beat: 0, voice: 0 });
    st.anchor = null;
  }), "Aggiungi");
}

export function newScoreDialog() {
  form(st.dirty ? "Nuovo brano: le modifiche attuali andranno perse" : "Nuovo brano", [
    { id: "title", label: "Titolo", value: "Senza titolo" },
    { id: "kind", label: "Prima traccia", value: "electric", options: [["electric", "Chitarra elettrica"], ["acoustic", "Chitarra acustica"], ["bass", "Basso"], ["keys", "Pianoforte"]] },
    { id: "tuning", label: "Accordatura (chitarra)", value: "0", options: TUNINGS.guitar.map((t, i) => [String(i), t.label]) },
    { id: "tempo", label: "Velocità (BPM)", type: "number", min: 20, max: 400, value: "120" },
  ], v => {
    if (player.playing) player.stop();
    const s = emptySong();
    s.title = v.title.trim() || "Senza titolo";
    s.bars[0].tempo = +v.tempo;
    const t = newTrack(v.kind as Track["kind"], v.kind === "bass" ? "Basso" : v.kind === "keys" ? "Pianoforte" : "Chitarra", s.bars.length, TRACK_COLORS[0]);
    if (v.kind === "electric" || v.kind === "acoustic") t.strings = [...TUNINGS.guitar[+v.tuning].strings];
    s.tracks = [t];
    player.loop = null;
    Object.assign(st, { song: s, undo: [], redo: [], anchor: null, dirty: false, cur: { track: 0, bar: 0, voice: 0, beat: 0, s: t.strings.length - 1 } });
    S.refresh(true);
  }, "Crea");
}
