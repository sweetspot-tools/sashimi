// Libreria: i ponti verso il catalogo del core. Qui non c'è interfaccia, solo le regole di quando chiedere e quando scansionare.
import { invoke } from "@tauri-apps/api/core";

/** Quello che il core risponde quando un file aperto entra nel catalogo. `proposeParent` è già vuoto se la cartella è coperta da una radice autorizzata. */
export interface AddResult { itemId: number; proposeParent: string | null }

/** Esito di una scansione, come lo dà il core. */
export interface ScanReport { added: number; updated: number; unchanged: number; moved: number; repaired: number; duplicates: number; skippedExcluded: number; skippedRemoved: number; unreadable: [string, string][]; truncated: boolean }

const KEY = "sashimi.catalog.dismissedParents";
let dismissedParents: Set<string> | null = null;

/** Le cartelle per cui l'utente ha detto di non chiedere più: restano da una sessione all'altra. */
export function dismissed(): Set<string> {
  if (dismissedParents) return dismissedParents;
  let list: unknown = [];
  try { list = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "[]"); } catch { /* una lista illeggibile vale quanto una lista vuota */ }
  dismissedParents = new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : []);
  return dismissedParents;
}
export function dismissParent(path: string) {
  const set = dismissed();
  set.add(path);
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify([...set])); } catch { /* senza archivio la scelta vale fino alla chiusura */ }
}
/** Per i test: dimentica le scelte della sessione. */
export function resetCatalogSession() {
  dismissedParents = new Set();
  try { globalThis.localStorage?.removeItem(KEY); } catch { /* niente */ }
}

/** La cartella da proporre, solo se non è autorizzata e non è stata scartata. Non fa nulla da sola. */
export function shouldProposeParent(result: AddResult | null, dismissedSet: ReadonlySet<string>): string | null {
  const parent = result?.proposeParent ?? null;
  return parent && !dismissedSet.has(parent) ? parent : null;
}

/**
 * Un file si è aperto: lo si registra nel catalogo come file singolo e si dice quale cartella proporre.
 * Non autorizza e non scansiona mai: lo fa solo `confirmParent`, dopo una scelta dell'utente. Un errore del catalogo non ferma l'apertura.
 */
export async function noteOpened(path: string | null | undefined): Promise<string | null> {
  if (!path) return null;
  try {
    const result = await invoke<AddResult | null>("catalog_add_individual", { path });
    return shouldProposeParent(result, dismissed());
  } catch (e) {
    console.warn("catalogo", e);
    return null;
  }
}

/** L'utente ha accettato la cartella: si autorizza e si scansiona, in quest'ordine. */
export async function confirmParent(path: string): Promise<ScanReport> {
  const rootId = await invoke<number>("catalog_authorize_root", { path });
  return invoke<ScanReport>("catalog_scan", { rootId });
}

/** All'avvio: finisce i salvataggi interrotti dei progetti, riallinea i file singoli e svuota la quarantena scaduta. Un errore non ferma l'avvio. */
export async function startCatalog(): Promise<void> {
  try { await invoke("catalog_startup"); } catch (e) { console.warn("catalogo", e); }
}

// ---- vista: tutto quello che il pannello mostra, calcolato qui e senza interfaccia ---------------------------------------------

export type Availability = "local" | "remoteOnly" | "offline" | "unavailable";
export interface PathView { path: string; role: string; missing: boolean; modified: string }
export interface ItemView {
  id: number; key: string; native: boolean; title: string; subtitle: string; artist: string; instruments: string[]; tracks: number;
  estimatedBytes: number | null; availability: Availability; stale: boolean; updateAvailable: boolean; paths: PathView[];
}
export interface Row {
  id: number; key: string; title: string; artist: string; state: Availability; stateText: string; stateIcon: string;
  context: string; sizeText: string | null; staleText: string | null;
  /** Il testo che un lettore di schermo legge per la riga: titolo, stato, dimensione, avvisi. */
  label: string;
}

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
/** Lo stato è sempre testo e icona insieme: il colore, da solo, non dice nulla. */
const STATES: Record<Availability, [string, string]> = {
  local: ["Locale", "●"], offline: ["Offline", "⇩"], remoteOnly: ["Solo remoto", "☁"], unavailable: ["Non disponibile", "⚠"],
};

export function formatBytes(n: number): string {
  if (n < 1000) return `${n} B`;
  const units = ["kB", "MB", "GB", "TB"];
  let v = n, i = -1;
  while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
  return `${String(Math.round(v * 10) / 10).replace(".", ",")} ${units[i]}`;
}

/** I due avvisi di un elemento remoto: i metadati che un aggiornamento non ha potuto rinnovare, e una revisione più recente. */
export function staleLabel(i: ItemView): string | null {
  const parts = [];
  if (i.stale) parts.push("Metadati non aggiornati: l'ultimo aggiornamento non è riuscito");
  if (i.updateAvailable) parts.push("Disponibile una revisione più recente");
  return parts.length ? parts.join(" · ") : null;
}

function contextOf(i: ItemView): string {
  const live = i.paths.filter(p => !p.missing);
  if (i.availability === "remoteOnly") return "Solo sul repository remoto";
  if (!live.length) return i.paths.length ? `File non trovato: ${i.paths[0].path}` : "File non trovato";
  return live[0].path + (live.length > 1 ? ` (+${live.length - 1} copie)` : "");
}

/** Le righe dell'elenco. Un elemento non disponibile resta in elenco, con il suo stato scritto. `query` restringe per parole. */
export function rowsFor(items: ItemView[], query: string): Row[] {
  const words = norm(query).split(/\s+/).filter(Boolean);
  const rows: Row[] = [];
  for (const i of items) {
    const [stateText, stateIcon] = STATES[i.availability];
    const haystack = norm([i.title, i.subtitle, i.artist, ...i.instruments, stateText].join(" "));
    if (!words.every(w => haystack.includes(w))) continue;
    const sizeText = i.availability === "remoteOnly" && i.estimatedBytes !== null ? formatBytes(i.estimatedBytes) : null;
    const staleText = staleLabel(i);
    const label = [`${i.title || "Senza titolo"}${i.artist ? `, ${i.artist}` : ""}`, stateText, sizeText, staleText].filter(Boolean).join(". ");
    rows.push({ id: i.id, key: i.key, title: i.title, artist: i.artist, state: i.availability, stateText, stateIcon, context: contextOf(i), sizeText, staleText, label });
  }
  return rows;
}

// ---- copie duplicate ---------------------------------------------------------------------------------------------------------

export interface CopyView { path: string; role: string; revision: string | null; modified: string; mtime: number }
export interface DuplicateGroupView { group: number; composition: string; copies: CopyView[] }
export type ClassifyArgument = { kind: "primary" | "replica" | "backup" | "compareFirst" } | { kind: "newIdentity"; provenance: string };
export interface Choice { id: "primary" | "replica" | "backup" | "newIdentity" | "compareFirst"; label: string; hint: string; argument: ClassifyArgument }

/** I cinque esiti, nell'ordine della specifica. Nessuno si sceglie da sé: due copie accessibili restano in attesa di una scelta. */
export function duplicateChoices(g: DuplicateGroupView): Choice[] {
  return [
    { id: "primary", label: "Copia principale", hint: "Questa è l'unica copia modificabile del brano. Le altre non lo sono.", argument: { kind: "primary" } },
    { id: "replica", label: "Replica di sola lettura", hint: "Si apre solo per leggerla; non entra in conflitto con la copia principale.", argument: { kind: "replica" } },
    { id: "backup", label: "Copia di riserva non indicizzata", hint: "Esce dall'elenco: il file resta dov'è e non viene più cercato.", argument: { kind: "backup" } },
    { id: "newIdentity", label: "Nuova identità", hint: "La copia diventa un altro brano, con l'origine annotata; nulla si propaga all'originale.", argument: { kind: "newIdentity", provenance: g.composition } },
    { id: "compareFirst", label: "Confronta prima", hint: "Non decide nulla ora: apre il confronto tra le copie.", argument: { kind: "compareFirst" } },
  ];
}

// ---- eliminazione definitiva -------------------------------------------------------------------------------------------------

export interface DeletionReview {
  composition: string;
  /** [id, nome, occorrenze] */
  projects: [string, string, number][];
  namedVersions: { project: string; projectName: string; version: string; name: string }[];
  backupOffered: boolean;
  notice: string;
}

/** Le righe della revisione, una per progetto e una per versione nominata, poi l'avviso che le copie dei collaboratori non si richiamano. */
export function deletionSummary(r: DeletionReview): string[] {
  const lines: string[] = [];
  if (!r.projects.length && !r.namedVersions.length) lines.push("Nessun progetto e nessuna versione nominata usano questo brano.");
  for (const [, name, n] of r.projects) lines.push(`Progetto «${name}»: ${n} ${n === 1 ? "occorrenza" : "occorrenze"}`);
  for (const v of r.namedVersions) lines.push(`Versione nominata «${v.name}» del progetto «${v.projectName}»`);
  if (r.projects.length) lines.push("Ogni progetto attuale conserva un'occorrenza mancante al posto del brano, con la sua posizione e le sue note. Le versioni nominate non cambiano.");
  if (r.backupOffered) lines.push("Puoi creare una copia di sicurezza prima di procedere.");
  lines.push(r.notice);
  return lines;
}

// ---- progetti ----------------------------------------------------------------------------------------------------------------

export interface OccurrenceView { id: string; composition: string; title: string | null; songTitle: string | null; notes: string; pin: string; group: string | null; locked: boolean; offline: boolean }
export interface ProjectView { id: string; name: string; profile: string; frozen: boolean; versioned: boolean; groups: [string, string][]; occurrences: OccurrenceView[]; namedVersions: [string, string][] }
export interface OccurrenceRow { id: string; position: number; label: string; context: string }

/** Il titolo di un'occorrenza: quello che il progetto le dà, altrimenti quello del brano, altrimenti l'identificativo. */
export function projectOccurrenceLabel(o: OccurrenceView): string {
  const base = o.title?.trim() || o.songTitle?.trim() || o.composition;
  return o.pin === "missing" ? `${base} (brano mancante)` : base;
}

function pinText(pin: string): string {
  if (pin === "missing") return "revisione mancante";
  if (pin.startsWith("revision:")) return `revisione ${pin.slice("revision:".length, "revision:".length + 12)}`;
  return "senza versione";
}

/** Un brano che compare due volte ha due righe, e ciascuna dice dove sta: posizione, gruppo, revisione, note. */
export function occurrenceRows(p: ProjectView): OccurrenceRow[] {
  const groupName = (id: string | null) => p.groups.find(([g]) => g === id)?.[1] ?? null;
  return p.occurrences.map((o, i) => {
    const parts = [`${i + 1} di ${p.occurrences.length}`, groupName(o.group), pinText(o.pin), o.locked ? "bloccato" : null, o.offline ? "offline" : null, o.notes.trim() ? o.notes.trim().slice(0, 60) : null];
    return { id: o.id, position: i + 1, label: projectOccurrenceLabel(o), context: parts.filter(Boolean).join(" · ") };
  });
}
