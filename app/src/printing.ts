// Le impostazioni di stampa del documento e l'impaginazione automatica (Spec 006, "Printing and PDF"). Nessun DOM qui.
// La scala di stampa è un campo suo: non legge lo zoom della partitura né la scala dell'interfaccia.
import type { Show } from "./model";

export interface PrintSettings {
  paper: "A4" | "Letter";
  orientation: "portrait" | "landscape";
  /** Margini in millimetri, riferiti alla pagina com'è stampata. */
  margins: { top: number; right: number; bottom: number; left: number };
  /** Grandezza della partitura sulla pagina, da 0.5 a 2. */
  scale: number;
  header: { title: boolean; artist: boolean; pageNumbers: boolean };
  /** Che cosa si stampa: tutto, la traccia attiva, o le tracce scelte (per posizione). */
  scope: "all" | "active" | { tracks: number[] };
  /** Che cosa si stampa di ogni traccia, per posizione: una scelta di stampa, non di chi sta scrivendo. Senza voce: rigo e tablatura. */
  show: Record<number, Show>;
}

export const DEFAULT_PRINT: PrintSettings = {
  paper: "A4", orientation: "portrait", margins: { top: 15, right: 15, bottom: 15, left: 15 }, scale: 1,
  header: { title: true, artist: true, pageNumbers: true }, scope: "all", show: {},
};

const PAPER_MM = { A4: [210, 297], Letter: [215.9, 279.4] } as const;
const tenth = (x: number) => Math.round(x * 10) / 10;

/** La pagina intera in millimetri, com'è stampata. */
export function pageSize(s: PrintSettings): { w: number; h: number } {
  const [pw, ph] = PAPER_MM[s.paper];
  return s.orientation === "landscape" ? { w: ph, h: pw } : { w: pw, h: ph };
}

/** L'area stampabile in millimetri, dopo i margini e l'orientamento. */
export function pageBox(s: PrintSettings): { w: number; h: number } {
  const { w, h } = pageSize(s);
  return { w: Math.max(0, tenth(w - s.margins.left - s.margins.right)), h: Math.max(0, tenth(h - s.margins.top - s.margins.bottom)) };
}

/**
 * Quali sistemi vanno su quale pagina. Un sistema non si spezza mai e nessuna pagina resta vuota: un sistema più alto della pagina
 * (o che non entra sotto l'intestazione) sta da solo. L'intestazione occupa solo la prima pagina.
 */
export function paginate(systemHeights: number[], boxH: number, headerH: number): number[][] {
  const pages: number[][] = [];
  let cur: number[] = [], used = 0, room = boxH - headerH;
  systemHeights.forEach((raw, i) => {
    const h = Number.isFinite(raw) && raw > 0 ? raw : 0;
    if (cur.length && used + h > room) { pages.push(cur); cur = []; used = 0; room = boxH; }
    cur.push(i); used += h;
  });
  if (cur.length) pages.push(cur);
  return pages;
}

/**
 * Le tracce da stampare, nell'ordine della partitura, con ciò che si stampa di ciascuna. Non guarda ciò che si vede mentre si scrive.
 * Una traccia senza scelta stampa rigo e tablatura; se non sa mostrare ciò che è scelto, stampa ciò che sa (`supports`).
 */
export function printTracks(s: PrintSettings, active: number, count: number, supports?: (track: number) => readonly Show[]): { track: number; show: Show }[] {
  const all = Array.from({ length: Math.max(0, count) }, (_, i) => i);
  const list = s.scope === "all" ? all : s.scope === "active" ? all.filter(i => i === active) : all.filter(i => (s.scope as { tracks: number[] }).tracks.includes(i));
  return list.map(track => {
    const wanted = s.show[track] ?? "both", can = supports?.(track);
    return { track, show: !can || can.includes(wanted) ? wanted : can.includes("both") ? "both" : can[0] ?? "both" };
  });
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const between = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
const flag = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
const SHOWS: readonly Show[] = ["both", "staff", "tab"];
const MAX_TRACKS = 1000;

/** Rilegge le impostazioni di stampa di un documento: un campo sbagliato torna a quello di partenza, gli altri restano. */
export function normalizePrint(raw: unknown): PrintSettings {
  const r = isRecord(raw) ? raw : {}, d = DEFAULT_PRINT, m = isRecord(r.margins) ? r.margins : {}, hd = isRecord(r.header) ? r.header : {};
  const scope: PrintSettings["scope"] = r.scope === "active" ? "active"
    : isRecord(r.scope) ? { tracks: [...new Set((Array.isArray(r.scope.tracks) ? r.scope.tracks : []).filter((x): x is number => Number.isInteger(x) && x >= 0))].sort((a, b) => a - b).slice(0, MAX_TRACKS) }
      : "all";
  const show: Record<number, Show> = {};
  if (isRecord(r.show)) for (const [k, v] of Object.entries(r.show).slice(0, MAX_TRACKS)) if (/^\d+$/.test(k) && (SHOWS as readonly unknown[]).includes(v)) show[+k] = v as Show;
  return {
    paper: r.paper === "Letter" ? "Letter" : d.paper,
    orientation: r.orientation === "landscape" ? "landscape" : d.orientation,
    margins: { top: between(m.top, 0, 50, d.margins.top), right: between(m.right, 0, 50, d.margins.right), bottom: between(m.bottom, 0, 50, d.margins.bottom), left: between(m.left, 0, 50, d.margins.left) },
    scale: between(r.scale, 0.5, 2, d.scale),
    header: { title: flag(hd.title, d.header.title), artist: flag(hd.artist, d.header.artist), pageNumbers: flag(hd.pageNumbers, d.header.pageNumbers) },
    scope, show,
  };
}
