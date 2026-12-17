// La finestra del confronto (Spec 005, "Comparing musical states"): sola lettura, due brani e i segni che li distinguono.
// Sovrapposto: un solo spartito, il nuovo, con un segno su ogni battuta toccata. Affiancato: due spartiti con scorrimento sincronizzato.
// Il segno è sempre un glifo più una parola, il colore è un aiuto in più. Ogni segno ha anche un elemento `[data-mark]` nell'elenco.
import { Player } from "../audio";
import { dialogHost, h } from "../dialogs";
import type { Song } from "../model";
import { player } from "../player";
import { ScoreView } from "../view";
import { Comparison, CompareLayout, Mark, compareOpen, marksFor, overlayMarks, playbackPlan } from "./compare";
import { playComparison } from "./playback";
import { summarize } from "./revisions";
import { T } from "./strings";

const COLOR = { added: "#2e7d32", removed: "#b3261e", changed: "#8a5a00", moved: "#1e5fb4" } as const;
const ORDER: Mark["label"][] = ["removed", "added", "changed", "moved"];

const shown = (s: Song) => { const l = s.tracks.map((_, i) => i).filter(i => s.tracks[i].visible); return l.length ? l : [0]; };

/** Segni di una battuta in una riga sola: "~ changed ×2 · + added". */
function words(list: Mark[]): { glyph: Mark["glyph"]; label: Mark["label"]; n: number }[] {
  const by = new Map<Mark["label"], { glyph: Mark["glyph"]; label: Mark["label"]; n: number }>();
  for (const m of list) { const e = by.get(m.label); if (e) e.n++; else by.set(m.label, { glyph: m.glyph, label: m.label, n: 1 }); }
  return ORDER.filter(l => by.has(l)).map(l => by.get(l)!);
}

/** Disegna sullo spartito i segni dei lati dati: un'ombra sulla battuta e, in cima, il glifo con la parola. */
function paint(view: ScoreView, marks: () => Map<number, Mark[]>) {
    view.tint = c => {
    const [from, to] = view.visibleBars();
    for (const [bar, list] of marks()) {
      if (bar < from || bar > to) continue;
      const at = view.span(bar);
      if (!at) continue;
      const top = words(list)[0].label;
      c.fillStyle = `${COLOR[top]}1c`;
      c.fillRect(at[0].x0, at[0].top, at[0].x1 - at[0].x0, at[1].bottom - at[0].top);
    }
  };
  view.over = c => {
    const [from, to] = view.visibleBars();
    c.font = "600 11px system-ui, sans-serif"; c.textBaseline = "middle";
    for (const [bar, list] of marks()) {
      if (bar < from || bar > to) continue;
      const at = view.span(bar);
      if (!at) continue;
      // in cima alla battuta, a destra: a sinistra stanno il numero, la sezione e il tempo
      let x = at[0].x1 - 4;
      for (const w of words(list).reverse()) {
        const text = `${w.glyph} ${w.label}${w.n > 1 ? ` ×${w.n}` : ""}`, width = c.measureText(text).width + 12, y = at[0].top - 14;
        x -= width;
        c.fillStyle = COLOR[w.label]; c.beginPath(); c.roundRect(x, y, width, 16, 8); c.fill();
        c.fillStyle = "#fff"; c.fillText(text, x + 6, y + 8.5);
        x -= 5;
      }
    }
  };
}

/** La stessa battuta nell'altro lato, per far scorrere insieme: si conta in proporzione, le due liste possono avere altezze diverse. */
function follow(a: HTMLElement, b: HTMLElement) {
  // Ciò che abbiamo scritto noi nell'altro lato: l'evento di scorrimento che ne nasce si riconosce dal valore e si ignora,
  // senza contare sull'ordine in cui il motore lo recapita (altrimenti i due lati si rimandano la palla e scivolano da soli).
  const wrote = new Map<HTMLElement, number>();
  const link = (from: HTMLElement, to: HTMLElement) => from.addEventListener("scroll", () => {
    const w = wrote.get(from);
    if (w !== undefined && Math.abs(from.scrollTop - w) < 2) return;
    wrote.delete(from);
    const p = from.scrollTop / Math.max(1, from.scrollHeight - from.clientHeight);
    const target = Math.round(p * Math.max(0, to.scrollHeight - to.clientHeight));
    if (Math.abs(to.scrollTop - target) < 2) return;
    wrote.set(to, target);
    to.scrollTop = target;
    setTimeout(() => { if (wrote.get(to) === target) wrote.delete(to); }, 150);
  }, { passive: true });
  link(a, b); link(b, a);
}

export function openCompare(a: Song, b: Song, names: [string, string] = ["Prima", "Dopo"]) {
  const cmp = compareOpen(a, b), d = dialogHost();
  let layout: CompareLayout = cmp.layout, views: ScoreView[] = [];
  const pane = (k: number, name: string) => `<section class="cmp-pane" data-side="${k}"><h3>${h(name)}</h3><div class="cmp-stage"><canvas class="cmp-page" aria-hidden="true"></canvas><div class="cmp-scroll" tabindex="0" aria-label="${h(name)}"><div class="cmp-sheet"></div></div></div></section>`;
  const list = (c: Comparison) => c.groups.length ? `<ol class="cmp-list">${c.groups.map((g, i) => {
    const kinds = words([...marksFor(g.changes).values()]);
    const where = [g.section, g.track !== undefined ? b.tracks[g.track]?.name ?? a.tracks[g.track]?.name : undefined, g.bars[0] >= 0 ? `bar ${g.bars[0] + 1}${g.bars[1] > g.bars[0] ? `-${g.bars[1] + 1}` : ""}` : undefined].filter(Boolean).join(", ");
    return `<li><button type="button" data-group="${i}" data-bar="${g.bars[0]}">${kinds.map(w => `<span data-mark="${w.glyph}" class="cmp-m ${w.label}">${w.glyph} ${w.label}${w.n > 1 ? ` ×${w.n}` : ""}</span>`).join(" ")} <span>${h(summarize(g.changes, b))}</span><small>${h(where)}</small></button></li>`;
  }).join("")}</ol>` : `<p class="cmp-none">Nessuna differenza.</p>`;

  function build() {
    d.className = "compare";
    d.innerHTML = `<header><h2>Confronto</h2><span>${h(names[0])} contro ${h(names[1])}</span><div class="cmp-switch" role="group" aria-label="Disposizione">
      <button type="button" data-layout="overlay" aria-pressed="${layout === "overlay"}">Sovrapposto</button><button type="button" data-layout="side-by-side" aria-pressed="${layout === "side-by-side"}">Affiancato</button></div>
      <div class="cmp-play" role="group" aria-label="${h(T.compare)}"><button type="button" data-play="before">${h(T.before)}</button><button type="button" data-play="after">${h(T.after)}</button><button type="button" data-play="alternate">${h(T.alternating)}</button><button type="button" data-play="stop">${h(T.stop)}</button></div>
      <button type="button" data-close class="primary">Chiudi</button></header>
      <div class="cmp-body"><div class="cmp-panes" data-layout="${layout}">${layout === "overlay" ? pane(1, names[1]) : pane(0, names[0]) + pane(1, names[1])}</div><aside>${list(cmp)}</aside></div>
      <p class="cmp-legend">+ added · − removed · ~ changed · ↦ moved. Il confronto non modifica il brano.</p>`;
    if (d.open) fit();
  }
  function fit() {
    const panes = [...d.querySelectorAll<HTMLElement>(".cmp-pane")];
    views = panes.map(p => {
      const side = +p.dataset.side!, song = side ? b : a, scroller = p.querySelector<HTMLElement>(".cmp-scroll")!;
      const v = new ScoreView(p.querySelector<HTMLElement>(".cmp-sheet")!, scroller, p.querySelector<HTMLCanvasElement>(".cmp-page")!);
      // sovrapposto: sul nuovo spartito stanno i segni di entrambi i lati, perché la struttura è la stessa
      const marks = () => layout === "overlay" ? overlay : side ? cmp.after : cmp.before;
      paint(v, marks);
      v.update(song, shown(song), Math.max(420, Math.floor((scroller.clientWidth - 48) / 8) * 8), 1, false);
      return v;
    });
    if (panes.length === 2) follow(panes[0].querySelector(".cmp-scroll")!, panes[1].querySelector(".cmp-scroll")!);
  }
  const overlay = overlayMarks(cmp);

  /** Ascolta solo le battute che cambiano: prima, dopo, o a turno. Chiudere la finestra ferma tutto. */
  let run: { stop(): void } | null = null;
  const halt = () => { const r = run; run = null; r?.stop(); };
  d.onclick = e => {
    const t = e.target as Element, mode = t.closest<HTMLElement>("[data-play]")?.dataset.play, lay = t.closest<HTMLElement>("button[data-layout]");
    if (t.closest("[data-close]")) return d.close();
    if (mode) {
      halt();
      if (mode === "stop") return;
      if (player.playing) player.stop();
      run = playComparison(playbackPlan(a, b, mode as "before" | "after" | "alternate"), song => new Player(song), () => { run = null; });
      return;
    }
    if (lay) { layout = lay.dataset.layout as CompareLayout; build(); return; }
    const g = t.closest<HTMLElement>("[data-group]");
    if (g && +g.dataset.bar! >= 0) views.forEach((v, k) => { const song = views.length === 2 && k === 0 ? a : b; v.reveal(shown(song)[0], Math.min(+g.dataset.bar!, song.bars.length - 1)); });
  };
  const onresize = () => fit();
  addEventListener("resize", onresize);
  d.onclose = () => { halt(); removeEventListener("resize", onresize); d.onclick = d.onclose = null; document.getElementById("score-scroll")!.focus({ preventScroll: true }); };
  build();
  d.showModal();
  fit();
  return d;
}
