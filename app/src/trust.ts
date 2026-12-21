/**
 * Quali adattatori si possono usare. Un adattatore che non passa viene disattivato da solo: nessun errore, nessun blocco all'avvio.
 * Le regole, nell'ordine in cui si controllano: lo schema dell'interscambio, la fiducia, poi lo stato sperimentale.
 */
export type TrustLevel = "official" | "signed" | "unsigned";

export interface AdapterInfo { id: string; trust: TrustLevel; experimental: boolean; schema: [number, number] }
export interface TrustEnv { developerMode: boolean; experimentalWriters: boolean; schema: number }
export type Usable = { ok: true } | { ok: false; reason: string };

export function adapterUsable(a: AdapterInfo, env: TrustEnv): Usable {
  const [lo, hi] = Array.isArray(a.schema) && a.schema.length === 2 ? a.schema : [NaN, NaN];
  if (!(lo <= env.schema && env.schema <= hi)) {
    const range = Number.isFinite(lo) && Number.isFinite(hi) ? `${lo}..=${hi}` : "sconosciuto";
    return { ok: false, reason: `L'adattatore ${a.id} usa lo schema ${range}, non il ${env.schema}: disattivato.` };
  }
  if (a.trust === "official") return { ok: true };
  if (a.trust === "signed") return a.experimental && !env.experimentalWriters ? { ok: false, reason: experimentalReason(a) } : { ok: true };
  // firmato male, non firmato o un valore che non si conosce: stesso trattamento
  if (!env.developerMode) return { ok: false, reason: `L'adattatore ${a.id} non è firmato: si usa solo in modalità sviluppatore.` };
  if (a.experimental && !env.experimentalWriters) return { ok: false, reason: experimentalReason(a) };
  return { ok: true };
}

const experimentalReason = (a: AdapterInfo) => `L'adattatore ${a.id} è sperimentale: si attiva dalle impostazioni avanzate.`;

/** Gli scrittori sperimentali non si vedono finché la preferenza avanzata non li accende. */
export const advancedVisible = (a: { experimental: boolean }, env: Pick<TrustEnv, "experimentalWriters">) => !a.experimental || env.experimentalWriters;
