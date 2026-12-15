// Modello del selettore e dell'indicatore quadrato (Spec 004, Contextual interface). Solo dati: il disegno sta in ui.ts.
import type { Song } from "../model";
import type { Cursor } from "../state";
import { contains, liveScope } from "./scope";
import type { Experiments, Group } from "./types";

export interface SelectorItem { kind: "original" | "alternative" | "action"; id: string; label: string; active: boolean; queued: boolean }

/** Le azioni del selettore: ognuna è un comando, così tutto si fa anche da tastiera. */
export const ACTIONS: { id: string; label: string }[] = [
  { id: "exp-new", label: "Nuova alternativa" },
  { id: "exp-rename", label: "Rinomina alternativa" },
  { id: "exp-delete", label: "Elimina alternativa" },
  { id: "exp-extend", label: "Estendi l'ambito" },
  { id: "exp-apply", label: "Applica senza consolidare" },
  { id: "exp-consolidate", label: "Consolida" },
  { id: "exp-originals", label: "Tutti gli Originali" },
];

const width = (song: Song, g: Group) => { const s = liveScope(song, g); return Math.max(0, song.bars.findIndex(b => b.id === s.toBar) - song.bars.findIndex(b => b.id === s.fromBar)); };

/** I gruppi il cui ambito comprende il cursore, il più stretto per primo. A parità vale l'ordine di creazione. */
export function groupsAt(song: Song, exp: Experiments, cur: Pick<Cursor, "bar" | "track">): Group[] {
  const bar = song.bars[cur.bar]?.id, track = song.tracks[cur.track]?.id;
  if (!bar || !track) return [];
  return exp.groups.filter(g => contains(song, liveScope(song, g), bar, track)).map((g, i) => ({ g, i })).sort((a, b) => width(song, a.g) - width(song, b.g) || a.i - b.i).map(x => x.g);
}

export const labelOf = (g: Group): string => (g.active === "original" ? "O" : g.alternatives.find(a => a.id === g.active)?.label ?? "O");

/** Il quadratino: l'etichetta attiva di un gruppo, il numero dei gruppi se coincidono, niente fuori dagli ambiti. */
export function indicator(song: Song, exp: Experiments, cur: Pick<Cursor, "bar" | "track">): { visible: boolean; text: string } {
  const here = groupsAt(song, exp, cur);
  return here.length === 0 ? { visible: false, text: "" } : { visible: true, text: here.length === 1 ? labelOf(here[0]) : String(here.length) };
}

export function selectorItems(exp: Experiments, groupId: string, queued: string | null): SelectorItem[] {
  const g = exp.groups.find(x => x.id === groupId);
  if (!g) return [];
  const item = (kind: SelectorItem["kind"], id: string, label: string): SelectorItem => ({ kind, id, label, active: kind !== "action" && g.active === id, queued: kind !== "action" && queued === id });
  return [
    item("original", "original", "Originale"),
    ...g.alternatives.map(a => item("alternative", a.id, a.name ? `${a.label} ${a.name}` : a.label)),
    ...ACTIONS.map(a => item("action", a.id, a.label)),
  ];
}

/** L'alternativa successiva (o precedente), a giro: A, B, Originale, A. Parte da `from` se c'è un cambio in coda. Senza alternative resta l'Originale. */
export function step(exp: Experiments, groupId: string, dir: 1 | -1, from?: string): string {
  const g = exp.groups.find(x => x.id === groupId);
  if (!g) return "original";
  const ring = [...g.alternatives.map(a => a.id), "original"], at = ring.indexOf(from && ring.includes(from) ? from : g.active);
  return ring[(at + dir + ring.length) % ring.length];
}

/** Dove va il fuoco nella lista dopo un tasto, e se la lista si chiude. Invio sceglie la voce e chiude; Esc e Tab chiudono. */
export function focusAfter(key: string, items: SelectorItem[], at: number): { at: number; close: boolean } {
  const n = items.length;
  switch (key) {
    case "Escape": case "Enter": case "Tab": case "Shift+Tab": return { at, close: true };
    case "ArrowDown": return { at: (at + 1) % n, close: false };
    case "ArrowUp": return { at: (at - 1 + n) % n, close: false };
    case "Home": return { at: 0, close: false };
    case "End": return { at: n - 1, close: false };
    default: return { at, close: false };
  }
}

/** La riga che dice che cosa è in coda e perché aspetta; vuota se non c'è nulla in coda. */
export function queuedNote(exp: Experiments, queued: { groupId: string; altId: string; reason: string } | null): string {
  if (!queued) return "";
  const g = exp.groups.find(x => x.id === queued.groupId), a = g?.alternatives.find(x => x.id === queued.altId);
  const what = queued.altId === "original" ? "Originale" : a ? a.label : "alternativa";
  return `In coda: ${what}.${queued.reason ? ` ${queued.reason}` : ""}`;
}
