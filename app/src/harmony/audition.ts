// Ascolto senza scrivere: un insieme temporaneo di altezze che suona intero a ogni cambio e non sopravvive a nulla di ciò che lo rende insicuro.
export type ClearReason = "panel-closed" | "insert-mode" | "track-changed" | "document-changed" | "audio-unavailable" | "panic";
export interface AuditionSink { sound(midis: number[]): void; release(): void }

/**
 * L'insieme non tocca mai il brano, il cursore o la cronologia: vive qui e basta. Un guasto del suono (errore del dispositivo) lo svuota
 * e tenta comunque di tacere le voci; nessuna eccezione esce, perché chi chiama è un gestore di clic.
 */
export function createAudition(sink: AuditionSink) {
  let set: number[] = [];
  const silence = () => { try { sink.release(); } catch { /* il dispositivo non risponde: l'insieme si svuota lo stesso */ } };
  return {
    /** Aggiunge l'altezza o la toglie, poi suona tutto l'insieme; un insieme vuoto non suona e tace. */
    toggle(midi: number): number[] {
      set = set.includes(midi) ? set.filter(m => m !== midi) : [...set, midi];
      if (!set.length) { silence(); return []; }
      try { sink.sound([...set]); } catch { set = []; silence(); }
      return [...set];
    },
    /** Tace ogni voce subito e tiene l'insieme. */
    release() { silence(); },
    /** Tace ogni voce e svuota l'insieme, anche se era già vuoto: una voce rimasta accesa si tace sempre. */
    clear(_reason: ClearReason) { set = []; silence(); },
    get set(): readonly number[] { return [...set]; },
  };
}
