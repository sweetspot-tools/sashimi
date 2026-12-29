// Soglie dell'analisi tonale. Si tarano sul corpus (corpus.ts), mai a occhio: ogni valore dice da quale caso viene.
// Valori misurati sul corpus con le tre soglie spente: "single-note" ha 1 evento (la confidenza grezza sarebbe 0.77), "two-note-vamp" ha 2 altezze
// (0.79), "chromatic-cluster" ha 12 altezze pari (0.32); il caso vero più debole, "a-blues-flat-five", dà 0.77 e il più corto ha 5 eventi.
// minEvents: sotto questo numero di note scritte non c'è un brano da leggere.
// minDistinctPcs: servono tre altezze diverse per dire una scala.
// reliable: confidenza minima del primo candidato perché ci sia una proposta; sta nel vuoto tra 0.32 e 0.77, scelta a metà, 0.55.
// minRegionBars: una regione tonale dura almeno quattro battute; "a change shorter than the minimum region length" in segment.test.ts ne ha due.
// boundaryPenalty: quanto deve guadagnare in confidenza (battute per confidenza) una divisione per valere un confine; vedi segment.test.ts per i due casi che la incorniciano.
// conflictMass: quanto peso in più fuori dalla scala dell'autore, rispetto alla lettura migliore, perché il materiale sia in conflitto.
// Misurato: il brano dimostrativo nella sua armatura dà 0.003, Do maggiore sotto un bemolle in chiave dà 0.05; la soglia sta a 0.03.
// boundaryPenalty misurato: Do poi Sol dà un guadagno di 1.0, un solo fa diesis in Do maggiore circa 0; la penale sta a 0.5.
// maxRegionBars: tetto alla ricerca dei confini, solo per il costo: la ricerca è quadratica e 200 battute a sei tracce senza tetto hanno impiegato 13 s;
// le regioni vicine con la stessa lettura si riuniscono dopo, quindi un passaggio lungo e fermo resta una regione sola.
export const THRESHOLDS = { minEvents: 4, minDistinctPcs: 3, reliable: 0.55, minRegionBars: 4, boundaryPenalty: 0.5, conflictMass: 0.03, maxRegionBars: 32 };
