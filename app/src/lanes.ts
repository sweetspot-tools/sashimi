// Le corsie del multitraccia scritto (Spec 006, prototipo): un gruppo, una corsia. Ogni gruppo ha le sue stanghette;
// le corsie si allineano solo nei punti di sincronia e altrove non si fingono corrispondenze. Le larghezze sono in quarti.
import type { Group, SyncAnchor } from "./model";

export interface Lane { group: string; tracks: number[]; collapsed: boolean; cells: { from: number; to: number; x0: number; x1: number }[] }

/** Quarti in una battuta della misura data. */
const quarters = (ts: [number, number]) => (ts[0] * 4) / ts[1];

/**
 * Dispone le corsie: una battuta è larga quanto i suoi quarti, e ai punti di sincronia tutte le corsie ripartono dallo stesso x.
 * La corsia che arriva prima aspetta con un vuoto: le sue battute non si stirano mai. Un punto che non nomina ogni gruppo,
 * che torna indietro o che esce dal gruppo non vale e si salta.
 */
export function alignLanes(groups: Group[], anchors: SyncAnchor[]): Lane[] {
  return layout(groups, anchors).lanes;
}
/** Dove cadono i punti di sincronia che valgono, in quarti: la riga con cui li si disegna attraverso tutte le corsie. */
export const anchorXs = (groups: Group[], anchors: SyncAnchor[]): number[] => layout(groups, anchors).xs;

function layout(groups: Group[], anchors: SyncAnchor[]): { lanes: Lane[]; xs: number[] } {
  let prev = groups.map(() => 0);
  const bounds: number[][] = [prev];
  for (const a of anchors) {
    const at = groups.map(g => a.at[g.id]);
    if (at.some((v, k) => !Number.isInteger(v) || v < prev[k] || v > groups[k].bars)) continue;
    bounds.push(at); prev = at;
  }
  bounds.push(groups.map(g => g.bars));
  const lanes: Lane[] = groups.map(g => ({ group: g.id, tracks: [...(g.tracks ?? [])], collapsed: false, cells: [] }));
  let x = 0;
  const xs: number[] = [];
  for (let s = 0; s + 1 < bounds.length; s++) {
    if (s > 0) xs.push(x);
    let longest = 0;
    groups.forEach((g, k) => {
      const w = quarters(g.ts);
      let at = x;
      for (let i = bounds[s][k]; i < bounds[s + 1][k]; i++) { lanes[k].cells.push({ from: i, to: i, x0: at, x1: at + w }); at += w; }
      longest = Math.max(longest, at - x);
    });
    x += longest;
  }
  return { lanes, xs };
}

/** Apre o chiude una corsia: le battute restano, e con esse l'estensione. */
export const toggleLane = (lanes: Lane[], group: string): Lane[] => lanes.map(l => (l.group === group ? { ...l, collapsed: !l.collapsed } : l));
/** Chiude le corsie dei gruppi dati (quelli ricordati nelle preferenze) e apre le altre. */
export const withCollapsed = (lanes: Lane[], collapsed: string[]): Lane[] => lanes.map(l => ({ ...l, collapsed: collapsed.includes(l.group) }));
/** Da dove a dove arriva la corsia, aperta o chiusa. */
export const laneSpan = (lane: Lane): { x0: number; x1: number } => (lane.cells.length ? { x0: lane.cells[0].x0, x1: lane.cells[lane.cells.length - 1].x1 } : { x0: 0, x1: 0 });
/** La larghezza che serve a tutte le corsie. */
export const laneWidth = (lanes: Lane[]): number => Math.max(0, ...lanes.map(l => laneSpan(l).x1));

/** Dove cadono sulla corsia i tratti dati (da battuta a battuta, estremi compresi): dal inizio della prima battuta alla fine dell'ultima che la corsia ha. */
export function spanOnLane<T extends { from: number; to: number }>(lane: Lane, items: readonly T[]): (T & { x0: number; x1: number })[] {
  const out: (T & { x0: number; x1: number })[] = [];
  for (const it of items) {
    const cells = lane.cells.filter(c => c.from >= it.from && c.from <= it.to);
    if (cells.length) out.push({ ...it, x0: cells[0].x0, x1: cells[cells.length - 1].x1 });
  }
  return out;
}
