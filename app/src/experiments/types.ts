// Modello degli esperimenti (Spec 004). Tutto è dato semplice e serializzabile: lo stesso schema passerà al nucleo Rust.
import type { Beat, Bar } from "../model";

export type BarId = string;
export type TrackId = string;

export interface Scope {
  kind: "range" | "tracks-range" | "measures" | "segment" | "section" | "arrangement" | "song";
  fromBar: BarId; toBar: BarId; fromTick?: number; toTick?: number; tracks: TrackId[] | "all";
}

/** Una modifica semantica: cita battute e tracce per identità, mai per posizione. */
export type Op =
  | { op: "cell"; bar: BarId; track: TrackId; cell: Beat[][] }
  | { op: "barProps"; bar: BarId; patch: Record<string, unknown> } // un valore null cancella il campo
  | { op: "trackProps"; track: TrackId; patch: Record<string, unknown> }
  | { op: "insertBar"; after: BarId | null; bar: Bar; cells: Record<TrackId, Beat[][]> }
  | { op: "deleteBar"; bar: BarId };
export type ChangeSet = Op[];

export interface FrozenState { bars: BarId[]; sections: string[] }

export interface Alternative {
  id: string; label: string; name?: string;
  source: string | "original"; baseRevision: string; changes: ChangeSet; frozen: FrozenState;
}

/** La fotografia dell'Originale a cui le modifiche del gruppo sono riferite. */
export interface BaseSnapshot {
  revision: string; bars: Bar[]; cells: Record<BarId, Record<TrackId, Beat[][]>>; trackOrder: TrackId[];
  /** Proprietà di ogni traccia (nome, corde, volume...) al momento della base: senza le celle, perché quelle sono in `cells`. */
  heads?: Record<TrackId, Record<string, unknown>>;
}

export interface Group {
  id: string; name: string; scope: Scope; base: BaseSnapshot; alternatives: Alternative[];
  active: string | "original"; olderOriginal?: boolean;
  /** Quante etichette il gruppo ha già dato: una etichetta di un'alternativa tolta non si riassegna. */
  issued?: number;
}
export interface Experiments { groups: Group[] }

/** La traccia di una alternativa consolidata: il gruppo chiuso resta intero, perché la cronologia delle revisioni possa riaprirlo. */
export interface RevisionRecord { name: string; groupId: string; altId: string; label: string; closedGroup: Group; author: string; at: number }
