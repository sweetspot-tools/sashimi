// Il catalogo degli artisti: un indice locale che si interroga senza rete. Un nome che non c'è si accetta come testo libero.
// L'affinità con altri artisti è una porta facoltativa, spenta di partenza: senza, non parte nessuna richiesta.
import { Suggestion } from "./profile";

export interface ArtistEntry { name: string; genres: string[] }
export interface AffinityPort { related(names: string[]): Promise<string[]> }

/** Il nome come lo si confronta: senza accenti, maiuscole e spazi in più. */
export const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
/** Come `fold`, e senza punteggiatura: chi scrive "attack attack" trova "Attack Attack!". */
const key = (s: string): string => fold(s).replace(/[^\p{L}\p{N} ]+/gu, "").replace(/\s+/g, " ").trim();

/** Prima chi comincia con la ricerca, poi chi ha una parola che comincia così, poi chi la contiene. A parità, l'ordine del catalogo. */
export function search(index: ArtistEntry[], q: string, limit = 8): ArtistEntry[] {
  const needle = key(q);
  if (!needle) return [];
  const ranked: { a: ArtistEntry; rank: number; at: number }[] = [];
  index.forEach((a, at) => {
    const name = key(a.name);
    const rank = name.startsWith(needle) ? 0 : name.split(" ").some(w => w.startsWith(needle)) ? 1 : name.includes(needle) ? 2 : -1;
    if (rank >= 0) ranked.push({ a, rank, at });
  });
  return ranked.sort((x, y) => x.rank - y.rank || x.at - y.at).slice(0, limit).map(r => r.a);
}

/** Un nome scritto a mano. Se il catalogo lo conosce esattamente ne prende grafia e generi, altrimenti resta com'è, senza generi. */
export function asEntry(name: string, index: ArtistEntry[] = []): ArtistEntry | null {
  const n = name.trim();
  if (!n) return null;
  const known = index.find(a => key(a.name) === key(n));
  return known ? { name: known.name, genres: [...known.genres] } : { name: n, genres: [] };
}

/** Ciò che un artista del catalogo propone: lui e i suoi generi, da confermare uno per uno. */
export const suggestionsFor = (e: ArtistEntry): Suggestion[] => [
  { source: "catalog", kind: "artist", name: e.name },
  ...e.genres.map((g): Suggestion => ({ source: "catalog", kind: "genre", name: g })),
];

/** Nomi vicini agli artisti dati, se c'è una fonte online scelta. Senza, o se fallisce, niente e nessuna richiesta. */
export async function affinity(port: AffinityPort | undefined, names: string[]): Promise<string[]> {
  if (!port || !names.length) return [];
  try {
    const mine = new Set(names.map(key));
    return (await port.related(names)).filter(n => !mine.has(key(n)));
  } catch { return []; }
}

/** L'indice che viaggia con l'app. Se non si legge il catalogo è vuoto e il testo libero funziona lo stesso. */
export async function loadIndex(fetchFn: (url: string) => Promise<{ ok: boolean; json(): Promise<unknown> }> = u => fetch(u)): Promise<ArtistEntry[]> {
  try {
    const r = await fetchFn("/artists.json");
    if (!r.ok) return [];
    const list = await r.json();
    if (!Array.isArray(list)) return [];
    return list.filter((a): a is ArtistEntry => !!a && typeof a.name === "string" && !!a.name && Array.isArray(a.genres)).map(a => ({ name: a.name, genres: a.genres.filter((g: unknown): g is string => typeof g === "string") }));
  } catch { return []; }
}
