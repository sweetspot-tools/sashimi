// Validità delle misure: durata nominale e dichiarata, riempimento, anacrusi e conclusione complementare.
import { diag, type Diagnostic } from "./diagnostics";
import { ZERO, add, cmp, lengthOf, rat, type Rat } from "./rational";
import type { Measure, ValidationProfile, Voice } from "./types";

export const nominal = (m: Measure): Rat => rat(m.ts[0], m.ts[1]);
/** Durata eseguita: dichiarata per anacrusi, conclusione e misura parziale, nominale per le altre. */
export const performed = (m: Measure): Rat => (m.kind === "pickup" || m.kind === "complement" || m.kind === "partial") && m.declared ? m.declared : nominal(m);
export const voiceLength = (v: Voice): Rat => v.beats.reduce<Rat>((a, b) => add(a, lengthOf(b.len)), ZERO);

/**
 * Diagnosi di una serie di misure. `voices[i]` sono le voci della misura `i`.
 * Una misura sottoriempita tiene la durata nominale senza pause aggiunte; una sovrariempita tiene tutte le note.
 * Anacrusi e conclusione si accoppiano nell'ordine: la somma deve dare una misura nominale.
 */
export function validateMeasures(measures: Measure[], voices: Voice[][], profile: ValidationProfile): Diagnostic[] {
  const out: Diagnostic[] = [];
  measures.forEach((m, i) => {
    if (m.kind === "free") return;
    const cap = performed(m), filled = (voices[i] ?? []).filter(v => v.beats.length).map(voiceLength);
    if (filled.some(l => cmp(l, cap) > 0)) out.push(diag("MEASURE_OVERFILLED", { measureId: m.id }, [m.id], profile));
    else if (filled.some(l => cmp(l, cap) < 0)) out.push(diag("MEASURE_UNDERFILLED", { measureId: m.id }, [m.id], profile));
  });
  const paired = new Set<number>();
  measures.forEach((m, i) => {
    if (m.kind !== "pickup") return;
    const j = measures.findIndex((c, k) => k > i && c.kind === "complement" && !paired.has(k));
    if (j < 0) return void out.push(diag("PICKUP_UNPAIRED", { measureId: m.id }, [m.id], profile));
    paired.add(j);
    if (cmp(add(performed(m), performed(measures[j])), nominal(m)) !== 0) out.push(diag("PICKUP_UNPAIRED", { measureId: m.id }, [m.id, measures[j].id], profile));
  });
  measures.forEach((m, k) => { if (m.kind === "complement" && !paired.has(k)) out.push(diag("PICKUP_UNPAIRED", { measureId: m.id }, [m.id], profile)); });
  return out;
}
