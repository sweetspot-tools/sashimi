// Modello della specifica 001: gruppi di struttura, sezioni globali, misure e contenuto.
import type { Id } from "./ids";
import type { Length, Rat } from "./rational";

export type { Id };
export type Result<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };
export interface ValidationProfile { strict: boolean }

export interface Note { id: Id; written: number; concert: number; string?: number; fret?: number; tie?: boolean }
export interface Beat { id: Id; len: Length; notes: Note[]; grace?: { notated: "before" | "on"; performed: Rat; fret?: number } }
export interface Voice { id: Id; beats: Beat[] }

export type MeasureKind = "ordinary" | "pickup" | "complement" | "partial" | "free";
export interface Measure {
  id: Id; ts: [number, number]; kind: MeasureKind;
  /** Durata eseguita dichiarata: solo per le misure parziali. */
  declared?: Rat;
  repeatStart?: boolean; repeatEnd?: number; ending?: number[]; terminal?: boolean;
}
/** Punto di sincronizzazione: stessa `syncId` in gruppi diversi significa lo stesso punto musicale. */
export interface Anchor { id: Id; syncId: string; measureId: Id; offset: Rat }
export interface Segment { measures: Measure[]; anchors: Anchor[] }
export interface SectionMarker { id: Id; offset: Rat; name: string }
export interface GlobalMarker { id: Id; name: string; position: { segment: Id; offset: Rat } }
/** Evento di tempo: indice del segmento globale, scostamento razionale dall'ancora iniziale, valore e transizione. `bpm` sono semiminime al minuto. */
export interface TempoEvent { id: Id; segment: number; offset: Rat; bpm: number; transition: { kind: "step" } | { kind: "ramp"; toBpm: number } }

export interface Track { id: Id; name: string }
export interface StructureGroup { id: Id; trackIds: Id[] }
export interface SectionDef {
  id: Id; name: string; state: "editable" | "frozen"; revision: number;
  provenance?: { sourceId: Id; sourceRevision: number };
  segments: Record<Id, Segment>;
  /** Contenuto per traccia, poi per misura. */
  content: Record<Id, Record<Id, Voice[]>>;
  markers: SectionMarker[];
}
export interface SectionInstance { id: Id; defId: Id; trackOverrides?: Record<Id, Record<Id, Voice[]>> }

export interface Score {
  id: Id; tracks: Track[]; groups: StructureGroup[]; sections: SectionDef[]; arrangement: SectionInstance[];
  tempo: TempoEvent[]; markers: GlobalMarker[]; profile: ValidationProfile; revision: number;
}
