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
