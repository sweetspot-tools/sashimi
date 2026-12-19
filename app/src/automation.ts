// Le corsie di automazione musicale (Spec 006): per ora il tempo, a gradini. Nessun DOM qui.
// Una corsia chiusa mostra solo il riassunto; aperta mostra i tratti e si modifica sulla battuta (`Bar.tempo`).

export interface Segment { fromBar: number; toBar: number; bpm: number }

/** I limiti del comando "Velocità": la corsia scrive lo stesso dato e non esce da qui. */
export const MIN_BPM = 20, MAX_BPM = 400;
const START = 120;
const valid = (t: unknown): t is number => typeof t === "number" && Number.isFinite(t) && t > 0;

/**
 * I tratti a tempo costante, uno dopo l'altro e senza buchi. Si parte da `fallback` finché una battuta non dà il suo;
 * una battuta che ripete il tempo in corso non apre un tratto nuovo.
 */
export function tempoSegments(bars: { tempo?: number }[], fallback = START): Segment[] {
  const out: Segment[] = [];
  let bpm = fallback;
  bars.forEach((b, i) => {
    const next = valid(b.tempo) ? b.tempo : bpm;
    if (!out.length || next !== bpm) out.push({ fromBar: i, toBar: i, bpm: next });
    else out[out.length - 1].toBar = i;
    bpm = next;
  });
  return out;
}

export const segmentText = (s: Segment): string => `♩ = ${s.bpm}`;

/** Il testo breve che resta a corsia chiusa: un valore, o da quale a quale tempo si va. */
export function laneSummary(segs: Segment[]): string {
  if (!segs.length) return "";
  const lo = Math.min(...segs.map(s => s.bpm)), hi = Math.max(...segs.map(s => s.bpm));
  return lo === hi ? `♩ = ${lo}` : `♩ = ${lo}–${hi}`;
}

/** Scrive il tempo da una battuta in poi: intero, nei limiti. Dice se qualcosa è cambiato. */
export function setTempo(bars: { tempo?: number }[], bar: number, bpm: number): boolean {
  if (!Number.isInteger(bar) || bar < 0 || bar >= bars.length || !Number.isFinite(bpm)) return false;
  const next = Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(bpm)));
  if (bars[bar].tempo === next) return false;
  const seg = tempoSegments(bars).find(x => x.fromBar <= bar && bar <= x.toBar);
  bars[bar].tempo = next;
  // le battute del tratto che ripetevano il tempo di prima lo ripeterebbero ancora: si tolgono, perché il tratto cambi tutto insieme
  for (let i = bar + 1; seg && i <= seg.toBar; i++) delete bars[i].tempo;
  return true;
}

/** Apre la corsia se è chiusa, la chiude se è aperta. */
export const toggleOpen = (open: string[], id: string): string[] => (open.includes(id) ? open.filter(x => x !== id) : [...open, id]);
