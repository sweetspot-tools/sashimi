// Il recupero in corso: ogni quindici secondi controlla se il documento ha lavoro non salvato e, dopo due minuti, ne fa catturare uno stato.
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { OpaqueBlock } from "./opaque";
import { Tracker, captured, newTracker, noteChange, shouldCapture } from "./recovery";
import { serializeScore } from "./score";
import { exportSource } from "./experiments/exportSource";
import { st } from "./state";

export interface RecoveryIo {
  capture(key: string, current: string, opaque: OpaqueBlock[]): Promise<void>;
  saved(key: string): Promise<void>;
  closed(key: string): Promise<void>;
}
const tauriIo: RecoveryIo = {
  capture: (key, current, opaque) => invoke("recovery_capture", { key, current, opaque }),
  saved: key => invoke("recovery_saved", { key }),
  closed: key => invoke("recovery_closed", { key }),
};
const noIo: RecoveryIo = { capture: async () => {}, saved: async () => {}, closed: async () => {} };
const defaultIo = () => (isTauri() ? tauriIo : noIo);

let tracker: Tracker = newTracker();
const newUntitled = () => Math.random().toString(36).slice(2, 10);
let untitled = newUntitled();

/** Ciò che il recupero sa di un documento: da quando è cambiato, quando si è catturato, e come si chiama finché non ha un file. */
export interface RecoverySlice { tracker: Tracker; untitled: string }
export const takeRecovery = (): RecoverySlice => ({ tracker, untitled });
export const putRecovery = (r: RecoverySlice): void => { tracker = r.tracker; untitled = r.untitled; };
export const blankRecovery = (): RecoverySlice => ({ tracker: newTracker(), untitled: newUntitled() });

/** Chi è il documento per il recupero: l'identità se c'è, poi il percorso, altrimenti la sessione (un documento senza file). */
export function docKey(): string {
  const s = st.file?.source;
  return s?.identity ? `id:${s.identity}` : s?.path ? `path:${s.path}` : `untitled:${untitled}`;
}

/** Ciò che il file esterno del documento non tiene sta solo in memoria: finché c'è, il documento ha bisogno di recupero anche se è tutto salvato. */
let heldOnlyHere: () => boolean = () => false;
export const setHeldOnlyHere = (f: () => boolean): void => { heldOnlyHere = f; };

/** Un controllo: da chiamare a intervalli. Un errore di recupero non deve mai disturbare chi scrive. */
export async function tick(now: number, io: RecoveryIo = defaultIo()): Promise<void> {
  const mine = tracker; // se durante l'attesa si cambia scheda, la cattura va accreditata al documento che l'ha fatta
  if (!st.dirty && !heldOnlyHere()) { mine.changedSince = null; return; }
  noteChange(mine, now);
  if (!shouldCapture(mine.changedSince, mine.lastCapture, now)) return;
  try {
    const source = exportSource(); // il recupero riporta l'Originale: un'alternativa attiva non diventa mai il documento
    const text = serializeScore(source);
    // un documento già salvato che ha solo contenuto fuori dal file non cambia: lo stato catturato resta quello
    if (!st.dirty && text === mine.lastText) { mine.changedSince = null; return; }
    await io.capture(docKey(), text, source.opaque ?? []);
    mine.lastText = text;
    captured(mine, now);
  } catch (e) { console.warn("recupero automatico non riuscito", e); }
}

export const recovery = {
  reset() { tracker = newTracker(); },
  /** Cattura subito lo stato attuale, senza aspettare l'intervallo. */
  async captureNow(io: RecoveryIo = defaultIo()): Promise<boolean> {
    const mine = tracker;
    try { const source = exportSource(); await io.capture(docKey(), serializeScore(source), source.opaque ?? []); captured(mine, Date.now()); return true; } catch (e) { console.warn(e); return false; }
  },
  /** Scrive subito un testo dato, per esempio lo stato di prima di un'applicazione. Rende se è stato scritto; un errore non lancia. */
  async captureText(text: string, opaque: OpaqueBlock[], io: RecoveryIo = defaultIo()): Promise<boolean> {
    const mine = tracker;
    try { await io.capture(docKey(), text, opaque); captured(mine, Date.now()); return true; } catch (e) { console.warn(e); return false; }
  },
  /** Un salvataggio verificato: gli stati restano finché il documento non si chiude. */
  async saved(key: string, io: RecoveryIo = defaultIo()) { tracker.changedSince = null; try { await io.saved(key); } catch (e) { console.warn(e); } },
  /** Il documento si chiude, o è stato sostituito da un altro. */
  async closed(key: string, io: RecoveryIo = defaultIo()) { tracker = newTracker(); try { await io.closed(key); } catch (e) { console.warn(e); } },
};

export function startRecovery() {
  if (isTauri()) setInterval(() => void tick(Date.now()), 15_000);
}
