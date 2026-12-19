// Quale suono usa una traccia: la scelta della composizione, altrimenti quella personale, altrimenti il General MIDI sempre presente.
// Pura: non carica banchi e non apre la rete. Un banco mancante non ferma mai l'apertura né la riproduzione.
import { GM_PROGRAM } from "./midirender";
import type { Track } from "./model";

/** Ciò che l'autore ha scelto: un banco e un suono per nome stabile, mai un percorso della sua macchina. */
export interface SoundIntent { bank: string; preset: string; category: string }
/** Ciò che questa macchina ha: banchi installati, scelte personali per strumento o famiglia, elenco curato scaricabile. */
export interface LocalSounds { installed: Set<string>; personal: Record<string, SoundIntent>; catalog: Set<string> }
export type SoundLayer = "composition" | "personal" | "gm";

/** Il banco General MIDI di emergenza: fa parte dell'applicazione, non si installa. */
export const GM_BANK = "gm";

const PLUCKED = new Set(["ukulele", "mandolin", "banjo"]);
/** La famiglia di una traccia, come la pensa chi suona: serve alle scelte personali per famiglia. */
export function categoryOf(track: Track): string {
  if (track.instrument && PLUCKED.has(track.instrument)) return "plucked";
  return track.kind === "electric" || track.kind === "acoustic" ? "guitar" : track.kind;
}

const own = <T,>(o: Record<string, T>, k: string): T | undefined => (Object.hasOwn(o, k) ? o[k] : undefined);
/** Un'indicazione che viene da un file: deve avere un banco e un suono in forma di testo. */
const wellFormed = (x: unknown): x is SoundIntent => !!x && typeof x === "object" && typeof (x as SoundIntent).bank === "string" && (x as SoundIntent).bank !== "" && typeof (x as SoundIntent).preset === "string";

/** Solo gli identificatori dell'elenco curato si scaricano da soli: mai un indirizzo, anche se qualcuno lo avesse scritto nell'elenco. */
const SAFE_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const isDownloadable = (bank: string, catalog: Set<string>): boolean => typeof bank === "string" && SAFE_ID.test(bank) && catalog.has(bank);

/**
 * Il suono da usare e da quale strato viene. `missing` dice quale banco della composizione manca e se si può scaricare:
 * chi mostra l'avviso lo dà una volta sola per banco e non blocca nulla.
 */
export function resolveSound(intent: SoundIntent | undefined, track: Track, local: LocalSounds): { use: SoundIntent; layer: SoundLayer; missing?: { bank: string; downloadable: boolean } } {
  const has = (bank: string) => bank === GM_BANK || local.installed.has(bank), want = wellFormed(intent) ? intent : undefined;
  if (want && has(want.bank)) return { use: { ...want }, layer: "composition" };
  const missing = want ? { bank: want.bank, downloadable: isDownloadable(want.bank, local.catalog) } : undefined, category = want?.category ?? categoryOf(track);
  for (const key of [track.instrument, track.kind, categoryOf(track)]) {
    const mine = key === undefined ? undefined : own(local.personal, key);
    if (wellFormed(mine) && has(mine.bank)) return { use: { ...mine }, layer: "personal", ...(missing ? { missing } : {}) };
  }
  const program = (track.instrument === undefined ? undefined : own(GM_PROGRAM, track.instrument)) ?? own(GM_PROGRAM, track.kind) ?? 0;
  return { use: { bank: GM_BANK, preset: `gm:${program}`, category }, layer: "gm", ...(missing ? { missing } : {}) };
}
