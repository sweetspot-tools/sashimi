// I segni di sessione dopo il primo salvataggio con perdite accettate: dove il brano di Sashimi dice qualcosa che il file esterno non dice.
// Prima dell'accettazione non si segna e non si grigia nulla. I segni non sono un errore e non fanno sbiadire le note: sono un contorno
// nell'angolo della battuta, e lo stesso elenco con nomi accessibili sta nel rapporto di chiusura.
import { h } from "./dialogs";
import { featureLabel } from "./lossdialog";
import { compareSongs } from "./lossdiff";
import type { DirectSession } from "./save";
import type { Song } from "./model";

export interface Marker { track: number; bar: number; feature: string; label: string }
export interface MarkerGroup { track: number; bar: number; features: string[] }

/** Le modifiche fatte dopo l'ultimo salvataggio (note nuove, tasti o durate cambiate) mancano nel file, ma non sono una sua limitazione
 * e non si segnano. Ogni altra differenza è un contenuto che il file non dice. */
const EDITS = new Set(["d", "s", "f", "note", "beat", "track", "bars"]);

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** I segni da mostrare ora. Nessuno finché una perdita non è stata accettata e un file verificato non è stato riletto. */
export function markers(s: DirectSession, current: Song): Marker[] {
  if (!s.accepted || !s.verified) return [];
  const out: Marker[] = [];
  for (const e of compareSongs(current, s.verified).entries) {
    if (e.category === "preserved" || EDITS.has(e.feature)) continue;
    out.push({ track: e.track, bar: e.bar, feature: e.feature, label: cap(featureLabel(e.feature)) });
  }
  return out;
}

/** Un gruppo per battuta e traccia, nell'ordine del brano; le caratteristiche di battuta (traccia -1) stanno per conto loro. */
export function groupMarkers(m: Marker[]): MarkerGroup[] {
  const by = new Map<string, MarkerGroup>();
  for (const x of m) {
    const key = `${x.track}:${x.bar}`, g = by.get(key);
    if (g) { if (!g.features.includes(x.feature)) g.features.push(x.feature); }
    else by.set(key, { track: x.track, bar: x.bar, features: [x.feature] });
  }
  return [...by.values()].sort((a, b) => a.bar - b.bar || a.track - b.track);
}

/** Il testo: dice dove sta il contenuto, mai che sia spento o disattivato. */
export const markerLabel = (m: Marker): string => `In Sashimi, assente dal file esterno: ${m.label}`;

const where = (g: MarkerGroup) => `Battuta ${g.bar + 1}${g.track >= 0 ? `, traccia ${g.track + 1}` : ""}`;

/** L'elenco dei segni, navigabile: ogni voce porta battuta, traccia e caratteristiche nel nome accessibile. */
export function markersHtml(groups: MarkerGroup[]): string {
  if (!groups.length) return "";
  return `<ul class="issues">${groups.map(g => {
    const names = g.features.map(f => cap(featureLabel(f))).join(", ");
    return `<li><button type="button" data-bar="${g.bar}" data-track="${Math.max(0, g.track)}" aria-label="${h(`${where(g)}: assente dal file esterno: ${names}`)}" title="Vai alla battuta"><b>Solo in Sashimi</b><span>${h(names)}</span><small>${h(where(g))}</small></button></li>`;
  }).join("")}</ul>`;
}

/** Un piccolo contorno nell'angolo in alto a sinistra di ogni battuta segnata, mai un riempimento sopra le note. */
export function drawSessionMarks(c: CanvasRenderingContext2D, groups: MarkerGroup[], box: (track: number, bar: number) => { x0: number; x1: number; top: number } | null, visible: [number, number]): void {
  const [from, to] = visible;
  c.save();
  c.strokeStyle = "#6140b0"; c.lineWidth = 1.3;
  for (const g of groups) {
    if (g.bar < from || g.bar > to) continue;
    const q = box(Math.max(0, g.track), g.bar);
    if (!q) continue;
    const x = q.x0 + 9, y = q.top + 7;
    c.beginPath(); c.arc(x, y, 4.5, 0, Math.PI * 2); c.stroke();
  }
  c.restore();
}
