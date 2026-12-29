// Come il pannello segna un'altezza: solo dati, nessun disegno. Il colore non è mai l'unica differenza: ogni ruolo ha la sua forma e il suo nome accessibile.
import { Track, pitchName } from "../model";
import { ScaleDecl } from "./authored";
import { scaleById, scalePitchClasses } from "./catalog";
import { Chord, chordPitchClasses, chordSymbol } from "./chords";

export type PitchRole = "tonic" | "scale" | "chord" | "selected" | "chromatic";
export interface ScaleContext { source: "authored" | "derived" | "none"; decl?: ScaleDecl; confidence?: number; chord?: { chord: Chord; source: "authored" | "derived" } }
export interface PitchMark { role: PitchRole; shape: "ring" | "filled" | "square" | "diamond" | "plain"; label: string; ariaLabel: string }

const mod = (n: number) => ((n % 12) + 12) % 12;
const SHAPE: Record<PitchRole, PitchMark["shape"]> = { tonic: "filled", scale: "ring", chord: "square", selected: "diamond", chromatic: "plain" };
/** La scala del contesto, se c'è e il catalogo la conosce: altrimenti è come non averla, non si indovina. */
const known = (ctx: ScaleContext) => (ctx.source !== "none" && ctx.decl && scaleById(ctx.decl.id) ? ctx.decl : null);

/**
 * Il segno di un'altezza (suono reale, 0..127). Precedenza: selezionata, tonica, nota dell'accordo (solo a sovrapposizione accesa), nota della scala,
 * cromatica. L'accordo si nomina anche quando un ruolo più forte lo copre. Una nota fuori scala dice solo di esserlo: mai vietata, mai sbagliata.
 * Senza scala non si segna nulla, tranne ciò che è selezionato.
 */
export function markPitch(midi: number, ctx: ScaleContext, opts: { chordOverlay: boolean; selected: number[]; auditioned?: number[] }): PitchMark {
  const pc = mod(midi), decl = known(ctx), label = pitchName(midi), name = `${label}${Math.floor(midi / 12) - 1}`;
  const written = opts.selected.includes(midi), heard = !!opts.auditioned?.includes(midi), selected = written || heard;
  const inScale = decl ? scalePitchClasses(decl.tonic, decl.id).includes(pc) : false;
  const chord = opts.chordOverlay ? ctx.chord : undefined, inChord = !!chord && chordPitchClasses(chord.chord).includes(pc);
  const role: PitchRole = selected ? "selected" : decl && pc === decl.tonic ? "tonic" : inChord ? "chord" : inScale ? "scale" : "chromatic";
  const facts: string[] = [name];
  if (written) facts.push("selezionata");
  if (heard) facts.push("in ascolto"); // l'insieme dell'ascolto non è una nota scritta
  if (decl) facts.push(pc === decl.tonic ? "tonica" : inScale ? "nella scala" : "fuori dalla scala");
  if (inChord) facts.push(`nota dell'accordo ${chordSymbol(chord!.chord)}${chord!.source === "derived" ? " derivato" : ""}`);
  if (decl && ctx.source === "derived") facts.push("scala proposta");
  return { role, shape: SHAPE[role], label, ariaLabel: facts.join(", ") };
}

/** Lo stato della scala a parole, con chi l'ha decisa: dichiarata dall'autore o proposta dall'analisi. */
export function scaleStatus(ctx: ScaleContext): string {
  const decl = known(ctx);
  // una dichiarazione che il catalogo non conosce (un file di un'altra versione) si dice per nome: non è assenza di scala
  if (!decl && ctx.source === "authored" && ctx.decl) return `Scala dichiarata sconosciuta: ${ctx.decl.id}`;
  if (!decl) return "Nessuna scala affidabile";
  const name = `${pitchName(decl.tonic)} ${scaleById(decl.id)!.names.it}`;
  return ctx.source === "authored" ? `Scala dichiarata: ${name}` : `Scala proposta (derivata): ${name}`;
}

/** L'altezza che suona (accordatura, capotasto, trasposizione della parte) per corda e tasto. */
export function fretPitches(t: Track): (s: number, f: number) => number {
  return (s, f) => t.strings[s] + t.capo + f + (t.transpose ?? 0);
}
