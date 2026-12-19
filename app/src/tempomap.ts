// Il tempo del brano senza una nota: una sola traccia con tempi, metri, tonalità e segnaposto sulla linea srotolata.
import { type MidiEvent, encodeSmf, tempoMapEvents } from "./smf";
import { type PlayPlan, toPpq } from "./perfplan";

/**
 * La traccia del direttore: tutto sulla linea srotolata, spostato del levare iniziale. Metro e tonalità iniziali valgono
 * dal tick zero, anche sopra il silenzio del levare; un segnaposto di intervallo porta solo il suo inizio.
 */
export function conductorEvents(plan: PlayPlan): MidiEvent[] {
  const shift = toPpq(plan.leadTicks), at = (tick: number, i: number) => (i === 0 ? 0 : toPpq(tick) + shift);
  const events: MidiEvent[] = tempoMapEvents(plan);
  plan.meters.forEach((m, i) => events.push({ at: at(m.at, i), type: "meter", num: m.ts[0], den: m.ts[1] }));
  plan.keys.forEach((k, i) => events.push({ at: at(k.at, i), type: "key", sf: k.key }));
  for (const m of plan.marks) events.push({ at: toPpq(m.at) + shift, type: "marker", text: m.name });
  return events;
}

/** Il file di tipo 1 con la sola traccia del direttore, chiuso alla fine esatta del brano srotolato. */
export function exportTempoMap(plan: PlayPlan): Uint8Array {
  return encodeSmf([[...conductorEvents(plan), { at: toPpq(plan.leadTicks + plan.durationTicks), type: "end" }]]);
}
