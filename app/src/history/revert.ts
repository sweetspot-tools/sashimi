// Tornare a uno stato precedente (Spec 005, "Reverting"): una nuova modifica semantica, mai una riscrittura della storia.
// Si parte dalle differenze tra lo stato di adesso e quello precedente, si sceglie la parte richiesta e la si allarga alle dipendenze
// necessarie, che restano visibili in `added`. Se nemmeno tutte le differenze vicine bastano a tenere il brano coerente, si rifiuta
// tutto: mai un ritmo sbagliato, un'identità appesa o una sezione collegata cambiata a metà per accontentare una selezione stretta.
import type { Song } from "../model";
import { applyChanges } from "./apply";
import { Change, diffSongs } from "./diff";
import { Author, Revision, RevisionLog } from "./revisions";

/** Battute e tracce sono quelle dello stato precedente, quello che si guarda per scegliere. Una battuta che c'è solo adesso si indica con la sua posizione di adesso. */
export type Selection =
  | { kind: "composition" } | { kind: "section"; name: string } | { kind: "tracks"; tracks: number[] }
  | { kind: "bars"; from: number; to: number } | { kind: "change"; id: string };
/** `changes` è tutto ciò che si applica, `added` la parte che è stata aggiunta per le dipendenze, `base` lo stato di partenza. */
export type RevertPlan =
  | { ok: true; changes: Change[]; added: Change[]; song: Song; base: Song }
  | { ok: false; reason: string; blockedBy: Change[] };

function pick(all: Change[], earlier: Song, sel: Selection): Change[] {
  switch (sel.kind) {
    case "composition": return all;
    case "section": return all.filter(c => c.section === sel.name);
    case "tracks": {
      const ids = new Set(sel.tracks.map(i => earlier.tracks[i]?.id).filter((x): x is string => !!x));
      return all.filter(c => (c.trackId !== undefined && ids.has(c.trackId)) || (c.scope === "track" && ids.has(c.target)));
    }
    case "bars": return all.filter(c => c.bar >= sel.from && c.bar <= sel.to);
    case "change": return all.filter(c => c.id === sel.id);
  }
}

/** Dove cercare le dipendenze di una modifica che non regge da sola, dalla più vicina alla più larga. */
const RINGS: ((culprit: Change) => (c: Change) => boolean)[] = [
  culprit => c => culprit.barId !== undefined && c.barId === culprit.barId,
  culprit => c => culprit.link !== undefined && c.link === culprit.link,
  () => c => ((c.scope === "bar" || c.scope === "track") && (c.kind === "add" || c.kind === "remove") && c.field === undefined) || (c.scope === "meta" && c.kind === "move"),
];

export function planRevert(current: Song, earlier: Song, sel: Selection): RevertPlan {
  const all = diffSongs(current, earlier);
  let chosen = pick(all, earlier, sel);
  if (!chosen.length) return { ok: false, reason: all.length ? "There is nothing to restore in this selection." : "The two versions are the same.", blockedBy: [] };
  const added: Change[] = [];
  for (let round = 0; round <= all.length; round++) {
    const r = applyChanges(current, chosen);
    if (r.ok) return { ok: true, changes: chosen, added, song: r.song, base: current };
    const culprit = all.find(c => c.id === r.change) ?? chosen[0], have = new Set(chosen.map(c => c.id));
    const more = RINGS.map(ring => all.filter(c => !have.has(c.id) && ring(culprit)(c))).find(list => list.length);
    if (!more) {
      const near = chosen.filter(c => c === culprit || (c.barId !== undefined && c.barId === culprit.barId));
      return { ok: false, reason: `This cannot be restored without making the song inconsistent: ${r.detail}. Nothing was changed.`, blockedBy: near };
    }
    added.push(...more); chosen = [...chosen, ...more];
  }
  return { ok: false, reason: "The restore could not be completed. Nothing was changed.", blockedBy: chosen };
}

/** Registra il ripristino come una revisione nuova, dopo una revisione di sicurezza dello stato di adesso se la testa non lo contiene già. */
export function commitRevert(log: RevisionLog, plan: RevertPlan & { ok: true }, author: Author, at: number, safetyAuthor: Author = author): Revision {
  return log.guard(plan.base, author, at, () => {
    const r = log.commit(plan.song, "auto", author, at);
    if (!r) throw new Error("Il ripristino non cambia nulla rispetto alla testa");
    return r;
  }, safetyAuthor);
}
