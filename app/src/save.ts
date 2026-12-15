// Dove va a finire un salvataggio: una decisione pura sullo stato del documento, senza interfaccia e senza file.
import { SourceProfile } from "./score";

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

export interface SessionFlags { lossAccepted: boolean; externalChanged: boolean; lockedReadOnly: boolean; recoveryLevel: boolean }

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

/** Il documento attivo dopo una scrittura riuscita e verificata: una copia non lo cambia. */
export function activeAfter(op: SaveOp, file: SourceProfile | null, written: SourceProfile): SourceProfile | null {
  return op === "saveCopy" ? file : written;
}
