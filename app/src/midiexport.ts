// Dal comando al file: rapporto delle perdite, conferma se serve, scelta del percorso e scrittura che non rovina il file di prima.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { type ExportOptions, type ExportReport, analyzeExport, analyzeTempoMap, exportMidi } from "./exportmidi";
import { compilePlay, fill } from "./perfplan";
import { exportTempoMap } from "./tempomap";
import type { Song } from "./model";
import { t } from "./i18n";

export interface MidiIo {
  choosePath(suggested: string): Promise<string | null>;
  write(path: string, bytes: Uint8Array): Promise<void>;
}
export const nativeMidiIo: MidiIo = {
  choosePath: suggested => invoke<string | null>("choose_midi_path", { suggested }),
  write: (path, bytes) => invoke("export_file", { path, bytes: Array.from(bytes) }),
};

export interface ExportDeps {
  /** `null` fuori dall'applicazione: il file non si può scrivere. */
  io: MidiIo | null;
  /** Mostra il rapporto quando ci sono perdite sostanziali e dice se proseguire. */
  confirm(report: ExportReport): Promise<boolean>;
  /** L'avviso non modale nella riga di stato. */
  say(text: string): void;
  /** Il messaggio di chi non può esportare. */
  unavailable(text: string): void;
}
export type ExportResult = "done" | "cancelled" | "failed" | "unavailable";

const fileName = (title: string, suffix: string) => `${title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim() || "Senza titolo"}${suffix}.mid`;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * L'esportazione completa o di un tratto (`kind` "midi") o la sola mappa dei tempi ("tempoMap").
 * Un errore in qualunque punto lascia il file di prima dov'era e si dice nella riga di stato.
 */
export async function runExport(kind: "midi" | "tempoMap", song: Song, opts: ExportOptions, deps: ExportDeps): Promise<ExportResult> {
  if (!deps.io) { deps.unavailable(t("export.browserOnly")); return "unavailable"; }
  try {
    const report = kind === "midi" ? analyzeExport(song, opts) : analyzeTempoMap(song, opts);
    if (report.materialCount > 0 && !(await deps.confirm(report))) return "cancelled";
    const path = await deps.io.choosePath(fileName(song.title, kind === "midi" ? "" : " tempi"));
    if (path === null) return "cancelled";
    const bytes = kind === "midi" ? exportMidi(song, opts).bytes : exportTempoMap(compilePlay(song));
    await deps.io.write(path, bytes);
    const notes = [...(kind === "tempoMap" ? [t("export.conductorOnly")] : []), ...report.items.filter(i => !i.material).map(i => i.text)].join(". ");
    deps.say(notes ? fill(t("export.doneNotes"), { path, notes }) : fill(t("export.done"), { path }));
    return "done";
  } catch (e) {
    deps.say(fill(t("export.failed"), { error: message(e) }));
    return "failed";
  }
}

export const canExport = () => isTauri();
