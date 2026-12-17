// Montaggio della canzone: ogni sezione è un blocco da trascinare, riusare, sganciare.
import * as S from "./state";
import { st } from "./state";
import { performance_ } from "./audio";
import { h } from "./dialogs";
import { barTicks } from "./model";
import { player } from "./player";
import { Section, hue, sections } from "./sections";

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const bars = (n: number) => `${n} ${n === 1 ? "battuta" : "battute"}`;

export function openArrange() {
  const d = document.getElementById("dialog") as HTMLDialogElement;
  let sel = Math.max(0, S.sectionIndex());
  const list = () => sections(S.snap), name = (x: Section) => x.name ?? "Inizio";

  const draw = () => {
    const all = list(), seq = performance_(st.song), end = seq[seq.length - 1];
    sel = Math.max(0, Math.min(sel, all.length - 1));
    const x = all[sel], defs = all.filter(b => b.nth === 1), twins = all.some(b => b.twin);
    // quanto dura davvero ogni blocco, ritornelli compresi
    const len = all.map(b => seq.reduce((t, o) => (o.bar >= b.from && o.bar <= b.to ? t + o.dur : t), 0)), start = all.map(b => seq.find(o => o.bar === b.from)?.start);
    const size = all.map(b => { let t = 0; for (let i = b.from; i <= b.to; i++) t += barTicks(S.snap.bars[i]) / 80640; return t; });
    const badge = (b: Section) => (b.count > 1 ? `<i class="times">${b.nth}/${b.count}</i>` : b.twin ? `<i class="times free" title="Uguale a un'altra sezione, ma non collegata">=</i>` : "");
    const top = d.querySelector(".mont")?.scrollTop ?? 0;
    d.innerHTML = `<header><h2>Montaggio</h2><span>${all.length} ${all.length === 1 ? "sezione" : "sezioni"}, ${defs.length} ${defs.length === 1 ? "diversa" : "diverse"}, ${mmss(end ? end.start + end.dur : 0)}</span><span class="grow"></span><button type="button" data-do="undo"${st.undo.length ? "" : " disabled"}>Annulla</button><button type="button" data-do="redo"${st.redo.length ? "" : " disabled"}>Ripeti</button></header>
      <h3>Sezioni</h3><div class="defs">${defs.map(b => `<div class="def" data-def="${all.indexOf(b)}" style="--h:${hue(b)}" title="Trascina nel montaggio per riusarla"><b>${h(name(b))}</b><small>${bars(b.to - b.from + 1)}${b.count > 1 ? `, usata ${b.count} volte` : ""}</small></div>`).join("")}</div>
      <h3>Ordine</h3><div class="mont" tabindex="0" aria-label="Ordine delle sezioni">${all.map((b, i) => `<div class="blk${i === sel ? " sel" : ""}" data-i="${i}" style="--h:${hue(b)};--w:${size[i].toFixed(2)}"><b>${h(name(b))}</b>${badge(b)}${S.snap.bars[b.from].frozen ? `<i class="times free" title="Sezione bloccata">🔒</i>` : ""}<small>${start[i] === undefined ? "non suonata" : mmss(start[i]!)}<span>${mmss(len[i])}</span></small></div>`).join("")}</div>
      <div class="tools"><label>Nome <input data-name value="${h(x.name ?? "")}" placeholder="Senza nome"></label><button type="button" data-do="play">${player.playing ? "Ferma" : "Suona da qui"}</button><button type="button" data-do="dup">Duplica collegata</button><button type="button" data-do="var">Duplica come variazione</button><button type="button" data-do="freeze">${S.snap.bars[x.from].frozen ? "Sblocca" : "Blocca"}</button><button type="button" data-do="detach"${x.link ? "" : " disabled"}>Sgancia</button><button type="button" data-do="del" class="del"${all.length > 1 ? "" : " disabled"}>Elimina</button></div>
      <div class="tools"><label>Scambia con <select data-swap${all.length > 1 ? "" : " disabled"}>${all.map((b, i) => (i === sel ? "" : `<option value="${i}"${i === (sel + 1 < all.length ? sel + 1 : sel - 1) ? " selected" : ""}>${i + 1}. ${h(name(b))}</option>`)).join("")}</select></label><button type="button" data-do="swap"${all.length > 1 ? "" : " disabled"}>Scambia</button></div>
      <p>${x.count > 1 ? `«${h(name(x))}» è usata ${x.count} volte: ogni modifica fatta in una vale per tutte.` : x.twin ? `«${h(name(x))}» è uguale a un'altra sezione, ma modificarla non cambia l'altra.` : "Una sezione collegata è la stessa musica usata più volte; una variazione è una copia indipendente."}</p>
      <div class="actions">${twins ? `<button type="button" data-do="twins">Collega le sezioni uguali</button>` : ""}<span class="grow"></span><button type="button" class="primary" data-do="ok">Fatto</button></div>`;
    d.querySelector(".mont")!.scrollTop = top;
    d.querySelector(".blk.sel")?.scrollIntoView({ block: "nearest" });
  };
  const here = () => { sel = Math.max(0, S.sectionIndex()); draw(); };
  const focus = () => d.querySelector<HTMLElement>(".mont")!.focus({ preventScroll: true });
  const pick = (i: number) => { const b = list()[i]; if (!b) return; sel = i; st.cur.bar = b.from; S.moveBar(0); draw(); focus(); };
  const act = (what: string) => {
    if (what === "ok") return d.close();
    if (what === "undo" || what === "redo") S[what]();
    if (what === "dup") S.addSection(sel);
    if (what === "var") S.addSection(sel, sel + 1, true);
    if (what === "swap") { const other = +(d.querySelector<HTMLSelectElement>("[data-swap]")?.value ?? -1); S.swapSections(sel, other); sel = other; }
    if (what === "freeze") { if (S.snap.bars[list()[sel].from].frozen) S.unfreezeSection(sel); else S.freezeSection(sel); }
    if (what === "detach") S.detachSection(sel);
    if (what === "del") S.removeSection(sel);
    if (what === "twins") S.linkSections();
    if (what === "play") { if (player.playing) player.stop(); else return void player.play(list()[sel].from, 0).then(() => { S.refresh(); draw(); focus(); }); }
    here(); focus();
  };

  d.className = "montage";
  d.onclick = e => { const b = (e.target as Element).closest<HTMLElement>("[data-do]"); if (b) act(b.dataset.do!); };
  d.onchange = e => { const el = e.target as HTMLInputElement; if ("name" in el.dataset) { if (list()[sel].name) S.renameSection(el.value, sel); else if (el.value.trim()) S.edit("Sezione", () => { st.song.bars[list()[sel].from].section = el.value.trim(); }); draw(); } };
  d.onkeydown = e => {
    const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if ((e.target as Element).matches("input")) { if (e.key === "Enter") { e.preventDefault(); (e.target as HTMLElement).blur(); focus(); } return; }
    const go = (f: () => void) => { e.preventDefault(); f(); };
    if (ctrl && k === "z") return go(() => act(e.shiftKey ? "redo" : "undo"));
    if (!(e.target as Element).matches(".mont")) return;
    if (k === "arrowleft" || k === "arrowright") return go(() => { const r = k === "arrowright" ? 1 : -1, n = list().length; if (sel + r < 0 || sel + r >= n) return; if (e.altKey) { S.moveSection(sel, r > 0 ? sel + 2 : sel - 1); here(); focus(); } else pick(sel + r); });
    if (k === "delete") return go(() => { if (list().length > 1) act("del"); });
    if (k === " ") return go(() => act("play"));
  };
  // trascinamento: un blocco si sposta, una sezione dall'elenco in alto aggiunge un'occorrenza
  d.onpointerdown = e => {
    const el = (e.target as Element).closest<HTMLElement>(".blk,.def");
    if (!el || e.button) return;
    e.preventDefault();
    const moving = el.classList.contains("blk"), i = +(el.dataset.i ?? el.dataset.def!), x0 = e.clientX, y0 = e.clientY, box = el.getBoundingClientRect(), line = document.createElement("i");
    let ghost: HTMLElement | null = null, to: number | null = null;
    line.className = "dropline";
    const mv = (ev: PointerEvent) => {
      if (!ghost) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
        ghost = el.cloneNode(true) as HTMLElement; ghost.classList.add("ghost"); ghost.style.width = `${box.width}px`;
        d.append(ghost, line); if (moving) el.classList.add("lifted");
      }
      const area = d.querySelector<HTMLElement>(".mont")!, R = area.getBoundingClientRect();
      if (ev.clientY > R.bottom - 18) area.scrollTop += 10; else if (ev.clientY < R.top + 18) area.scrollTop -= 10;
      ghost.style.left = `${box.left + ev.clientX - x0}px`; ghost.style.top = `${box.top + ev.clientY - y0}px`;
      to = null; line.hidden = true;
      if (ev.clientX < R.left - 30 || ev.clientX > R.right + 30 || ev.clientY < R.top - 20 || ev.clientY > R.bottom + 30) return;
      const near = [...area.querySelectorAll<HTMLElement>(".blk")].map(b => { const r = b.getBoundingClientRect(); return { b, r, q: Math.hypot(Math.max(r.left - ev.clientX, 0, ev.clientX - r.right), Math.max(r.top - ev.clientY, 0, ev.clientY - r.bottom) * 4) }; }).sort((p, q) => p.q - q.q)[0];
      const after = ev.clientX > near.r.left + near.r.width / 2;
      to = +near.b.dataset.i! + (after ? 1 : 0);
      line.hidden = false;
      Object.assign(line.style, { left: `${after ? near.r.right + 1 : near.r.left - 4}px`, top: `${near.r.top}px`, width: "3px", height: `${near.r.height}px` });
    };
    const end = (ev: Event) => {
      removeEventListener("pointermove", mv); removeEventListener("pointerup", end); removeEventListener("pointercancel", end);
      ghost?.remove(); line.remove(); el.classList.remove("lifted");
      if (ev.type !== "pointerup") return;
      if (!ghost) return pick(i);
      if (to === null) return;
      if (moving) S.moveSection(i, to); else S.addSection(i, to);
      here(); focus();
    };
    addEventListener("pointermove", mv); addEventListener("pointerup", end); addEventListener("pointercancel", end);
  };
  d.onclose = () => { d.onclick = d.onchange = d.onkeydown = d.onpointerdown = d.onclose = null; document.getElementById("score-scroll")!.focus({ preventScroll: true }); };
  draw();
  if (!d.open) d.showModal();
  focus();
}
