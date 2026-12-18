// "Nuovo" e "Salva come preset".
import * as S from "./state";
import { st } from "./state";
import { TRACK_COLORS, emptySong, newTrack } from "./model";
import { h, message } from "./dialogs";
import { INSTRUMENTS, presetsFor } from "./track";
import { blank, changeLibrary, library, put, readLibrary, reason } from "./library";
import { player } from "./player";
import { resetSession } from "./savefile";
import { docKey, recovery } from "./recoverysession";
import { closeAndKeep } from "./history/keep";
import { beginHistory } from "./history/lifecycle";
import { exportSource } from "./experiments/exportSource";

const open = (title: string, body: string, ok: string) => {
  const d = document.getElementById("dialog") as HTMLDialogElement;
  d.className = "";
  d.innerHTML = `<form><h2>${h(title)}</h2>${body}<p class="note warn" role="alert" hidden></p><div class="actions"><button type="button" data-x>Annulla</button><button type="submit" class="primary">${h(ok)}</button></div></form>`;
  const fm = d.querySelector("form")!, get = (n: string) => fm.elements.namedItem(n) as HTMLInputElement;
  d.querySelector("[data-x]")!.addEventListener("click", () => d.close());
  d.onclose = () => document.getElementById("score-scroll")!.focus({ preventScroll: true });
  if (!d.open) d.showModal();
  return { d, fm, get, fail: (e: unknown) => { const p = fm.querySelector<HTMLElement>("[role=alert]")!; p.textContent = reason(e); p.hidden = false; } };
};
const opts = (list: [string, string][]) => list.map(([v, l]) => `<option value="${v}">${h(l)}</option>`).join("");

export async function newScoreDialog() {
  let failure = "";
  try { await readLibrary(); } catch (e) { failure = reason(e); }
  const { fm, get, fail } = open(st.dirty ? "Nuovo brano: le modifiche attuali andranno perse" : "Nuovo brano", `
    <label>Titolo<input name="title" value="Senza titolo"></label>
    <label>Parti da<select name="from"></select></label>
    <div class="one"><label>Strumento<select name="ins">${opts(INSTRUMENTS.map(i => [i.id, i.label]))}</select></label>
    <label class="tun">Accordatura<select name="tuning"></select></label></div>
    <div class="tpl" hidden><p class="list"></p><button type="button" class="link" data-del>Elimina questo preset</button></div>
    <label>Velocità (BPM)<input name="tempo" type="number" min="20" max="400" step="any" value="120"></label>`, "Crea");
  const ins = () => INSTRUMENTS.find(i => i.id === get("ins").value)!, tpl = () => library.templates[+get("from").value];
  const fill = () => { get("from").innerHTML = `<option value="-1">Traccia singola</option>${library.templates.length ? `<optgroup label="I miei preset">${opts(library.templates.map((t, i) => [String(i), t.name]))}</optgroup>` : ""}`; };
  const tunings = () => {
    const i = ins(), plucked = i.kind !== "keys" && i.kind !== "drums";
    fm.querySelector<HTMLElement>(".tun")!.hidden = !plucked;
    get("tuning").innerHTML = opts(presetsFor(i).map((p, k) => [String(k), `${p.strings.length} corde · ${p.name}`]));
  };
  let arm = false;
  const show = () => {
    const t = tpl(), del = fm.querySelector<HTMLElement>("[data-del]")!;
    arm = false;
    del.textContent = "Elimina questo preset";
    fm.querySelector<HTMLElement>(".one")!.hidden = !!t;
    fm.querySelector<HTMLElement>(".tpl")!.hidden = !t;
    if (t) fm.querySelector(".list")!.textContent = `${t.song.tracks.map(x => x.name).join(", ")} · ${t.song.bars.length} battute`;
    get("tempo").value = String(t?.song.bars[0].tempo ?? 120);
  };
  fill(); tunings(); show();
  if (failure) fail(failure);
  get("from").addEventListener("change", show);
  get("ins").addEventListener("change", tunings);
  fm.querySelector("[data-del]")!.addEventListener("click", async e => {
    if (!arm) { arm = true; (e.target as HTMLElement).textContent = "Confermi? Clicca di nuovo per eliminarlo"; return; }
    const name = tpl().name;
    try { await changeLibrary(l => (l.templates = l.templates.filter(t => t.name !== name))); fill(); show(); } catch (x) { fail(x); }
  });
  fm.addEventListener("submit", e => {
    e.preventDefault();
    const t = tpl(), i = ins(), s = t ? structuredClone(t.song) : emptySong();
    s.title = get("title").value.trim() || "Senza titolo";
    s.bars[0].tempo = +get("tempo").value;
    if (!t) {
      const tr = newTrack(i.kind, i.label, s.bars.length, TRACK_COLORS[0]);
      s.tracks = [{ ...tr, instrument: i.id, clef: i.clef, strings: [...(presetsFor(i)[+get("tuning").value]?.strings ?? i.strings)] }];
    }
    if (player.playing) player.stop();
    player.loop = null;
    void recovery.closed(docKey());
    void closeAndKeep(); // la cronologia del documento di prima va nel suo file, prima che `st.file` cambi
    resetSession();
    Object.assign(st, { file: null, song: s, undo: [], redo: [], anchor: null, play: null, cur: { track: 0, bar: 0, voice: 0, beat: 0, s: s.tracks[0].strings.length - 1 } });
    (document.getElementById("dialog") as HTMLDialogElement).close();
    S.resetExperiments();
    S.refresh(true);
    S.markSaved();
    beginHistory();
  });
  get("title").select();
}

export async function saveTemplateDialog() {
  try { await readLibrary(); } catch (e) { return message("Preset non disponibili", reason(e)); }
  const { d, fm, get, fail } = open("Salva come preset", `
    <p>Salva le ${st.song.tracks.length} tracce con strumenti, corde, accordature, colori, volumi e visualizzazione, più tempo, tonalità e velocità iniziali. Le note non vengono salvate e il brano aperto resta com'è.</p>
    <label>Nome del preset<input name="name" required value="${h(st.song.title)}"></label>
    <label class="check"><input type="checkbox" name="structure"> Mantieni anche le ${st.song.bars.length} battute con sezioni, ripetizioni e cambi di tempo</label>`, "Salva preset");
  const label = () => { fm.querySelector(".primary")!.textContent = library.templates.some(t => t.name === get("name").value.trim()) ? "Sostituisci preset" : "Salva preset"; };
  label();
  get("name").addEventListener("input", label);
  fm.addEventListener("submit", async e => {
    e.preventDefault();
    const name = get("name").value.trim();
    if (!name) return;
    try {
      await changeLibrary(l => put(l.templates, { name, song: blank(exportSource(), get("structure").checked) }));
      d.close();
      st.hint = `Preset «${name}» salvato: lo trovi in File › Nuovo`;
      S.refresh();
    } catch (x) { fail(x); }
  });
  get("name").select();
}
