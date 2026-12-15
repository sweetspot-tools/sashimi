// La vista di lavoro: l'Originale con sopra le alternative attive, e la compatibilità tra gruppi (Spec 004, Multiple experiment groups).
// Una sovrapposizione visiva non è un conflitto. Lo è toccare la stessa identità o fatti strutturali incompatibili, e allora non si sceglie un vincitore.
import type { Song } from "../model";
import { propagate } from "../sections";
import { apply } from "./changes";
import { projectFrozen } from "./freeze";
import type { BarId, Experiments, Group, TrackId } from "./types";

export class ViewError extends Error {}

export interface Touched {
  /** Celle toccate, come JSON di [battuta, traccia]. */
  cells: string[]; bars: BarId[]; tracks: TrackId[];
  /** Inserisce o cancella battute, o cambia un tempo in chiave: cambia la durata o la sincronia. */
  structural: boolean;
  /** Battute cancellate: toccano anche `bars`. */
  deleted: BarId[];
  /** Battute il cui tempo in chiave cambia: nessun'altra traccia può modificarne le celle senza concordare la durata. */
  reshaped: BarId[];
}

/** Che cosa l'alternativa tocca, per identità. Un'alternativa sconosciuta non tocca nulla. */
export function touchedIds(g: Group, altId: string): Touched {
  const t: Touched = { cells: [], bars: [], tracks: [], structural: false, deleted: [], reshaped: [] };
  const add = <T>(list: T[], x: T) => { if (!list.includes(x)) list.push(x); };
  for (const o of g.alternatives.find(a => a.id === altId)?.changes ?? []) {
    switch (o.op) {
      case "cell": add(t.cells, JSON.stringify([o.bar, o.track])); break;
      case "barProps": add(t.bars, o.bar); if ("ts" in o.patch) { t.structural = true; add(t.reshaped, o.bar); } break;
      case "trackProps": add(t.tracks, o.track); break;
      case "insertBar": t.structural = true; break;
      case "deleteBar": t.structural = true; add(t.deleted, o.bar); add(t.bars, o.bar); break;
    }
  }
  return t;
}

const meets = (a: string[], b: string[]) => a.some(x => b.includes(x));
const barOf = (cell: string) => (JSON.parse(cell) as string[])[0];

/** Perché due alternative attive non possono stare insieme, o null se si combinano. */
function clash(ga: Group, a: string, gb: Group, b: string): string | null {
  const x = touchedIds(ga, a), y = touchedIds(gb, b);
  if (meets(x.cells, y.cells)) return "modificano la stessa cella";
  if (meets(x.bars, y.bars)) return "modificano la stessa battuta";
  if (meets(x.tracks, y.tracks)) return "modificano la stessa traccia";
  for (const [p, q] of [[x, y], [y, x]]) if (p.cells.some(c => q.reshaped.includes(barOf(c)) || q.deleted.includes(barOf(c)))) return "una modifica una battuta che l'altro cambia di durata o cancella";
  if (x.structural && y.structural && meets(ga.base.bars.map(bar => bar.id!), gb.base.bars.map(bar => bar.id!))) return "cambiano la struttura delle stesse battute";
  return null;
}

/** I gruppi con un'alternativa attiva, nell'ordine del documento. */
const actives = (exp: Experiments) => exp.groups.flatMap(g => (g.active === "original" || !g.alternatives.some(a => a.id === g.active) ? [] : [{ g, alt: g.active }]));

/** Gruppo → alternativa attiva (o "original"): la combinazione che il documento conserva. */
export const activeCombination = (exp: Experiments): Record<string, string> => Object.fromEntries(exp.groups.map(g => [g.id, g.active]));

/** Con quali gruppi attivi andrebbe in conflitto attivare questa alternativa. Solo lettura: la scelta di chi tenere è dell'utente. */
export function conflicts(_original: Song, exp: Experiments, activate: { groupId: string; altId: string }): { groupId: string; why: string }[] {
  const mine = exp.groups.find(g => g.id === activate.groupId);
  if (!mine || activate.altId === "original") return [];
  const out: { groupId: string; why: string }[] = [];
  for (const { g, alt } of actives(exp)) {
    if (g.id === mine.id) continue;
    const why = clash(g, alt, mine, activate.altId);
    if (why) out.push({ groupId: g.id, why });
  }
  return out;
}

/**
 * L'Originale di adesso con sopra le modifiche di ogni alternativa attiva. Le celle che un'alternativa non tocca seguono l'Originale,
 * quelle che tocca restano come lei le ha. Senza alternative attive è l'Originale stesso, non una copia.
 * Se due attive non sono compatibili lancia: il chiamante deve aver chiesto quale tenere.
 */
export function workingView(original: Song, exp: Experiments): Song {
  const on = actives(exp);
  if (!on.length) return original;
  for (let i = 0; i < on.length; i++) for (let j = i + 1; j < on.length; j++) {
    const why = clash(on[i].g, on[i].alt, on[j].g, on[j].alt);
    if (why) throw new ViewError(`i gruppi «${on[i].g.name}» e «${on[j].g.name}» non possono essere attivi insieme: ${why}`);
  }
  let song = original;
  for (const { g, alt } of on) {
    const before = song, chosen = g.alternatives.find(a => a.id === alt)!;
    song = projectFrozen(apply(before, chosen.changes, true), chosen);
    // come nella modifica ordinaria, ciò che cambia in una sezione collegata si vede in tutte le sue occorrenze
    if (before.bars.some(b => b.link)) {
      const first = touchedIds(g, alt), at = [...first.bars, ...first.cells.map(c => (JSON.parse(c) as string[])[0])].map(id => song.bars.findIndex(b => b.id === id)).filter(i => i >= 0);
      propagate(song, before, song, [{ bar: at.length ? Math.min(...at) : 0 }]);
    }
  }
  return song;
}
