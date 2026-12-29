// Le modalità standard dell'assistente, i preset personali e i tipi che legano una richiesta ai suoi pezzi.
import { BarRange } from "./scope";

export type Mode = "arrange" | "correct" | "complete" | "wholeSong";
export interface Preset { name: string; mode: Exclude<Mode, "wholeSong">; instructions: string }

/** Il profilo musicale che l'utente ha scelto di includere: generi, riferimenti e note restano separati. */
export interface ProfileBlock { genres: string[]; artists: { name: string; why?: string }[]; notes?: string }

/** Fatti armonici letti dal brano (Spec 010), con ciò che l'autore ha scritto distinto da ciò che si è dedotto. */
export interface HarmonicEvidence { range: BarRange; tracks: number[]; authored: string[]; inferred: string[] }
/** Materiale in più che l'analisi ha chiesto: si manda solo se l'utente lo approva per questa richiesta. */
export interface Extra { id: string; label: string; evidence?: HarmonicEvidence; approved: boolean }

export const STANDARD: ReadonlyArray<Mode> = ["arrange", "correct", "complete"];
const MAX_NAME = 60, MAX_INSTRUCTIONS = 4000;

/** Un preset deriva sempre da una modalità standard: dice l'errore, o `null` se va bene. */
export function validatePreset(p: Preset): string | null {
  if (!p || typeof p !== "object") return "Il preset non è valido";
  if (typeof p.name !== "string" || !p.name.trim()) return "Il preset ha bisogno di un nome";
  if (p.name.trim().length > MAX_NAME) return `Il nome del preset supera ${MAX_NAME} caratteri`;
  if (!STANDARD.includes(p.mode)) return "Un preset deriva da Arrangia, Correggi o Completa";
  if (typeof p.instructions !== "string" || !p.instructions.trim()) return "Il preset ha bisogno di istruzioni";
  if (p.instructions.length > MAX_INSTRUCTIONS) return `Le istruzioni del preset superano ${MAX_INSTRUCTIONS} caratteri`;
  return null;
}

/** Il compito che ogni modalità dà al modello da sola, e la risposta che Sashimi si aspetta. */
export const DEFAULT_PROMPT: Record<Mode, string> = {
  arrange: "Arrange: create or rework instrumental parts inside the editable target. When the request asks for an additional part and the target allows a new track, add it with its notes.",
  correct: "Correct: explain suspected problems and propose targeted fixes inside the editable target. A departure from a scale and any matter of taste are valid author choices, so never propose a change only because a note is outside the scale.",
  complete: "Complete: continue the phrase or fill the unfinished passage inside the editable target, in the style of the material you can read.",
  wholeSong: "Whole-song review: examine the composition as a whole. Suggest changes to the arrangement. A suggestion you can express as a supported structural operation becomes a proposal; discuss the rest in the explanation.",
};

export const MODE_LABEL: Record<Mode, string> = { arrange: "Arrangia", correct: "Correggi", complete: "Completa", wholeSong: "Revisione dell'intero brano" };
