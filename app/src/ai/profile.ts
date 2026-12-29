// Il profilo musicale di chi scrive: generi, riferimenti e note restano campi separati, si includono per conversazione
// e un suggerimento entra solo dopo una conferma. Nulla qui apre una connessione: le fonti stanno dietro `ImportPort`.
import { changeStore, loadStore, redact } from "./store";
import { ProfileBlock } from "./modes";

export interface Profile { genres: string[]; artists: { name: string; why?: string }[]; notes: string }
export interface Suggestion { source: "catalog" | "streaming" | "folder"; kind: "artist" | "genre"; name: string }
export type { ProfileBlock };
export interface ImportPort { available(): boolean; fetch(): Promise<Suggestion[]> }

export const MAX_GENRES = 20, MAX_ARTISTS = 30, MAX_NAME = 80, MAX_WHY = 200, MAX_NOTES = 1000;
export const reset = (): Profile => ({ genres: [], artists: [], notes: "" });

const word = (s: unknown, max: number): string => (typeof s === "string" ? redact(s.trim()).slice(0, max) : "");
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export const setGenres = (p: Profile, genres: string[]): Profile => {
  const out: string[] = [];
  for (const g of genres) { const n = word(g, MAX_NAME); if (n && !out.some(x => same(x, n)) && out.length < MAX_GENRES) out.push(n); }
  return { ...p, genres: out };
};
export const setNotes = (p: Profile, notes: string): Profile => ({ ...p, notes: word(notes, MAX_NOTES) });
export function addArtist(p: Profile, name: string, why?: string): Profile {
  const n = word(name, MAX_NAME), w = word(why, MAX_WHY);
  if (!n || p.artists.some(a => same(a.name, n)) || p.artists.length >= MAX_ARTISTS) return p;
  return { ...p, artists: [...p.artists, { name: n, ...(w ? { why: w } : {}) }] };
}
export const clearField = (p: Profile, field: keyof Profile): Profile => ({ ...p, [field]: field === "notes" ? "" : [] });

/** Solo ciò che la musicista ha scelto entra nel profilo. Ciò che c'è già non cambia mai. */
export function confirm(p: Profile, picked: Suggestion[]): Profile {
  let out = { ...p, genres: [...p.genres], artists: p.artists.map(a => ({ ...a })) };
  for (const s of picked) {
    if (s.kind === "artist") out = addArtist(out, s.name);
    else out = setGenres(out, [...out.genres, s.name]);
  }
  return out;
}

/** Ciò che parte con la richiesta. Un profilo escluso, o ancora vuoto, non manda nulla. */
export function toBlock(p: Profile, include: boolean): ProfileBlock | undefined {
  if (!include) return undefined;
  const notes = p.notes.trim();
  if (!p.genres.length && !p.artists.length && !notes) return undefined;
  return { genres: [...p.genres], artists: p.artists.map(a => ({ ...a })), ...(notes ? { notes } : {}) };
}

/** Ripara ciò che si legge dal disco: un campo sbagliato diventa vuoto, mai un errore. */
export function normalize(raw: unknown): Profile {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  let p = reset();
  if (Array.isArray(r.genres)) p = setGenres(p, r.genres.filter((g): g is string => typeof g === "string"));
  if (Array.isArray(r.artists)) for (const a of r.artists) if (a && typeof a === "object" && typeof (a as { name?: unknown }).name === "string") p = addArtist(p, (a as { name: string }).name, typeof (a as { why?: unknown }).why === "string" ? (a as { why: string }).why : undefined);
  if (typeof r.notes === "string") p = setNotes(p, r.notes);
  return p;
}

export const unavailableImport: ImportPort = {
  available: () => false,
  fetch: () => Promise.reject(new Error("L'importazione da un servizio di streaming richiede una connessione supportata, che ancora non c'è")),
};

/* ---------- sul dispositivo, accanto alle conversazioni ---------- */
export async function loadProfile(): Promise<{ profile: Profile; onboarded: boolean }> {
  const s = await loadStore();
  return { profile: normalize(s.profile), onboarded: s.onboarded === true };
}
export async function saveProfile(profile: Profile, onboarded: boolean): Promise<void> {
  await changeStore(s => ({ ...s, profile: normalize(profile), onboarded }));
}
/** "Salta": il passo non si ripropone e il profilo che c'è già resta com'è. Non apre nessuna connessione. */
export async function skipOnboarding(): Promise<void> {
  await changeStore(s => ({ ...s, profile: normalize(s.profile), onboarded: true }));
}
