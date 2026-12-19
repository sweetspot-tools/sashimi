// Il modulo delle impostazioni di stampa e l'esportazione in PDF, senza DOM: l'anteprima legge i campi e passa i valori qui.
import { type PrintSettings, normalizePrint } from "./printing";

/** I campi del modulo come stanno nella pagina: testi e interruttori. */
export interface FormValues {
  paper: string; orientation: string;
  top: string; right: string; bottom: string; left: string;
  /** Percentuale. */ scale: string;
  title: boolean; artist: boolean; pageNumbers: boolean;
  scope: string; tracks: number[]; show: Record<number, string>;
}

export function formValues(s: PrintSettings): FormValues {
  return {
    paper: s.paper, orientation: s.orientation,
    top: String(s.margins.top), right: String(s.margins.right), bottom: String(s.margins.bottom), left: String(s.margins.left),
    scale: String(Math.round(s.scale * 100)),
    title: s.header.title, artist: s.header.artist, pageNumbers: s.header.pageNumbers,
    scope: typeof s.scope === "string" ? s.scope : "tracks", tracks: typeof s.scope === "string" ? [] : [...s.scope.tracks],
    show: { ...s.show },
  };
}

/** Un numero scritto a mano: vuoto o non numerico dà `undefined`, e allora resta il valore di prima. */
const num = (text: string): number | undefined => {
  if (!text.trim()) return undefined;
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
};

/** Le impostazioni che il modulo descrive. Ciò che non è un numero resta com'era in `prev`, ciò che è fuori misura si porta al limite. */
export function settingsFrom(v: FormValues, prev: PrintSettings): PrintSettings {
  const pct = num(v.scale), m = (text: string, old: number) => num(text) ?? old;
  return normalizePrint({
    paper: v.paper, orientation: v.orientation,
    margins: { top: m(v.top, prev.margins.top), right: m(v.right, prev.margins.right), bottom: m(v.bottom, prev.margins.bottom), left: m(v.left, prev.margins.left) },
    scale: pct === undefined ? prev.scale : pct / 100,
    header: { title: v.title, artist: v.artist, pageNumbers: v.pageNumbers },
    scope: v.scope === "tracks" ? { tracks: v.tracks } : v.scope,
    show: v.show,
  });
}

/** Il nome proposto per il file: il titolo senza ciò che un nome di file non può avere. */
export function pdfName(title: string): string {
  const clean = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  return `${clean || "Partitura"}.pdf`;
}

/** Quello che serve dal sistema: dove scrivere, i caratteri che le pagine usano e la scrittura vera. */
export interface PdfIo {
  choosePath(suggested: string): Promise<string | null>;
  fonts(): Promise<number[][]>;
  write(path: string, pages: string[], fonts: number[][]): Promise<void>;
}

/** Scrive le pagine in un PDF. Annullare la scelta del file non scrive nulla; un errore del programma nativo risale a chi chiama. */
export async function exportPages(pages: string[], title: string, io: PdfIo): Promise<"saved" | "cancelled"> {
  if (!pages.length) throw new Error("Nessuna pagina da esportare.");
  const path = await io.choosePath(pdfName(title));
  if (!path) return "cancelled";
  try {
    await io.write(path, pages, await io.fonts());
  } catch (e) {
    throw e instanceof Error ? e : new Error(String(e));
  }
  return "saved";
}
