// La riga di stato sopra il trasporto e lo stato delle uscite (Spec 006). Funzioni pure: main.ts le chiama a ogni ridisegno.
import { t } from "./i18n";

const fill = (text: string, v: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? String(v[k]) : m));

export interface StatusInput {
  track: string; section: string; bar: number; bars: number; beat: number; beats: number; voice: number;
  string?: number; stringName?: string; fret?: number; noteName?: string; selection: number;
}
/** Il testo che dice quale voce è attiva: main.ts lo sostituisce con i pulsanti delle voci, che stanno nello stesso punto. */
export const statusPass = (pass: number, of: number) => fill(t("play.pass"), { pass, of });
export const statusVoice = (n: number) => fill(t("status.voiceN"), { n });
export type StatusKind = "track" | "section" | "bar" | "beat" | "voice" | "string" | "note" | "selection";
/** Come `statusParts`, ma ogni parte dice che cos'è: così main.ts sa quale sostituire con i pulsanti delle voci, anche se un nome di traccia somiglia a "Voce 1". */
export function statusKinds(i: StatusInput): { kind: StatusKind; text: string }[] {
  const beats = Math.max(i.beats, i.beat);
  return ([
    { kind: "track", text: i.track },
    { kind: "section", text: i.section },
    { kind: "bar", text: fill(t("status.bar"), { bar: i.bar, bars: i.bars }) },
    { kind: "beat", text: i.beat > 0 && i.beats > 0 ? fill(t("status.beat"), { beat: i.beat, beats }) : "" },
    { kind: "voice", text: statusVoice(i.voice) },
    { kind: "string", text: i.string === undefined ? "" : fill(t("status.stringN"), { n: i.string, name: i.stringName ?? "" }) },
    { kind: "note", text: i.noteName === undefined ? "" : i.fret === undefined ? i.noteName : fill(t("status.fretNote"), { fret: i.fret, name: i.noteName }) },
    { kind: "selection", text: i.selection > 0 ? fill(t("status.selected"), { n: i.selection }) : "" },
  ] as { kind: StatusKind; text: string }[]).filter(p => p.text);
}
/** Le parti della riga di stato, nell'ordine: traccia, sezione, battuta, movimento, voce, corda, nota, selezione. Le parti vuote mancano. */
export const statusParts = (i: StatusInput): string[] => statusKinds(i).map(p => p.text);

export type OutputState = { audio: "ready" | "starting" | "error"; midi: "none" | "ready" | "error"; external: "off" | "connected" | "lost" };
/** Lo stato delle uscite in una riga: prima ciò che non va, poi ciò che funziona. Senza MIDI e con la linea esterna spenta, queste due non compaiono. */
export function outputLabel(o: OutputState): string {
  const parts: { text: string; bad: boolean }[] = [
    { text: t(`output.audio.${o.audio}`), bad: o.audio === "error" },
    ...(o.midi === "none" ? [] : [{ text: t(`output.midi.${o.midi}`), bad: o.midi === "error" }]),
    ...(o.external === "off" ? [] : [{ text: t(`output.external.${o.external}`), bad: o.external === "lost" }]),
  ];
  return [...parts.filter(p => p.bad), ...parts.filter(p => !p.bad)].map(p => p.text).join(" · ");
}
