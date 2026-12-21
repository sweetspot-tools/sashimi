// Dove va a finire un salvataggio: una decisione pura sullo stato del documento, senza interfaccia e senza file.
import { Song } from "./model";
import { same } from "./snapshot";
import { SourceProfile } from "./score";
import type { LossReport } from "./loss";

export type SaveOp = "save" | "saveAs" | "saveCopy";

/** Che cosa sa fare il lettore o scrittore di un formato. Rispecchia `profile::Capabilities` del core. */
export interface Capabilities {
  detect: boolean; read: boolean; preserveUnknown: boolean;
  writeSame: boolean; writeOtherVersion: boolean; lossAnalysis: boolean; validateByReread: boolean;
}

export type SavePlan =
  | { kind: "write"; target: "source" }
  | { kind: "chooseTarget"; offer: ("score" | string)[] } // sorgente di sola lettura o documento senza file
  | { kind: "reviewLoss" } // prima scrittura con perdite in questa sessione
  | { kind: "suspended"; reason: "externalChange" | "lockedReadOnly" | "recovery" };

export interface SessionFlags {
  lossAccepted: boolean; externalChanged: boolean; lockedReadOnly: boolean; recoveryLevel: boolean;
  /** La sessione di modifica diretta su un formato esterno; `null` finché non c'è (si ricava dal file al primo salvataggio). */
  direct?: DirectSession | null;
}

/** Che cosa si può fare quando il file è cambiato fuori da Sashimi mentre era aperto. Confronta e unisci arrivano con il browser delle revisioni. */
export const EXTERNAL_CHOICES = [
  ["compare", "Confronta"],
  ["merge", "Unisci"],
  ["copy", "Salva una copia del mio lavoro"],
  ["reject", "Scarta il mio e ricarica il file"],
] as const;
export type ExternalChoice = (typeof EXTERNAL_CHOICES)[number][0];

/**
 * Salva sul file di origine solo se esiste uno scrittore per il suo formato e nulla lo vieta.
 * Salva con nome e salva una copia scelgono sempre una destinazione; restano possibili anche quando il salvataggio è sospeso.
 */
export function planSave(op: SaveOp, file: SourceProfile | null, caps: Capabilities, lossy: boolean, s: SessionFlags): SavePlan {
  if (op !== "save") return { kind: "chooseTarget", offer: file && caps.writeSame ? ["score", file.format] : ["score"] };
  // una sospensione protegge il file: niente sostituzione finché non si è scelto altro
  if (s.recoveryLevel) return { kind: "suspended", reason: "recovery" };
  if (s.lockedReadOnly) return { kind: "suspended", reason: "lockedReadOnly" };
  if (s.externalChanged) return { kind: "suspended", reason: "externalChange" };
  if (!file || file.readOnly || !caps.writeSame) return { kind: "chooseTarget", offer: ["score"] };
  if (lossy && !s.lossAccepted) return { kind: "reviewLoss" };
  return { kind: "write", target: "source" };
}

/** Il formato in cui si scrive. Un'implementazione sperimentale non è mai la destinazione implicita di Salva. */
export interface Target { family: string; version: string; experimental: boolean }

/**
 * Lo stato di una sessione di modifica diretta su un formato esterno. `verified` è il brano che l'ultima scrittura verificata ha riletto:
 * senza, questa destinazione non è ancora stata scritta e verificata da Sashimi in questa sessione.
 */
export interface DirectSession { target: Target | null; sourceReadOnly: boolean; accepted: boolean; verified: Song | null }

/** Che cosa fare ora: scrivere, chiedere (primo confronto con perdite sostanziali), o far scegliere una destinazione. */
export type SaveStep = { kind: "write" } | { kind: "decide"; report: LossReport } | { kind: "saveAs" };

/**
 * Salva sulla destinazione della sessione. Una perdita sostanziale chiede una sola volta: dopo l'accettazione le incompatibilità nuove
 * non interrompono più, si segnano e finiscono nel rapporto finale. Una destinazione sperimentale si scrive solo dopo che l'utente
 * l'ha scelta con Salva con nome e Sashimi l'ha verificata.
 */
export function planDirect(s: DirectSession, r: LossReport): SaveStep {
  if (s.sourceReadOnly || !s.target) return { kind: "saveAs" };
  if (s.target.experimental && !s.verified) return { kind: "saveAs" };
  if (r.material && !s.accepted) return { kind: "decide", report: r };
  return { kind: "write" };
}

/** Salva una copia chiede di nuovo a ogni invocazione: l'accettazione della sessione non vale per questo rapporto, e la copia non tocca la sessione. */
export function planCopy(r: LossReport): SaveStep {
  return r.material ? { kind: "decide", report: r } : { kind: "write" };
}

/** Dopo una scrittura verificata sulla destinazione della sessione. Un'accettazione data resta per tutta la sessione. */
export function afterSave(s: DirectSession, verified: Song, acceptedLoss: boolean): DirectSession {
  return { ...s, verified, accepted: s.accepted || acceptedLoss };
}

/** Dopo un Salva con nome verificato: la nuova destinazione diventa attiva e l'accettazione ricomincia, perché il formato è un altro. */
export function afterSaveAs(s: DirectSession, t: Target, verified: Song): DirectSession {
  return { ...s, target: t, sourceReadOnly: false, accepted: false, verified };
}

/** Il documento attivo dopo una scrittura riuscita e verificata: una copia non lo cambia. */
export function activeAfter(op: SaveOp, file: SourceProfile | null, written: SourceProfile): SourceProfile | null {
  return op === "saveCopy" ? file : written;
}

/** Nome con l'estensione richiesta, quale che sia il modo in cui è stato scritto: maiuscole, spazi e caratteri non ASCII restano com'erano. */
export function ensureExtension(name: string, ext = ".score"): string {
  const stem = name.trim();
  const has = stem.toLowerCase().endsWith(ext.toLowerCase());
  const body = has ? stem.slice(0, stem.length - ext.length) : stem;
  if (!body.trim()) return `Senza titolo${ext}`;
  return has ? stem : `${stem}${ext}`;
}

const sameRefs = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const sameOpaque = (a: Song, b: Song) => {
  const x = a.opaque ?? [], y = b.opaque ?? [];
  return x === y || (x.length === y.length && x.every((p, i) => p.valid === y[i].valid && p.bar === y[i].bar && p.track === y[i].track && p.barHash === y[i].barHash && p.payload === y[i].payload && p.source === y[i].source));
};
/**
 * Il brano è diverso da quello salvato? Si confrontano i riferimenti delle fotografie: una battuta con lo stesso riferimento ha lo stesso contenuto,
 * quindi tornare con "annulla" al punto salvato dà "non modificato". Senza un punto di confronto non c'è nulla da perdere.
 */
export function isDirty(song: Song, saved: Song | null): boolean {
  if (!saved || song === saved) return false;
  return song.title !== saved.title || song.artist !== saved.artist || !sameRefs(song.bars, saved.bars) || !sameRefs(song.tracks, saved.tracks) || !sameOpaque(song, saved) || !same(song.comments, saved.comments);
}
