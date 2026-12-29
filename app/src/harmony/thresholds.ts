// Soglie dell'analisi tonale. Si tarano sul corpus (corpus.ts), mai a occhio: ogni valore dice da quale caso viene.
// Valori misurati sul corpus con le tre soglie spente: "single-note" ha 1 evento (la confidenza grezza sarebbe 0.77), "two-note-vamp" ha 2 altezze
// (0.79), "chromatic-cluster" ha 12 altezze pari (0.32); il caso vero più debole, "a-blues-flat-five", dà 0.77 e il più corto ha 5 eventi.
// minEvents: sotto questo numero di note scritte non c'è un brano da leggere.
// minDistinctPcs: servono tre altezze diverse per dire una scala.
// reliable: confidenza minima del primo candidato perché ci sia una proposta; sta nel vuoto tra 0.32 e 0.77, scelta a metà, 0.55.
export const THRESHOLDS = { minEvents: 4, minDistinctPcs: 3, reliable: 0.55 };
