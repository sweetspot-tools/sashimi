// La finestra della richiesta: si sceglie, si legge il riepilogo di ciò che parte e si invia. Tutto con la tastiera:
// Tab scorre i controlli, Ctrl+Invio o Invio su Invia manda, Esc annulla e il fuoco torna alla partitura.
import { Song } from "../model";
import { dialogHost, h } from "../dialogs";
import { ComposerState, TIME_LABEL, chooseDestination, removeNewTrack, requestNewTrack, setMode, setPreset, setTime, summary, toggleExtra, toggleNote, toggleProfile, toggleTrack, noteShown } from "./composer";
import { Destination } from "./connector";
import { MODE_LABEL, Mode, Preset } from "./modes";
import { Position, TimeChoice } from "./scope";

export interface ComposerEnv { song: Song; pos: Position; presets: Preset[]; destinations: Destination[] }

const TIMES: TimeChoice[] = ["selection", "measure", "section", "song"];
const MODES: Mode[] = ["arrange", "correct", "complete", "wholeSong"];
const KINDS: [string, string][] = [["electric", "Chitarra elettrica"], ["acoustic", "Chitarra acustica"], ["bass", "Basso"], ["keys", "Tastiera"], ["drums", "Batteria"]];
const sel = (value: string, options: [string, string][]) => options.map(([v, l]) => `<option value="${h(v)}"${v === value ? " selected" : ""}>${h(l)}</option>`).join("");

function body(s: ComposerState, env: ComposerEnv): string {
  const sum = summary(s, env.song), nt = s.target.newTrack;
  const presets = env.presets.filter(p => p.mode === (s.mode === "wholeSong" ? "arrange" : s.mode) && s.mode !== "wholeSong");
  return `
  <label>Modalità<select id="ai-mode">${sel(s.mode, MODES.map(m => [m, MODE_LABEL[m]]))}</select></label>
  ${presets.length ? `<label>Preset<select id="ai-preset"><option value="">Nessun preset</option>${sel(s.preset ?? "", presets.map(p => [p.name, p.name]))}</select></label>` : ""}
  <label>Richiesta<textarea id="ai-instruction" rows="3" placeholder="Cosa vuoi? Si può lasciare vuoto con un preset">${h(s.instruction)}</textarea></label>
  <fieldset><legend>Cosa può modificare</legend>
    ${TIMES.map(t => `<label class="check"><input type="radio" name="ai-target" value="${t}"${s.scope.time === t && s.scope.read.from === s.target.range.from && s.scope.read.to === s.target.range.to ? " checked" : ""}> ${TIME_LABEL[t]}</label>`).join("")}
  </fieldset>
  <label>Cosa può leggere<select id="ai-read">${sel(s.scope.time, TIMES.map(t => [t, TIME_LABEL[t]]))}</select></label>
  <fieldset><legend>Tracce</legend>
    ${env.song.tracks.map((t, i) => `<label class="check"><input type="checkbox" data-track="${i}"${s.scope.tracks.includes(i) ? " checked" : ""}> ${h(t.name)}</label>`).join("")}
  </fieldset>
  <label class="check"><input type="checkbox" id="ai-newtrack"${nt ? " checked" : ""}> Può creare una traccia nuova</label>
  ${nt ? `<div class="ai-newtrack">
    <label>Tipo<select id="ai-nt-kind">${sel(nt.kind, KINDS)}</select></label>
    <label>Nome<input id="ai-nt-name" value="${h(nt.name)}"></label>
    <label>Dalla battuta<input id="ai-nt-from" type="number" min="1" max="${env.song.bars.length}" value="${nt.range.to < nt.range.from ? "" : nt.range.from + 1}"></label>
    <label>Alla battuta<input id="ai-nt-to" type="number" min="1" max="${env.song.bars.length}" value="${nt.range.to < nt.range.from ? "" : nt.range.to + 1}"></label>
  </div>` : ""}
  <fieldset><legend>Cosa viene inviato oltre alle battute</legend>
    ${s.notes.map(n => `<label class="check"><input type="checkbox" data-note="${n.source}"${n.included ? " checked" : ""}> ${h(n.label)}${n.text ? ` <span class="note" title="${h(n.text)}">${h(noteShown(n))}</span>` : ""}</label>`).join("")}
    <label class="check"><input type="checkbox" id="ai-profile"${s.includeProfile ? " checked" : ""}> Profilo musicale</label>
    ${s.extra.map(e => `<label class="check"><input type="checkbox" data-extra="${h(e.id)}"${e.approved ? " checked" : ""}> ${h(e.label)}</label>`).join("")}
  </fieldset>
  ${env.destinations.length > 1 ? `<label>Destinazione<select id="ai-dest"><option value="">Scegli…</option>${sel(s.destination?.id ?? "", env.destinations.map(d => [d.id, `${d.label} (${d.host})`]))}</select></label>` : ""}
  <section aria-label="Riepilogo"><h3>Verrà inviato</h3><ul id="ai-summary" aria-live="polite">${sum.lines.map(l => `<li>${h(l)}</li>`).join("")}</ul>
  ${sum.blocking.length ? `<p class="note warn" role="alert">${sum.blocking.map(h).join(". ")}</p>` : ""}</section>
  <div class="actions"><button type="button" data-cancel>Annulla</button><button type="submit" class="primary" id="ai-send"${sum.canSend ? "" : " disabled"}>Invia</button></div>`;
}

/** Mostra la finestra. Si risolve con lo stato scelto quando si invia, con `null` se si annulla. */
export function showComposer(initial: ComposerState, env: ComposerEnv): Promise<ComposerState | null> {
  return new Promise(resolve => {
    const d = dialogHost();
    let s = initial, sent = false;
    d.className = "wide ai-composer";
    d.innerHTML = `<form method="dialog"><h2>Assistente</h2><div class="ai-body"></div></form>`;
    const fm = d.querySelector("form")!, host = d.querySelector<HTMLElement>(".ai-body")!;
    const render = (focus?: string) => {
      host.innerHTML = body(s, env);
      host.querySelector("[data-cancel]")!.addEventListener("click", () => d.close());
      if (focus) {
        const el = host.querySelector<HTMLElement>(`#${focus}`);
        el?.focus();
        if (el instanceof HTMLInputElement && el.type !== "number" && el.type !== "radio" && el.type !== "checkbox") el.setSelectionRange(el.value.length, el.value.length);
      }
    };
    const update = (next: ComposerState, focus?: string) => { s = next; render(focus); };
    const ownFocus = (e: Event) => (e.target as HTMLElement).id || undefined;
    host.addEventListener("change", e => {
      const t = e.target as HTMLInputElement | HTMLSelectElement, f = ownFocus(e);
      if (t.id === "ai-mode") return update(setMode(s, t.value as Mode, env.song), f);
      if (t.id === "ai-preset") return update(setPreset(s, env.presets.find(p => p.name === t.value)), f);
      if (t.name === "ai-target") return update(setTime(s, t.value as TimeChoice, env.song, env.pos, "target"));
      if (t.id === "ai-read") return update(setTime(s, t.value as TimeChoice, env.song, env.pos, "read"), f);
      if (t.dataset.track !== undefined) return update(toggleTrack(s, Number(t.dataset.track)));
      if (t.dataset.note) return update(toggleNote(s, t.dataset.note as "project" | "song"));
      if (t.dataset.extra) return update(toggleExtra(s, t.dataset.extra));
      if (t.id === "ai-profile") return update(toggleProfile(s), f);
      if (t.id === "ai-dest") return update(chooseDestination(s, t.value, env.destinations), f);
      if (t.id === "ai-newtrack") return update((t as HTMLInputElement).checked ? requestNewTrack(s, "bass", "", null) : removeNewTrack(s), (t as HTMLInputElement).checked ? "ai-nt-name" : f);
      if (t.id.startsWith("ai-nt-")) {
        const q = (id: string) => host.querySelector<HTMLInputElement | HTMLSelectElement>(`#ai-nt-${id}`)!;
        const from = parseInt(q("from").value, 10), to = parseInt(q("to").value, 10);
        update(requestNewTrack(s, q("kind").value as "bass", q("name").value, Number.isFinite(from) && Number.isFinite(to) ? { from: from - 1, to: to - 1 } : null), f);
      }
    });
    host.addEventListener("input", e => {
      const t = e.target as HTMLInputElement;
      if (t.id === "ai-instruction") s = { ...s, instruction: t.value };
    });
    host.addEventListener("keydown", e => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && (e.target as HTMLElement).id === "ai-instruction") { e.preventDefault(); fm.requestSubmit(); }
    });
    fm.addEventListener("submit", e => {
      e.preventDefault();
      if (!summary(s, env.song).canSend) return;
      sent = true; d.close();
    });
    d.onclose = () => { document.getElementById("score-scroll")?.focus({ preventScroll: true }); resolve(sent ? s : null); };
    render();
    d.showModal();
    host.querySelector<HTMLElement>("#ai-instruction")!.focus();
  });
}
