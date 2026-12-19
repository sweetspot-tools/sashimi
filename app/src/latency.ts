// La latenza delle uscite: quanto passa tra il comando e il suono che si sente. I profili stanno solo su questa macchina, mai nella composizione.
export interface Destination { id: string; latencyMs: number; calibrated: boolean }

/** Il margine con cui si avvia la riproduzione, prima il valore fisso del lettore. */
export const LEAD_S = 0.015;
/** Oltre mezzo secondo una misura è un errore, non una latenza. */
const MAX_MS = 500;

const KEY = "sashimi.latency";
const ms = (x: number) => (Number.isFinite(x) && x > 0 ? x : 0);

/** Quando mandare il suono a ogni uscita perché si senta insieme alle altre: le più veloci aspettano la più lenta. */
export function compensate(dests: Destination[], at: number): Map<string, number> {
  const slowest = Math.max(0, ...dests.map(d => ms(d.latencyMs)));
  return new Map(dests.map(d => [d.id, at + (slowest - ms(d.latencyMs)) / 1000]));
}

/** Dal comando al suono più tardivo: è il riferimento unico di cursore e metronomo. */
export const secondsToAudible = (dests: Destination[]): number => Math.min(MAX_MS, Math.max(0, ...dests.map(d => ms(d.latencyMs)))) / 1000;

export type Profiles = Record<string, { latencyMs: number; calibrated: true }>;

export function loadProfiles(): Profiles {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, { latencyMs?: unknown }> | null;
    const out: Profiles = {};
    if (!raw || typeof raw !== "object") return out;
    for (const id of Object.keys(raw)) {
      const v = raw[id]?.latencyMs;
      if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= MAX_MS) out[id] = { latencyMs: v, calibrated: true };
    }
    return out;
  } catch { return {}; }
}

/** Salva la misura di un'uscita. Un valore impossibile non si memorizza. */
export function saveProfile(id: string, latencyMs: number) {
  if (!Number.isFinite(latencyMs) || latencyMs < 0 || latencyMs > MAX_MS) return;
  try { localStorage.setItem(KEY, JSON.stringify({ ...loadProfiles(), [id]: { latencyMs, calibrated: true } })); } catch { /* archivio chiuso: la misura vale per questa volta */ }
}

/** Le uscite in uso con la loro latenza misurata, o zero e "non calibrata" se non è mai stata misurata. */
export function destinationsOf(ids: string[]): Destination[] {
  const p = loadProfiles();
  return ids.map(id => Object.hasOwn(p, id) ? { id, ...p[id] } : { id, latencyMs: 0, calibrated: false });
}
