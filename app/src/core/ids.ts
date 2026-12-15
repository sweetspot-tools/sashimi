// Identità stabili: contatore deterministico, così due esecuzioni identiche danno gli stessi id.
export type Id = string & { readonly __id: unique symbol };

export function makeIdGen(prefix: string): (kind: string) => Id {
  let n = 0;
  return kind => `${prefix}:${kind}${++n}` as Id;
}
