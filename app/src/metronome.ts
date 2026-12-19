// Il metronomo segue il raggruppamento del metro: un solo accento forte a inizio battuta, uno medio dove comincia un
// gruppo più lungo di un tempo, debole sul resto. Il conteggio iniziale è un numero di battute, anche zero.
import { Q, type Song, barTicks } from "./model";

export type Accent = "strong" | "medium" | "weak";
export type Click = { at: number; accent: Accent };

/**
 * Quanti tempi del denominatore stanno in ogni gruppo. I metri col denominatore minore di otto contano ogni tempo.
 * Con l'otto e oltre: terzine di tempi se il numeratore è multiplo di tre (composto), coppie se è pari,
 * altrimenti coppie e un tre finale (irregolare: 5/8 = 2+3, 7/8 = 2+2+3).
 */
export function meterGroups(ts: [number, number]): number[] {
  const [n, d] = ts;
  if (d < 8 || n < 2) return Array.from({ length: Math.max(1, n) }, () => 1);
  if (n % 3 === 0) return Array.from({ length: n / 3 }, () => 3);
  if (n % 2 === 0) return Array.from({ length: n / 2 }, () => 2);
  return [...Array.from({ length: (n - 3) / 2 }, () => 2), 3];
}

/**
 * I colpi di una battuta, in tick dall'inizio del suo contenuto. `lead` è il silenzio che manca in testa a una battuta
 * in levare: la griglia resta quella della misura intera, e i colpi cadono sugli ultimi tempi.
 */
export function clicksForBar(ts: [number, number], ticksInBar: number, lead = 0): Click[] {
  const step = (Q * 4) / ts[1], size = new Map<number, number>();
  let k = 0;
  for (const g of meterGroups(ts)) { size.set(k, g); k += g; }
  const out: Click[] = [];
  for (let i = 0; i < k; i++) {
    const at = i * step - lead;
    if (at < 0 || at >= ticksInBar) continue;
    out.push({ at, accent: i === 0 ? "strong" : (size.get(i) ?? 1) > 1 ? "medium" : "weak" });
  }
  return out;
}

/** Il metro che vale per il conteggio: quello scritto sulla battuta di partenza, anche se è un levare. */
const meterAt = (song: Song, startBar: number) => song.bars[startBar] ?? song.bars[0];

/** Quanto dura, in tick, un conteggio di `bars` battute. */
export function precountTicks(song: Song, bars: number, startBar: number): number {
  return Math.max(0, Math.floor(bars)) * barTicks(meterAt(song, startBar));
}

/** I colpi del conteggio iniziale: `bars` battute intere del metro scritto, mai una battuta falsa in più per un levare. */
export function precountBars(song: Song, bars: number, startBar: number): Click[] {
  const n = Math.max(0, Math.floor(bars)), bar = meterAt(song, startBar), len = barTicks(bar), out: Click[] = [];
  for (let i = 0; i < n; i++) for (const c of clicksForBar(bar.ts, len)) out.push({ at: i * len + c.at, accent: c.accent });
  return out;
}
