// Quando catturare uno stato di recupero: la regola è pura, il tempo lo dà chi chiama (millisecondi).
export const CAPTURE_INTERVAL_MS = 120_000;

/** Dalla prima modifica non salvata e dall'ultima cattura. */
export interface Tracker { changedSince: number | null; lastCapture: number | null; /** Il testo dell'ultima cattura: uno stato uguale non si cattura di nuovo. */ lastText?: string }
export const newTracker = (): Tracker => ({ changedSince: null, lastCapture: null });
/** Ricorda la prima modifica dall'ultima cattura. */
export function noteChange(t: Tracker, now: number) { t.changedSince ??= now; }
/** Dopo una cattura il lavoro cambiato ricomincia da zero. */
export function captured(t: Tracker, now: number) { t.lastCapture = now; t.changedSince = null; }

/**
 * Si cattura dopo due minuti di lavoro cambiato, e non due volte nello stesso intervallo.
 * Senza modifiche non si cattura nulla.
 */
export function shouldCapture(changedSince: number | null, lastCapture: number | null, now: number, intervalMs = CAPTURE_INTERVAL_MS): boolean {
  if (changedSince === null) return false;
  return now - changedSince >= intervalMs && (lastCapture === null || now - lastCapture >= intervalMs);
}
