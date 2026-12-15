// Motore dei comandi: ogni comando è preparato contro una revisione esatta, dichiara il proprio impatto,
// e l'anteprima obbligatoria si decide qui, in un punto solo, non nelle interfacce.
import type { Song } from "./model";

export interface Diagnostic { code: string; bar?: number; track?: number; message: string }
export type Pos = { bar: number; voice: number; beat: number };
export type OpResult = { ok: true; caret?: Pos; diagnostics: Diagnostic[] } | { ok: false; stale?: true; diagnostics: Diagnostic[] };

/** Ciò che un comando tocca, oltre a ciò che l'utente vede. */
export interface Impact {
  tracks: number[]; occurrences: number; globalEvents: boolean; syncAnchors: boolean;
  implicitDetach: boolean; discards: boolean; lossy: boolean;
}
/** Ciò che l'interfaccia mostra già: tracce visibili e se le occorrenze collegate sono evidenziate. */
export interface Visible { tracks: number[]; occurrencesShown: boolean }
export interface Prepared {
  rev: number; label: string; impact: Impact; fingerprint: string;
  /** Deve essere atomica: se restituisce `ok: false` non ha modificato il brano. */
  run(song: Song): OpResult;
}

/**
 * Vero se il comando va mostrato prima di eseguirlo. Nessun parametro abbassa il risultato:
 * le interfacce possono solo mostrare di più, mai chiedere meno.
 */
export function requiresPreview(i: Impact, v: Visible): boolean {
  if (i.globalEvents || i.syncAnchors || i.implicitDetach || i.discards || i.lossy) return true;
  if (i.tracks.some(t => !v.tracks.includes(t))) return true;
  return i.occurrences > 1 && !v.occurrencesShown;
}

const stale = (): OpResult => ({ ok: false, stale: true, diagnostics: [{ code: "STALE_COMMAND", message: "Il brano è cambiato dopo la preparazione del comando: va preparato di nuovo" }] });

/** Esegue un comando preparato. Una revisione diversa lo rifiuta senza toccare il brano. */
export function execute(p: Prepared, now: { rev: number; song: Song }): OpResult {
  if (p.rev !== now.rev) return stale();
  return p.run(now.song);
}

const same = (a: Impact, b: Impact) => JSON.stringify([a.tracks, a.occurrences, a.globalEvents, a.syncAnchors, a.implicitDetach, a.discards, a.lossy]) === JSON.stringify([b.tracks, b.occurrences, b.globalEvents, b.syncAnchors, b.implicitDetach, b.discards, b.lossy]);
/** Dopo un rifiuto per revisione: se il comando preparato di nuovo ha stessa impronta e stesso impatto si può eseguire. */
export function reprepare(old: Prepared, fresh: Prepared): "same" | "needs-preview" {
  return old.fingerprint === fresh.fingerprint && same(old.impact, fresh.impact) ? "same" : "needs-preview";
}
