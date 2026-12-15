// Tempo musicale esatto: ogni durata e posizione è una frazione di semibreve, senza risoluzione fissa.

export interface Rat { readonly n: number; readonly d: number }
export interface Length { d: 1 | 2 | 4 | 8 | 16 | 32 | 64; dots?: number; tup?: [number, number] }

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : Math.abs(a));

/** Frazione ridotta con denominatore positivo. */
export function rat(n: number, d = 1): Rat {
  if (!d) throw new RangeError("denominator must not be zero");
  const g = gcd(n, d) || 1, s = d < 0 ? -1 : 1;
  return { n: (s * n) / g, d: (s * d) / g };
}
export const ZERO: Rat = rat(0);
export const add = (a: Rat, b: Rat) => rat(a.n * b.d + b.n * a.d, a.d * b.d);
export const sub = (a: Rat, b: Rat) => rat(a.n * b.d - b.n * a.d, a.d * b.d);
export const mul = (a: Rat, b: Rat) => rat(a.n * b.n, a.d * b.d);
export const cmp = (a: Rat, b: Rat): -1 | 0 | 1 => { const x = a.n * b.d - b.n * a.d; return x < 0 ? -1 : x > 0 ? 1 : 0; };
export const eq = (a: Rat, b: Rat) => cmp(a, b) === 0;
export const ratKey = (a: Rat) => `${a.n}/${a.d}`;

/** Durata scritta: valore base, punti e gruppo irregolare `[eseguite, nel tempo di]`. */
export function lengthOf(l: Length): Rat {
  const dots = l.dots ?? 0, [play, inTime] = l.tup ?? [1, 1];
  // 1/d * (2 - 1/2^dots) * inTime/play
  return rat((2 ** (dots + 1) - 1) * inTime, l.d * 2 ** dots * play);
}
