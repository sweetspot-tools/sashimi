/** Il risultato dell'ultimo calcolo, finché la chiave non cambia. Una sola voce: serve a non rifare l'analisi a ogni attacco della riproduzione. */
export function lastResult<K extends readonly unknown[], V>(make: (...k: K) => V): { (reuse: boolean, ...k: K): V; reset(): void } {
  let key: K | null = null, value: V;
  const f = (reuse: boolean, ...k: K): V => {
    if (reuse && key && key.length === k.length && key.every((x, i) => Object.is(x, k[i]))) return value;
    value = make(...k);
    key = k;
    return value;
  };
  f.reset = () => { key = null; };
  return f;
}
