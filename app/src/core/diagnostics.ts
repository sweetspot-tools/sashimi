// Catalogo delle diagnosi: codici stabili, gravità e categorie di rimedio. Una diagnosi non modifica mai la partitura.
import type { Id, ValidationProfile } from "./types";
import type { Rat } from "./rational";

export type DiagKind = "valid" | "intentional-exception" | "incomplete-provisional" | "excess-provisional" | "unplayable-fingering"
  | "malformed-flow" | "sync-mismatch" | "unsupported-import" | "lossy-export";
export type RepairCategory = "edit-content" | "edit-structure" | "add-anchor" | "add-silence" | "change-fingering" | "accept";
export type DiagCode = "MEASURE_UNDERFILLED" | "MEASURE_OVERFILLED" | "NOTE_CROSSES_BARLINE" | "PICKUP_UNPAIRED" | "FINGERING_IMPOSSIBLE"
  | "FLOW_MALFORMED" | "FLOW_NONTERMINATING" | "FLOW_UNREACHABLE" | "SYNC_MISMATCH" | "TEMPO_UNREACHABLE" | "TEMPO_CONFLICT"
  | "IMPORT_UNSUPPORTED" | "EXPORT_LOSSY" | "SECTION_NESTING" | "TEMPO_INVALID" | "MARKER_UNREACHABLE";
export type Severity = "info" | "warning" | "error";

export interface Diagnostic {
  code: DiagCode; kind: DiagKind; severity: Severity;
  at: { measureId?: Id; offset?: Rat; instancePath?: Id[] };
  ids: Id[]; repair: RepairCategory[];
}

const T: Record<DiagCode, { kind: DiagKind; severity: Severity; repair: RepairCategory[]; strict?: Severity }> = {
  MEASURE_UNDERFILLED: { kind: "incomplete-provisional", severity: "warning", repair: ["add-silence", "edit-content", "accept"] },
  MEASURE_OVERFILLED: { kind: "excess-provisional", severity: "warning", repair: ["edit-content", "edit-structure"] },
  NOTE_CROSSES_BARLINE: { kind: "excess-provisional", severity: "warning", repair: ["edit-content"] },
  PICKUP_UNPAIRED: { kind: "intentional-exception", severity: "warning", strict: "error", repair: ["edit-structure", "accept"] },
  FINGERING_IMPOSSIBLE: { kind: "unplayable-fingering", severity: "warning", repair: ["change-fingering"] },
  FLOW_MALFORMED: { kind: "malformed-flow", severity: "error", repair: ["edit-structure"] },
  FLOW_NONTERMINATING: { kind: "malformed-flow", severity: "error", repair: ["edit-structure"] },
  FLOW_UNREACHABLE: { kind: "malformed-flow", severity: "warning", repair: ["edit-structure", "accept"] },
  SYNC_MISMATCH: { kind: "sync-mismatch", severity: "error", repair: ["add-anchor", "edit-structure"] },
  TEMPO_UNREACHABLE: { kind: "malformed-flow", severity: "warning", repair: ["edit-structure", "accept"] },
  TEMPO_CONFLICT: { kind: "sync-mismatch", severity: "error", repair: ["edit-structure"] },
  IMPORT_UNSUPPORTED: { kind: "unsupported-import", severity: "warning", repair: ["accept"] },
  EXPORT_LOSSY: { kind: "lossy-export", severity: "warning", repair: ["accept", "edit-content"] },
  TEMPO_INVALID: { kind: "malformed-flow", severity: "error", repair: ["edit-content"] },
  MARKER_UNREACHABLE: { kind: "malformed-flow", severity: "warning", repair: ["edit-structure", "accept"] },
  SECTION_NESTING: { kind: "malformed-flow", severity: "error", repair: ["edit-structure"] },
};
export const ALL_CODES = Object.keys(T) as DiagCode[];

export function diag(code: DiagCode, at: Diagnostic["at"], ids: Id[], profile: ValidationProfile): Diagnostic {
  const t = T[code];
  return { code, kind: t.kind, severity: profile.strict && t.strict ? t.strict : t.severity, at, ids, repair: [...t.repair] };
}
