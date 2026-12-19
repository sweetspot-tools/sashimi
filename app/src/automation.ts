// Le corsie di automazione musicale (Spec 006): per ora il tempo, a gradini. Nessun DOM qui.
// Una corsia chiusa mostra solo il riassunto; aperta mostra i tratti e si modifica sulla battuta (`Bar.tempo`).

export interface TempoUnit { d: 1 | 2 | 4 | 8 | 16 | 32 | 64; dots?: 0 | 1 }
export interface Segment { fromBar: number; toBar: number; bpm: number; rampTo?: number; unit?: TempoUnit }
/** Quello che della battuta serve alla corsia: il tempo, la rampa verso un altro e l'unità in cui entrambi sono scritti. */
export interface TempoBar { tempo?: number; tempoRamp?: number; tempoUnit?: TempoUnit }

/** I limiti del comando "Velocità": la corsia scrive lo stesso dato e non esce da qui. */
export const MIN_BPM = 20, MAX_BPM = 400;
const START = 120;
const valid = (t: unknown): t is number => typeof t === "number" && Number.isFinite(t) && t > 0;
const isQuarter = (u?: TempoUnit) => (u?.d ?? 4) === 4 && !u?.dots;
/** Quante semiminime vale un battito dell'unità. */
const per = (u?: TempoUnit) => (4 / (u?.d ?? 4)) * (u?.dots === 1 ? 1.5 : 1);
const sameUnit = (a?: TempoUnit, b?: TempoUnit) => (a?.d ?? 4) === (b?.d ?? 4) && (a?.dots ?? 0) === (b?.dots ?? 0);
const round2 = (x: number) => Math.round(x * 100) / 100;

/**
 * I tratti a tempo costante, uno dopo l'altro e senza buchi. Si parte da `fallback` finché una battuta non dà il suo;
 * una battuta che ripete il tempo in corso non apre un tratto nuovo. Una battuta con rampa è un tratto a sé, che porta il suo punto d'arrivo:
 * quella dopo continua da lì. Come il lettore, una battuta con tempo o rampa propri legge i numeri nella propria unità (la semiminima se non ne ha),
 * una senza continua con l'unità di prima.
 */
export function tempoSegments(bars: TempoBar[], fallback = START): Segment[] {
  const out: Segment[] = [], starts: number[] = [];
  let q = fallback, unit: TempoUnit | undefined;
  bars.forEach((b, i) => {
    const hasTempo = valid(b.tempo), hasRamp = valid(b.tempoRamp);
    const u = hasTempo || hasRamp ? b.tempoUnit : unit;
    const startQ = hasTempo ? b.tempo! * per(b.tempoUnit) : q;
    const endQ = hasRamp ? b.tempoRamp! * per(u) : undefined;
    const ramp = endQ !== undefined && Math.abs(endQ - startQ) > 1e-9;
    const last = out[out.length - 1];
    if (last && !ramp && last.rampTo === undefined && sameUnit(last.unit, u) && Math.abs(starts[starts.length - 1] - startQ) < 1e-9) last.toBar = i;
    else {
      out.push({ fromBar: i, toBar: i, bpm: hasTempo ? b.tempo! : round2(startQ / per(u)), ...(ramp ? { rampTo: b.tempoRamp! } : {}), ...(isQuarter(u) ? {} : { unit: { d: u!.d, ...(u!.dots === 1 ? { dots: 1 as const } : {}) } }) });
      starts.push(startQ);
    }
    q = ramp ? endQ! : startQ; unit = u;
  });
  return out;
}

/** Il segno che sta al posto della semiminima nel testo del tempo. */
export function unitGlyph(u?: TempoUnit): string {
  const g = { 1: "𝅝", 2: "𝅗𝅥", 4: "♩", 8: "♪", 16: "𝅘𝅥𝅯", 32: "𝅘𝅥𝅰", 64: "𝅘𝅥𝅱" }[u?.d ?? 4];
  return `${g}${u?.dots === 1 ? "." : ""}`;
}

export const segmentText = (s: Segment): string => `${unitGlyph(s.unit)} = ${+s.bpm.toFixed(2)}${s.rampTo !== undefined ? ` → ${+s.rampTo.toFixed(2)}` : ""}`;

/** Il testo breve che resta a corsia chiusa: un valore, o da quale a quale tempo si va. Con unità diverse si parla in semiminime. */
export function laneSummary(segs: Segment[]): string {
  if (!segs.length) return "";
  const mixed = segs.some(s => !sameUnit(s.unit, segs[0].unit));
  const all = segs.flatMap(s => [s.bpm, ...(s.rampTo !== undefined ? [s.rampTo] : [])].map(v => (mixed ? round2(v * per(s.unit)) : v)));
  const lo = Math.min(...all), hi = Math.max(...all), g = unitGlyph(mixed ? undefined : segs[0].unit);
  return lo === hi ? `${g} = ${lo}` : `${g} = ${lo}–${hi}`;
}

/** Scrive il tempo da una battuta in poi: intero, nei limiti. Dice se qualcosa è cambiato. */
export function setTempo(bars: TempoBar[], bar: number, bpm: number): boolean {
  if (!Number.isInteger(bar) || bar < 0 || bar >= bars.length || !Number.isFinite(bpm)) return false;
  const next = Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(bpm)));
  if (bars[bar].tempo === next) return false;
  const seg = tempoSegments(bars).find(x => x.fromBar <= bar && bar <= x.toBar);
  bars[bar].tempo = next;
  // una battuta con il suo tempo lo legge nella sua unità: quella del tratto va scritta, o il lettore la prenderebbe per semiminime
  if (seg?.unit && !bars[bar].tempoUnit) bars[bar].tempoUnit = { ...seg.unit };
  // le battute del tratto che ripetevano il tempo di prima lo ripeterebbero ancora: si tolgono, perché il tratto cambi tutto insieme
  for (let i = bar + 1; seg && i <= seg.toBar; i++) { delete bars[i].tempo; delete bars[i].tempoUnit; }
  return true;
}

/** Apre la corsia se è chiusa, la chiude se è aperta. */
export const toggleOpen = (open: string[], id: string): string[] => (open.includes(id) ? open.filter(x => x !== id) : [...open, id]);
