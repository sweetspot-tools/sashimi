// Le preferenze personali del posto di lavoro e le regole pure che le toccano (Spec 006, "Persistence boundary"): cambio di profilo,
// dove va il cursore quando la musica si ferma, lettura difensiva di ciò che è salvato. Nessun DOM e nessuno stato globale qui.
import { LocalePref, normalizeLocalePref } from "./i18n";
import type { Author } from "./history/revisions";
import { type Beat, type Show, type Track, beatTicks } from "./model";
import type { Cursor } from "./state";

export type Profile = "sidebar" | "horizontal";
export interface Prefs {
  profile: Profile;
  tab: string; sidebarOpen: boolean; sidebar: number; zoom: number; view: "track" | "score";
  theme: "auto" | "light" | "dark"; panel: "none" | "instrument" | "keyboard" | "roll"; overview: number; overviewOpen: boolean;
  layout: "wide" | "page";
  /** Dopo aver scritto un tasto il cursore resta ("stay") o passa al movimento seguente ("next"). */
  entryStep: "stay" | "next";
  /** Le voci che non si stanno scrivendo si vedono sfumate in grigio; spento le mostra tutte uguali. */
  dimVoices: boolean;
  /** Pulsanti nascosti dalla barra principale. */
  topHidden: string[];
  // strumenti: preferiti, nascosti, gruppi chiusi, righe di gruppi e pulsanti spostati dall'utente
  pinned: string[]; hidden: string[]; closed: string[]; rows: string[][]; tools: Record<string, string[]>;
  /** Che cosa si vede di ogni traccia (rigo, tablatura o tutti e due), per id della traccia: una scelta di chi lavora, non del documento. */
  trackShow: Record<string, Show>;
  /** "system" segue la lingua del sistema: è il valore iniziale alla prima installazione. */
  locale: LocalePref;
  /** Chi firma le revisioni e i commenti. */
  author: Author;
}

export const DEFAULT_PREFS: Prefs = {
  profile: "sidebar", tab: "notation", sidebarOpen: true, sidebar: 262, zoom: 100, view: "track", theme: "auto", panel: "none", overview: 172, overviewOpen: true,
  layout: "wide", entryStep: "stay", dimVoices: true, topHidden: [], pinned: [], hidden: [], closed: [], rows: [], tools: {}, trackShow: {}, locale: "system", author: { name: "Me" },
};

const NAME_MAX = 1000;
const SHOWS: readonly Show[] = ["both", "staff", "tab"];
const MAX_TRACK_SHOW = 1000;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed as readonly unknown[]).includes(v) ? (v as T) : fallback;
const flag = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
const between = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

function authorOf(v: unknown): Author {
  if (!isRecord(v) || typeof v.name !== "string" || !v.name.trim()) return { ...DEFAULT_PREFS.author };
  const author: Author = { name: v.name.slice(0, NAME_MAX) };
  if (typeof v.email === "string" && v.email.trim()) author.email = v.email.slice(0, NAME_MAX);
  return author;
}

/** Ciò che si legge dal disco o da un'altra versione: ogni campo noto torna valido, ogni campo ignoto sparisce. */
export function normalizePrefs(raw: unknown): Prefs {
  const r = isRecord(raw) ? raw : {}, d = DEFAULT_PREFS;
  const tools: Record<string, string[]> = {};
  if (isRecord(r.tools)) for (const [k, v] of Object.entries(r.tools)) if (Array.isArray(v)) tools[k] = strings(v);
  const trackShow: Record<string, Show> = {};
  if (isRecord(r.trackShow)) {
    for (const [k, v] of Object.entries(r.trackShow)) {
      if (Object.keys(trackShow).length >= MAX_TRACK_SHOW) break;
      if ((SHOWS as readonly unknown[]).includes(v)) trackShow[k] = v as Show;
    }
  }
  return {
    profile: oneOf(r.profile, ["sidebar", "horizontal"], d.profile),
    tab: typeof r.tab === "string" && r.tab ? r.tab : d.tab,
    sidebarOpen: flag(r.sidebarOpen, d.sidebarOpen), sidebar: between(r.sidebar, 180, 600, d.sidebar), zoom: between(r.zoom, 50, 200, d.zoom),
    view: oneOf(r.view, ["track", "score"], d.view), theme: oneOf(r.theme, ["auto", "light", "dark"], d.theme),
    panel: oneOf(r.panel, ["none", "instrument", "keyboard", "roll"], d.panel), overview: between(r.overview, 80, 1000, d.overview), overviewOpen: flag(r.overviewOpen, d.overviewOpen),
    layout: oneOf(r.layout, ["wide", "page"], d.layout), entryStep: oneOf(r.entryStep, ["stay", "next"], d.entryStep), dimVoices: flag(r.dimVoices, d.dimVoices),
    topHidden: strings(r.topHidden), pinned: strings(r.pinned), hidden: strings(r.hidden), closed: strings(r.closed),
    rows: Array.isArray(r.rows) ? r.rows.filter(Array.isArray).map(strings) : [],
    tools, trackShow, locale: normalizeLocalePref(r.locale), author: authorOf(r.author),
  };
}

/** Cambiare profilo cambia solo il profilo e se la barra laterale è aperta: posizione, selezione, annullamento e vista restano come sono. */
export const applyProfile = (p: Prefs, profile: Profile): Prefs => ({ ...p, profile, sidebarOpen: profile === "sidebar" });

/**
 * Dove sta il cursore di scrittura quando la musica si ferma: dov'era, a meno che l'utente chieda di portarlo dove si è fermata.
 * `beatAt` dice in che movimento cade un punto della battuta; senza, si va all'inizio della battuta.
 */
export function afterStop(editing: Cursor, playing: { bar: number; tick: number } | null, transfer: boolean, beatAt: (bar: number, tick: number) => number = () => 0): Cursor {
  if (!transfer || !playing) return editing;
  return { ...editing, bar: playing.bar, beat: beatAt(playing.bar, playing.tick) };
}

/** In che movimento di una voce cade un punto della battuta: l'ultimo che comincia a quel punto o prima. */
export function beatAt(voice: Beat[], tick: number): number {
  let start = 0, at = 0;
  for (let i = 0; i < voice.length; i++) { if (start > tick) break; at = i; start += beatTicks(voice[i]); }
  return at;
}

/** Che cosa una traccia sa mostrare: lo dice il documento se lo dice, altrimenti il tipo (una tastiera ha solo il rigo). */
export function supportsOf(t: Pick<Track, "kind"> & { supports?: Show[] }): Show[] {
  if (t.supports?.length) return [...t.supports];
  return t.kind === "keys" ? ["staff"] : [...SHOWS];
}

/** Che cosa si vede di una traccia: la scelta personale se la traccia la sa mostrare, poi ciò che dice il documento (`initial`), poi il primo modo che la traccia supporta. */
export function showOf(p: Pick<Prefs, "trackShow">, trackKey: string, supports: Show[], initial?: Show): Show {
  for (const v of [p.trackShow[trackKey], initial]) if (v && supports.includes(v)) return v;
  return supports.includes("both") ? "both" : supports[0] ?? "both";
}

/** La scelta personale per una traccia. Una scelta che la traccia non sa mostrare non cambia nulla. */
export function setShow(p: Prefs, trackKey: string, v: Show, supports: Show[]): Prefs {
  return supports.includes(v) ? { ...p, trackShow: { ...p.trackShow, [trackKey]: v } } : p;
}
