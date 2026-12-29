// Geometria e stato del pannello guida: personale, nelle preferenze, mai nel brano. Funzioni pure, provate senza finestra.
export interface GuideState { open: boolean; x: number; y: number; w: number; h: number; view: "fretboard" | "keyboard"; mode: "insert" | "audition"; chord: boolean }
export const MIN_W = 320, MIN_H = 140, MAX_SIZE = 4000, GRAB_W = 48, GRAB_H = 32, STEP = 16, BIG_STEP = 64;
export const GUIDE_DEFAULT: GuideState = { open: false, x: 120, y: 140, w: 760, h: 340, view: "fretboard", mode: "insert", chord: false };

const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : d);
const between = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * Tiene la maniglia in vista: almeno 48 px di larghezza dell'intestazione dentro la finestra a sinistra e a destra, e l'intestazione dentro
 * dall'alto in basso. La dimensione sta fra il minimo e la finestra. Numeri non finiti tornano al valore di partenza.
 */
export function clampGeometry(g: GuideState, viewport: { w: number; h: number }): GuideState {
  const w = between(num(g.w, GUIDE_DEFAULT.w), MIN_W, Math.max(MIN_W, viewport.w));
  const h = between(num(g.h, GUIDE_DEFAULT.h), MIN_H, Math.max(MIN_H, viewport.h));
  const x = between(num(g.x, GUIDE_DEFAULT.x), -w + GRAB_W, Math.max(-w + GRAB_W, viewport.w - GRAB_W));
  const y = between(num(g.y, GUIDE_DEFAULT.y), 0, Math.max(0, viewport.h - GRAB_H));
  return { ...g, x, y, w, h };
}

/** L'ordine con cui il Tab percorre il manico: dalla corda più grave (indice più alto) alla più acuta, dal capotasto all'ultimo tasto. */
export function tabOrder(strings: number, frets: number): [s: number, f: number][] {
  const out: [number, number][] = [];
  for (let s = strings - 1; s >= 0; s--) for (let f = 0; f <= frets; f++) out.push([s, f]);
  return out;
}

/** Un passo da tastiera: le frecce spostano (o ridimensionano dall'angolo in basso a destra), Maiusc fa passi grandi. */
export function nudge(g: GuideState, what: "move" | "resize", key: string, big: boolean, viewport: { w: number; h: number }): GuideState {
  const d = big ? BIG_STEP : STEP, dx = key === "ArrowRight" ? d : key === "ArrowLeft" ? -d : 0, dy = key === "ArrowDown" ? d : key === "ArrowUp" ? -d : 0;
  if (!dx && !dy) return g;
  return clampGeometry(what === "move" ? { ...g, x: g.x + dx, y: g.y + dy } : { ...g, w: g.w + dx, h: g.h + dy }, viewport);
}

/** Ciò che si legge dal disco: campi sconosciuti scartati, numeri fuori misura riportati a una misura sensata. */
export function normalizeGuide(raw: unknown): GuideState {
  const r = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}, d = GUIDE_DEFAULT;
  return {
    open: r.open === true, chord: r.chord === true,
    x: between(num(r.x, d.x), -MAX_SIZE, 2 * MAX_SIZE), y: between(num(r.y, d.y), -MAX_SIZE, 2 * MAX_SIZE),
    w: between(num(r.w, d.w), MIN_W, MAX_SIZE), h: between(num(r.h, d.h), MIN_H, MAX_SIZE),
    view: r.view === "keyboard" ? "keyboard" : d.view, mode: r.mode === "audition" ? "audition" : d.mode,
  };
}

/** Il vecchio pannello agganciato in basso (manico o tastiera) diventa il pannello fluttuante aperto; il piano roll resta agganciato. */
export function migrateDockedGuide(p: { panel: "none" | "instrument" | "keyboard" | "roll"; guide: GuideState }): void {
  if (p.panel !== "instrument" && p.panel !== "keyboard") return;
  p.guide = { ...p.guide, open: true, view: p.panel === "keyboard" ? "keyboard" : "fretboard" };
  p.panel = "none";
}
