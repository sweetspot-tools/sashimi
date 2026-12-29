// Le preferenze personali del posto di lavoro e le regole pure che le toccano (Spec 006, "Persistence boundary"): cambio di profilo,
// dove va il cursore quando la musica si ferma, lettura difensiva di ciò che è salvato. Nessun DOM e nessuno stato globale qui.
import { LocalePref, normalizeLocalePref, t } from "./i18n";
import type { Author } from "./history/revisions";
import { type Beat, type Group, type Show, type Track, beatTicks } from "./model";
import type { Cursor } from "./state";
import { GUIDE_DEFAULT, GuideState, normalizeGuide } from "./harmony/geometry";

export type Profile = "sidebar" | "horizontal";
export interface Prefs {
  profile: Profile;
  tab: string; sidebarOpen: boolean; sidebar: number; zoom: number; view: "track" | "score";
  theme: "auto" | "light" | "dark"; panel: "none" | "instrument" | "keyboard" | "roll"; overview: number; overviewOpen: boolean;
  /** Scala dell'interfaccia, da 0.8 a 2. Non tocca lo zoom della partitura né la scala di stampa. */
  uiScale: number;
  /** La partitura si vede scura. Spento (di partenza) resta chiara anche con l'interfaccia scura. */
  scoreDark: boolean;
  /** Da che parte sta il pannello laterale. */
  side: "right" | "left";
  /** Gruppi di struttura chiusi nella mappa delle tracce: restano nella partitura, la mappa mostra solo la loro estensione. */
  collapsedGroups: string[];
  /** Le corsie di automazione aperte nella mappa (per ora solo `tempo`); chiusa è la scelta di partenza. */
  lanesOpen: string[];
  /** Concede le strutture indipendenti: spento (di partenza), i comandi per attivarle e staccare tracce non ci sono. */
  allowIndependent: boolean;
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
  /** L'ordine delle schede della barra laterale e quelle nascoste; ciò che manca dall'ordine segue nel suo posto di partenza. */
  tabOrder: string[]; tabHidden: string[];
  /** Tasti scelti dall'utente, per id di comando: "" toglie il tasto di partenza. */
  keys: Record<string, string>;
  /** "system" segue la lingua del sistema: è il valore iniziale alla prima installazione. */
  locale: LocalePref;
  /** Il pannello guida fluttuante: posizione, misura, vista e modo. Personale, mai nel brano. */
  guide: GuideState;
  /** Le proposte tonali che chi scrive ha scartato (identità che cambia con il contenuto). Personale, mai nel brano: al massimo le ultime 200. */
  dismissedProposals: string[];
  /** Chi firma le revisioni e i commenti. */
  author: Author;
  /** Preferenze avanzate: gli scrittori sperimentali si vedono e si possono scegliere solo se accese; spente di partenza. */
  experimentalWriters: boolean;
  /** Un adattatore non firmato si usa solo con la modalità sviluppatore accesa. */
  developerMode: boolean;
}

export const DEFAULT_PREFS: Prefs = {
  profile: "sidebar", tab: "notation", sidebarOpen: true, sidebar: 262, zoom: 100, view: "track", theme: "auto", panel: "none", overview: 172, overviewOpen: true,
  uiScale: 1, scoreDark: false, side: "right", allowIndependent: false, collapsedGroups: [], lanesOpen: [], entryStep: "stay", dimVoices: true, topHidden: [], pinned: [], hidden: [], closed: [], rows: [], tools: {}, trackShow: {}, tabOrder: [], tabHidden: [], keys: {}, guide: GUIDE_DEFAULT, dismissedProposals: [], locale: "system", author: { name: "Me" }, experimentalWriters: false, developerMode: false,
};

const NAME_MAX = 1000, MAX_DISMISSED = 200, MAX_PROPOSAL_ID = 64;
const SHOWS: readonly Show[] = ["both", "staff", "tab"];
const MAX_TRACK_SHOW = 1000, MAX_KEYS = 500, MAX_KEY_LENGTH = 40, MAX_GROUP_ID = 100, MAX_COLLAPSED = 500, MAX_LANES = 20, MAX_LANE_ID = 40;
export const TAB_IDS = ["notation", "track", "composition", "review"] as const;
/** Le schede si chiamavano diversamente: ciò che è salvato con il nome di prima passa a quello di adesso. */
const RENAMED_TABS: Record<string, string> = { song: "composition" };
const tabList = (v: unknown): string[] => [...new Set(strings(v).map(x => RENAMED_TABS[x] ?? x).filter(x => (TAB_IDS as readonly string[]).includes(x)))];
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
  const keys: Record<string, string> = {};
  if (isRecord(r.keys)) {
    for (const [k, v] of Object.entries(r.keys)) {
      if (Object.keys(keys).length >= MAX_KEYS) break;
      if (typeof v === "string" && v.length <= MAX_KEY_LENGTH) keys[k] = v;
    }
  }
  return {
    profile: oneOf(r.profile, ["sidebar", "horizontal"], d.profile),
    tab: typeof r.tab === "string" && r.tab ? RENAMED_TABS[r.tab] ?? r.tab : d.tab,
    sidebarOpen: flag(r.sidebarOpen, d.sidebarOpen), sidebar: between(r.sidebar, 180, 600, d.sidebar), zoom: between(r.zoom, 50, 200, d.zoom),
    view: oneOf(r.view, ["track", "score"], d.view), theme: oneOf(r.theme, ["auto", "light", "dark"], d.theme),
    panel: oneOf(r.panel, ["none", "instrument", "keyboard", "roll"], d.panel), overview: between(r.overview, 80, 1000, d.overview), overviewOpen: flag(r.overviewOpen, d.overviewOpen),
    uiScale: Number.isFinite(r.uiScale) ? clampScale(r.uiScale as number) : d.uiScale, scoreDark: flag(r.scoreDark, d.scoreDark), side: oneOf(r.side, ["right", "left"], d.side), allowIndependent: flag(r.allowIndependent, d.allowIndependent), collapsedGroups: [...new Set(strings(r.collapsedGroups).filter(x => x.length > 0 && x.length <= MAX_GROUP_ID))].slice(0, MAX_COLLAPSED), lanesOpen: [...new Set(strings(r.lanesOpen).filter(x => x.length > 0 && x.length <= MAX_LANE_ID))].slice(0, MAX_LANES), entryStep: oneOf(r.entryStep, ["stay", "next"], d.entryStep), dimVoices: flag(r.dimVoices, d.dimVoices),
    topHidden: strings(r.topHidden), pinned: strings(r.pinned), hidden: strings(r.hidden), closed: strings(r.closed),
    rows: Array.isArray(r.rows) ? r.rows.filter(Array.isArray).map(strings) : [],
    tools, trackShow, tabOrder: tabList(r.tabOrder), tabHidden: tabList(r.tabHidden), keys, guide: normalizeGuide(r.guide), dismissedProposals: strings(r.dismissedProposals).filter(x => x.length <= MAX_PROPOSAL_ID).slice(-MAX_DISMISSED), locale: normalizeLocalePref(r.locale), author: authorOf(r.author),
    experimentalWriters: flag(r.experimentalWriters, d.experimentalWriters), developerMode: flag(r.developerMode, d.developerMode),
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

/** Le schede che si vedono, nell'ordine scelto. Il profilo orizzontale ha già gli strumenti di notazione in alto, quindi non ha la scheda Notation. Mai vuoto. */
export function visibleTabs(p: Pick<Prefs, "profile" | "tabOrder" | "tabHidden">): string[] {
  const allowed = TAB_IDS.filter(id => id !== "notation" || p.profile === "sidebar") as string[];
  const order = [...new Set([...p.tabOrder, ...TAB_IDS])].filter(id => allowed.includes(id));
  const shown = order.filter(id => !p.tabHidden.includes(id));
  return shown.length ? shown : [allowed[0]];
}

/** La scheda aperta: quella scelta, se si vede ancora. Il cursore non la cambia mai (Spec 006), perciò il contesto non conta. */
export const sidebarTab = (p: Pick<Prefs, "profile" | "tab" | "tabOrder" | "tabHidden">, _cursorContext: unknown): string => {
  const tabs = visibleTabs(p);
  return tabs.includes(p.tab) ? p.tab : tabs[0];
};

/** Che cosa c'è al cursore che riguarda un'altra scheda. */
export interface Nearby { hasTempo: boolean; hasComment: boolean; hasError: boolean }
/** Le schede che meritano un segno discreto, senza aprirle. La scheda già aperta non ne ha. */
export function hintTabs(n: Nearby, current?: string): string[] {
  const out: string[] = [];
  if (n.hasTempo) out.push("composition");
  if (n.hasComment || n.hasError) out.push("review");
  return out.filter(id => id !== current);
}
/** "Mostra le proprietà della selezione": la scheda di ciò che c'è al cursore, altrimenti quella della traccia. */
export const propertiesTab = (n: Nearby): string => (n.hasTempo ? "composition" : n.hasComment || n.hasError ? "review" : "track");

/** I tasti che la partitura gestisce da sé prima di guardare i comandi: nessun comando li può avere. */
export const RESERVED_KEYS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "+", "-", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "Tab", "Delete", "Backspace", "Escape"];
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const reserved = (key: string) => {
  const base = key.replace(/^shift\+/i, "");
  return RESERVED_KEYS.find(r => same(r, base));
};

/** Il tasto di un comando: quello scelto dall'utente, se c'è ("" lo toglie), altrimenti quello di partenza. */
export function effectiveKey(p: Pick<Prefs, "keys">, id: string, defaults: Record<string, string | undefined>): string | undefined {
  const k = Object.hasOwn(p.keys, id) ? p.keys[id] : defaults[id];
  return k || undefined;
}

/** Dà un tasto a un comando, a meno che sia di un altro comando o della partitura: allora dice di chi. `""` toglie il tasto. */
export function bindKey(p: Prefs, id: string, key: string, defaults: Record<string, string | undefined>): Prefs | { conflict: string } {
  if (key) {
    const held = reserved(key);
    if (held) return { conflict: held };
    for (const other of new Set([...Object.keys(defaults), ...Object.keys(p.keys)])) {
      if (other === id) continue;
      const k = effectiveKey(p, other, defaults);
      if (k && same(k, key)) return { conflict: other };
    }
  }
  const keys = { ...p.keys }, own = defaults[id] ?? "";
  if (same(key, own)) delete keys[id]; else keys[id] = key;
  return JSON.stringify(keys) === JSON.stringify(p.keys) ? p : { ...p, keys };
}

/** Sposta una scheda di un posto nell'ordine, passando oltre quelle che il profilo non ha. Oltre un'estremità non cambia nulla. */
export function moveTab(p: Prefs, id: string, d: -1 | 1): Prefs {
  const order = [...new Set([...p.tabOrder, ...TAB_IDS])] as string[], i = order.indexOf(id);
  const here = (x: string) => x !== "notation" || p.profile === "sidebar";
  if (i < 0 || !here(id)) return p;
  let j = i + d;
  while (j >= 0 && j < order.length && !here(order[j])) j += d;
  if (j < 0 || j >= order.length) return p;
  [order[i], order[j]] = [order[j], order[i]];
  return { ...p, tabOrder: order };
}

/** Nasconde o mostra una scheda. L'ultima che si vede non si nasconde. */
export function withTabHidden(p: Prefs, id: string, hide: boolean): Prefs {
  if (!(TAB_IDS as readonly string[]).includes(id) || p.tabHidden.includes(id) === hide) return p;
  if (hide && visibleTabs(p).filter(x => x !== id).length === 0) return p;
  return { ...p, tabHidden: hide ? [...p.tabHidden, id] : p.tabHidden.filter(x => x !== id) };
}

/** Altezza della striscia in cui si riduce il riquadro delle tracce: mostra solo la traccia attiva. */
export const STRIP = 30;
const MIN_OVERVIEW = 80, COLLAPSE_BELOW = 50, OVERVIEW_STEP = 16;
/** Trascinando il bordo superiore: `dy` positivo è verso il basso. Sotto i 50px il riquadro si riduce alla striscia; l'altezza resta tra 80 e metà della finestra. */
export function resizeOverview(h0: number, dy: number, viewport: number): { open: boolean; height: number } {
  const v = h0 - dy;
  return { open: v > COLLAPSE_BELOW, height: Math.max(MIN_OVERVIEW, Math.min(viewport * 0.5, v)) };
}
/** Quanto spazio prende in basso il riquadro delle tracce: mai zero, la striscia resta sempre. */
export const overviewPx = (p: Pick<Prefs, "overview" | "overviewOpen">): number => (p.overviewOpen ? Math.max(MIN_OVERVIEW, p.overview) : STRIP);
/** Un passo da tastiera sul bordo: su ingrandisce, giù rimpicciolisce senza mai chiudere. Dalla striscia, su la riapre all'altezza ricordata. */
export function stepOverview(p: Pick<Prefs, "overview" | "overviewOpen">, dir: "up" | "down", viewport: number): { open: boolean; height: number } {
  if (!p.overviewOpen) return { open: dir === "up", height: p.overview };
  const r = resizeOverview(p.overview, dir === "up" ? -OVERVIEW_STEP : OVERVIEW_STEP, viewport);
  return { open: true, height: r.height };
}
/** Invio sul bordo: apre o riduce alla striscia, ricordando l'altezza. */
export const toggleOverview = (p: Pick<Prefs, "overview" | "overviewOpen">): { open: boolean; height: number } => ({ open: !p.overviewOpen, height: p.overview });

/** Dove va a finire una traccia lasciata in un varco: `slot` conta i varchi da 0 a n, prima di ogni traccia, e la traccia che parte non occupa più il suo posto. */
export const trackDropIndex = (from: number, slot: number): number => (slot > from ? slot - 1 : slot);
/** Dove si trova adesso la traccia `i` dopo che `from` è stata portata in `to`. */
export function reindexTrack(i: number, from: number, to: number): number {
  if (i === from) return to;
  if (from < i && to >= i) return i - 1;
  if (from > i && to <= i) return i + 1;
  return i;
}

/**
 * Le battute di ogni sistema quando se ne fissa il numero (Spec 006: "temporarily fix the number of measures per system").
 * Estremi compresi; ogni battuta sta in un solo sistema. Un gruppo di finali (battute di fila con `ending`) non si divide:
 * il sistema cresce fino a contenerlo. Zero, un numero negativo o non finito lasciano l'impaginazione automatica: un solo intervallo.
 */
export function fixedSystems(bars: { repeatStart?: boolean; repeatEnd?: number; ending?: number[] }[], perSystem: number): [number, number][] {
  const n = bars.length, per = Math.floor(perSystem);
  if (!n) return [];
  if (!Number.isFinite(per) || per < 1) return [[0, n - 1]];
  const ends = (i: number) => !!bars[i].ending?.length, out: [number, number][] = [];
  for (let from = 0; from < n; ) {
    let to = Math.min(from + per - 1, n - 1);
    while (to + 1 < n && ends(to) && ends(to + 1)) to++;
    out.push([from, to]);
    from = to + 1;
  }
  return out;
}

/** La scala dell'interfaccia: da 0.8 a 2, a passi di 0.1. Un valore che non è un numero dà 1. */
export const clampScale = (v: number): number => (Number.isFinite(v) ? Math.round(Math.max(0.8, Math.min(2, v)) * 10) / 10 : 1);
/** Lo zoom con cui si disegna la partitura: lo zoom scelto diviso la scala dell'interfaccia, perché le note non crescano con i pulsanti. */
export const scoreZoom = (zoomPercent: number, uiScale: number): number => zoomPercent / 100 / uiScale;

/**
 * Carta e inchiostro della partitura. La partitura resta chiara anche con l'interfaccia scura (Spec 006):
 * solo `scoreDark` la scurisce, perciò il tema e il sistema non contano.
 */
export const LIGHT_PAPER = "#fffdf8", LIGHT_INK = "#241d2c", DARK_PAPER = "#1f1b27", DARK_INK = "#ece6f4";
export const scorePalette = (_theme: Prefs["theme"], _systemDark: boolean, scoreDark: boolean): { paper: string; ink: string } =>
  scoreDark ? { paper: DARK_PAPER, ink: DARK_INK } : { paper: LIGHT_PAPER, ink: LIGHT_INK };

/** Il pannello laterale si affianca alla partitura; se alla partitura resterebbero meno di 520px, le sta sopra. */
export const sideMode = (viewportWidth: number, sidebar: number): "dock" | "overlay" => (viewportWidth - sidebar < 520 ? "overlay" : "dock");

export interface StructureRules { canEnable: boolean; canDetach: boolean; canReturn: boolean; editable: boolean }
/**
 * Che cosa si può fare con la struttura. L'impostazione personale concede di attivare e di staccare tracce;
 * i gruppi già indipendenti restano sempre leggibili, modificabili e suonabili, e tornare alla struttura condivisa è sempre una scelta esplicita.
 */
export const structureCommands = (allow: boolean, song: { structure?: "shared" | "independent" }): StructureRules => {
  const independent = song.structure === "independent";
  return { canEnable: allow && !independent, canDetach: allow && independent, canReturn: independent, editable: true };
};

/**
 * Tornare alla struttura condivisa: se i gruppi hanno già la stessa misura e la stessa lunghezza non cambia nulla,
 * altrimenti si dice che cosa verrebbe trasformato. Niente si scarta mai: al più si ribattono le note o si aggiungono battute vuote.
 */
export const returnToShared = (groups: Group[]): { immediate: true } | { immediate: false; preview: string[] } => {
  if (groups.length < 2) return { immediate: true };
  const [first] = groups, total = Math.max(...groups.map(g => g.bars)), preview: string[] = [];
  for (const g of groups) {
    if (g.ts[0] !== first.ts[0] || g.ts[1] !== first.ts[1]) preview.push(t("structure.rebar").replace("{name}", g.id).replace("{from}", `${g.ts[0]}/${g.ts[1]}`).replace("{to}", `${first.ts[0]}/${first.ts[1]}`));
    if (g.bars < total) preview.push(t("structure.pad").replace("{name}", g.id).replace("{n}", String(total - g.bars)).replace("{total}", String(total)));
  }
  return preview.length ? { immediate: false, preview } : { immediate: true };
};
