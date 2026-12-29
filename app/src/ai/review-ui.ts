// La revisione di una proposta: si scelgono i cambiamenti, si ascolta l'Originale e l'anteprima, si applica o si salva come alternativa.
// Niente qui tocca il brano aperto se non `apply`, e solo dopo un clic esplicito su Applica.
import { Player } from "../audio";
import { dialogHost, h } from "../dialogs";
import { Song } from "../model";
import { player as mainPlayer } from "../player";
import { st } from "../state";
import { EditPort, apply, plan } from "./apply";
import { ExperimentsPort, Parent, saveAsAlternative, unavailablePort } from "./alternative";
import { auditionSource, conflictText, expansionText, occurrencesText, togglePick } from "./audition";
import { affectedOccurrences } from "./structure";
import { Conversation, revisionBase } from "./conversation";
import { Preview, closure } from "./preview";
import { Diagnostic } from "./proposal";
import { statePort } from "./port";

export interface ReviewEnv {
  song: () => Song;
  port: EditPort;
  experiments: ExperimentsPort;
  /** Dove si salva una revisione di un'alternativa, se questa lo è. */
  parent?: () => Parent | null;
  /** Operazioni scartate dalla convalida, mostrate accanto alla proposta. */
  diagnostics: Diagnostic[];
  /** Apre il compositore per una revisione, partendo dall'anteprima indicata. */
  revise: (baseId: string) => void;
  onApplied?: () => void;
}
const defaults = (): ReviewEnv => ({ song: () => st.song, port: statePort(), experiments: unavailablePort, diagnostics: [], revise: () => {} });

const CODE_LABEL: Record<Diagnostic["code"], string> = { scope: "fuori ambito", "unknown-ref": "riferimento sconosciuto", overflow: "durata sbagliata", unplayable: "non suonabile", schema: "formato non valido", dependency: "dipendenza mancante" };

export function openReview(conv: Conversation, preview: Preview, env: Partial<ReviewEnv> = {}): void {
  const e: ReviewEnv = { ...defaults(), ...env };
  const d = dialogHost(), names = () => e.song().tracks.map(t => t.name);
  let picked = preview.changes.map(c => c.id), heard: "original" | "preview" | null = null, said = "", expandAsked = false;
  let cache: Song = e.song(), audition: Player | null = null;
  const stop = () => { audition?.stop(); audition = null; heard = null; };
  const current = () => {
    const now = e.song(), pl = plan(preview, picked, now);
    return { now, pl };
  };
  const play = async (which: "original" | "preview") => {
    stop(); mainPlayer.stop();
    const { now } = current();
    cache = auditionSource(now, preview, picked, which);
    audition = new Player(() => cache);
    heard = which;
    try { await audition.play(0, 0); } catch (err) { said = String(err instanceof Error ? err.message : err); heard = null; }
    render();
  };
  /** Per uno spostamento di sezione: dove sta la sezione e dove compaiono le sue occorrenze collegate. */
  const occ = (c: Preview["changes"][number]) => {
    const op = c.ops.map(i => preview.candidate.ops[i]).find(o => o?.op === "moveSection");
    const text = op && op.op === "moveSection" ? occurrencesText(affectedOccurrences(e.song(), op)) : "";
    return text ? ` <span class="note">${h(text)}</span>` : "";
  };
  function render(focus?: string) {
    const { pl } = current(), blocked = pl.conflicts.length > 0, none = !closure(preview, picked).length;
    const alt = e.experiments.unavailable;
    d.className = "wide ai-review";
    d.innerHTML = `<form method="dialog"><h2>Proposta «${h(preview.name)}»</h2>
      ${preview.revises ? `<p class="note">Rivede «${h(conv.previews.find(p => p.id === preview.revises)?.name ?? "una proposta precedente")}»</p>` : ""}
      ${e.diagnostics.length ? `<section aria-label="Operazioni scartate"><h3>Scartate</h3><ul>${e.diagnostics.map(x => `<li>${h(CODE_LABEL[x.code])}: ${h(x.message)}</li>`).join("")}</ul></section>` : ""}
      <section aria-label="Cambiamenti"><h3>Cambiamenti</h3>
      ${preview.changes.length ? preview.changes.map(c => `<label class="check"><input type="checkbox" data-change="${h(c.id)}"${picked.includes(c.id) ? " checked" : ""}> ${h(c.label)}${occ(c)}${c.needs.length ? ` <span class="note">richiede ${h(c.needs.map(n => preview.changes.find(x => x.id === n)?.label ?? "").join(", "))}</span>` : ""}</label>`).join("") : `<p class="note">Nessun cambiamento applicabile.</p>`}</section>
      ${blocked ? `<section aria-label="Conflitti" role="alert"><h3>Il brano è cambiato</h3><ul>${pl.conflicts.map(c => `<li>${h(conflictText(c, names(), preview.refs))}</li>`).join("")}</ul><p class="note">Scegli meno cambiamenti o chiedi una revisione.</p></section>` : ""}
      ${pl.expansions.length ? `<section aria-label="Occorrenze collegate"><ul>${pl.expansions.map(x => `<li>${h(expansionText(x))}</li>`).join("")}</ul></section>` : ""}
      ${said ? `<p class="note warn" role="alert">${h(said)}</p>` : ""}
      <div class="actions ai-listen"><button type="button" data-listen="original"${heard === "original" ? ' class="primary"' : ""}>Ascolta originale</button><button type="button" data-listen="preview"${heard === "preview" ? ' class="primary"' : ""}>Ascolta anteprima</button><button type="button" data-stop${heard ? "" : " disabled"}>Ferma</button></div>
      <div class="actions"><button type="button" data-revise>Rivedi</button>
        <button type="button" data-alt${alt || none || blocked ? " disabled" : ""}${alt ? ` title="${h(alt)}"` : ""}>Salva come alternativa</button>
        <button type="button" data-close>Chiudi</button>
        <button type="button" class="primary" data-apply${none || blocked ? " disabled" : ""}>${expandAsked ? "Conferma e applica" : "Applica"}</button></div>
      ${alt ? `<p class="note">${h(alt)}</p>` : ""}</form>`;
    if (focus) d.querySelector<HTMLElement>(focus)?.focus();
  }
  const onChange = (ev: Event) => {
    const t = ev.target as HTMLInputElement;
    if (t.dataset?.change) { picked = togglePick(preview, picked, t.dataset.change); stop(); said = ""; expandAsked = false; render(`[data-change="${t.dataset.change}"]`); }
  };
  const onClick = async (ev: Event) => {
    const t = (ev.target as HTMLElement).closest<HTMLElement>("button");
    if (!t) return;
    if (t.dataset.listen) return void (await play(t.dataset.listen as "original" | "preview"));
    if (t.hasAttribute("data-stop")) { stop(); return render("[data-listen=preview]"); }
    if (t.hasAttribute("data-close")) return d.close();
    if (t.hasAttribute("data-revise")) { const b = revisionBase(conv, preview.id); d.close(); return e.revise(b ?? preview.id); }
    if (t.hasAttribute("data-alt")) {
      const parent = e.parent?.() ?? null;
      let r: ReturnType<typeof saveAsAlternative>;
      try { r = saveAsAlternative(preview, picked, e.experiments, parent, []); } catch (err) { said = String(err instanceof Error ? err.message : err); return render("[data-alt]"); }
      if ("needs" in r) { said = `Prima di salvare approva: ${r.needs.map(c => c.label).join("; ")}`; return render(); }
      if ("expand" in r) { said = `L'esperimento va esteso alle battute ${r.expand.range.from + 1}-${r.expand.range.to + 1}`; return render(); }
      said = `Salvata come alternativa ${r.label}`; return render();
    }
    if (t.hasAttribute("data-apply")) {
      const out = apply(preview, picked, e.port, { expansions: expandAsked });
      if (out.applied) { d.close(); e.onApplied?.(); return; }
      // l'editor può aver aperto una sua richiesta di conferma proprio in questa finestra (esperimento da estendere): non la si ridisegna
      if (!d.querySelector("[data-apply]")) { stop(); d.removeEventListener("click", onClick); d.removeEventListener("change", onChange); return; }
      expandAsked = out.reason === "expansion";
      said = out.reason === "expansion" ? "Le occorrenze collegate cambiano insieme: premi Conferma e applica per continuare" : out.reason === "conflict" ? "Il brano è cambiato: guarda i conflitti" : out.message ?? "La modifica non è stata applicata";
      render("[data-apply]");
    }
  };
  d.addEventListener("click", onClick);
  d.addEventListener("change", onChange);
  d.onclose = () => { stop(); d.removeEventListener("click", onClick); d.removeEventListener("change", onChange); document.getElementById("score-scroll")?.focus({ preventScroll: true }); };
  render();
  d.showModal();
  d.querySelector<HTMLElement>("[data-apply]:not([disabled]), [data-change]")?.focus();
}
