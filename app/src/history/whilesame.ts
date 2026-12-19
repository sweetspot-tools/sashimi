// Una domanda che richiede tempo (un selettore di file) mentre l'utente può cambiare scheda: il risultato vale solo per il documento che l'ha chiesta.

/** Aspetta `get`; se nel frattempo davanti c'è un altro documento (`same()` rende un'altra cosa) non dà il risultato. */
export async function whileSame<T>(get: () => Promise<T>, same: () => unknown): Promise<{ ok: true; value: T } | { ok: false }> {
  const before = same();
  const value = await get();
  return same() === before ? { ok: true, value } : { ok: false };
}
