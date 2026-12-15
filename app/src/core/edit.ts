// Modifiche interne a una sezione: una sezione bloccata le rifiuta tutte, senza toccare la partitura.
import type { Id, Result, Score, SectionDef } from "./types";

export interface Edit {
  sectionId: Id;
  kind: "note" | "rest" | "technique" | "marker" | "measure" | "meter" | "repeat" | "ending" | "segment";
  apply: (def: SectionDef) => SectionDef;
}
const fail = (code: string, message: string): Result<never> => ({ ok: false, error: { code, message } });

/** Applica una modifica interna a una sezione. Una sezione bloccata la rifiuta: prima va sbloccata. Alza la revisione della definizione. */
export function applyEdit(s: Score, e: Edit): Result<Score> {
  const at = s.sections.findIndex(d => d.id === e.sectionId);
  if (at < 0) return fail("SECTION_UNKNOWN", "the section does not exist");
  const def = s.sections[at];
  if (def.state === "frozen") return fail("SECTION_FROZEN", "section must first be unlocked");
  const edited = e.apply(structuredClone(def));
  if (edited.id !== def.id) return fail("EDIT_INVALID", "an edit must not change the section identity");
  const sections = s.sections.map((d, i) => (i === at ? { ...edited, revision: def.revision + 1 } : d));
  return { ok: true, value: { ...s, sections, revision: s.revision + 1 } };
}

/** Blocca o sblocca una sezione. Vale per tutte le sue occorrenze, perché la definizione è una sola. */
export function setSectionState(s: Score, sectionId: Id, state: "editable" | "frozen"): Result<Score> {
  if (!s.sections.some(d => d.id === sectionId)) return fail("SECTION_UNKNOWN", "the section does not exist");
  return { ok: true, value: { ...s, sections: s.sections.map(d => (d.id === sectionId ? { ...d, state } : d)), revision: s.revision + 1 } };
}
