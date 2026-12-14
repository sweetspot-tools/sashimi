// Raccolta personale: accordature e preset di partitura. Vive in un file nella cartella dati
// dell'applicazione (nel browser di sviluppo, in localStorage).
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Song } from "./model";

export interface SavedTuning { family: string; name: string; strings: number[] }
export interface Template { name: string; song: Song }
interface Library { version: 1; tunings: SavedTuning[]; templates: Template[] }
const KEY = "sashimi.library";
export let library: Library = { version: 1, tunings: [], templates: [] };

export async function readLibrary() {
  const text = isTauri() ? await invoke<string | null>("library_load") : localStorage.getItem(KEY);
  if (!text) return void (library = { version: 1, tunings: [], templates: [] });
  const bad = () => new Error("Il file dei preset personali non è leggibile: non lo modifico per non perdere quelli che contiene.");
  let l: Library;
  try { l = JSON.parse(text); } catch { throw bad(); }
  if (l?.version !== 1 || !Array.isArray(l.tunings) || !Array.isArray(l.templates)) throw bad();
  library = l;
}
/** Rilegge prima di scrivere, così due finestre aperte non si cancellano i preset a vicenda. */
export async function changeLibrary(change: (l: Library) => void) {
  await readLibrary();
  const next = structuredClone(library);
  change(next);
  if (isTauri()) await invoke("library_save", { text: JSON.stringify(next) }); else localStorage.setItem(KEY, JSON.stringify(next));
  library = next;
}
export const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Aggiunge o, a parità di nome, sostituisce. */
export function put<T extends { name: string }>(list: T[], item: T, same = (x: T) => x.name === item.name) {
  const i = list.findIndex(same);
  if (i < 0) list.push(item); else list[i] = item;
}

/** Copia con tracce e impostazioni ma nessuna nota. */
export function blank(song: Song, structure: boolean): Song {
  const s = structuredClone(song), first = s.bars[0];
  s.title = "";
  s.artist = "";
  if (!structure) s.bars = Array.from({ length: 8 }, (_, i) => ({ ts: [...first.ts] as [number, number], key: first.key, ...(i ? {} : { tempo: first.tempo ?? 120 }) }));
  for (const t of s.tracks) t.bars = s.bars.map(() => [[]]);
  return s;
}
