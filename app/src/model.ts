// Modello in memoria del prototipo di interfaccia. Il modello definitivo
// (Spec 001) vivrà nel core Rust; qui serve a dare effetto reale ai comandi.

export const Q = 20160; // unità per semiminima: divisibile per 64esimi, terzine, quintine, settimine

export type Duration = 1 | 2 | 4 | 8 | 16 | 32 | 64;
export type Slide = "shift" | "legato" | "in" | "out";

import type { PrintSettings } from "./printing";
import type { OpaqueBlock } from "./opaque";
import type { ThreadStore } from "./history/comments";

export interface Note {
  id?: string; // identità stabile della nota: la cronologia e i commenti la citano al posto della posizione
  s: number; // corda, 0 = la più acuta
  f: number;
  tie?: boolean;
  dead?: boolean;
  ghost?: boolean;
  accent?: "accent" | "heavy";
  staccato?: boolean;
  letRing?: boolean;
  palmMute?: boolean;
  hopo?: boolean;
  slide?: Slide;
  bend?: number; // quarti di tono
  vibrato?: "slight" | "wide";
  harmonic?: "natural" | "artificial" | "pinch" | "tap" | "semi";
  trill?: boolean;
  flip?: boolean; // grafia enarmonica alternativa
  unassigned?: number; // altezza MIDI senza corda né tasto sullo strumento di arrivo: resta visibile e diagnosticata
}

export interface Beat {
  id?: string; // identità stabile del movimento
  d: Duration;
  dots?: number;
  tup?: [number, number];
  notes: Note[]; // vuoto = tempo senza note
  rest?: true; // pausa scritta dall'utente: il tempo vuoto per cancellazione non la ha
  dyn?: string;
  text?: string;
  chord?: string;
  stroke?: "down" | "up";
  hand?: "tap" | "slap" | "pop";
  tremolo?: number;
  grace?: number; // tasto dell'acciaccatura
  fermata?: boolean;
  hairpin?: "cresc" | "dim";
}

export interface Bar {
  id?: string; // identità stabile della battuta: le modifiche degli esperimenti la citano al posto della posizione
  ts: [number, number];
  key: number; // quinte, -7..7
  section?: string;
  link?: string; // le sezioni con lo stesso valore sono occorrenze collegate
  apart?: string[]; // sulla prima battuta di un'occorrenza collegata: id delle tracce che per lei non seguono le altre occorrenze
  frozen?: true; // sulla prima battuta di una sezione: la sua definizione non si modifica finché non si sblocca
  tempo?: number;
  /** L'unità metronomica di `tempo` e di `tempoRamp`: assente vuol dire la semiminima. */
  tempoUnit?: { d: Duration; dots?: 0 | 1 };
  /** Rampa lineare dal tempo in vigore all'inizio della battuta a questo valore alla sua fine. */
  tempoRamp?: number;
  /** Battuta in levare: contiene solo il suo contenuto, il metro scritto nomina la griglia. */
  pickup?: true;
  /** Segnaposto con nome; con `markerEnd` copre un intervallo, ma nel file esce solo il suo inizio. */
  marker?: string;
  /** Indice della battuta in cui finisce un segnaposto d'intervallo. */
  markerEnd?: number;
  repeatStart?: boolean;
  repeatEnd?: number;
  ending?: number[]; // volte in cui si suona
  double?: boolean;
  sign?: "segno" | "coda";
  /** Scala dell'assistente (Spec 010): vale da questa battuta fino al prossimo evento di scala. È indipendente dall'armatura. */
  scale?: { tonic: number; id: string };
}

export type Clef = "G" | "F" | "G8" | "F8" | "P";
export type Show = "both" | "staff" | "tab";

export interface Track {
  /** Identità stabile della traccia: serve a ricordare quali tracce un'occorrenza tiene a parte. */
  id: string;
  name: string;
  kind: "electric" | "acoustic" | "bass" | "keys" | "drums";
  instrument?: string; // voce del catalogo strumenti, se scelta
  strings: number[]; // MIDI, dalla più acuta
  capo: number;
  /** Semitoni tra l'altezza scritta e quella che suona (uno strumento traspositore): assente vale 0. */
  transpose?: number;
  clef: Clef;
  color: string;
  /** Come la traccia si mostra all'apertura. Ciò che si vede davvero lo sceglie chi lavora (`workspace.ts:showOf`). */
  show: Show;
  /** Che cosa la traccia sa mostrare. Assente: lo dice il tipo (una tastiera ha solo il rigo). */
  supports?: Show[];
  volume: number;
  pan: number;
  mute: boolean;
  solo: boolean;
  visible: boolean;
  bars: Beat[][][]; // [misura][voce][beat]
}

export interface Song {
  title: string;
  artist: string;
  bars: Bar[];
  tracks: Track[];
  /** Dati della sorgente non interpretati, per un giro di andata e ritorno nello stesso formato. */
  opaque?: OpaqueBlock[];
  /** Commenti e discussioni: contenuto condiviso del documento, mai musica. Le esportazioni non li ricevono (`stripForExport`). */
  comments?: ThreadStore;
  /** Nota creativa del brano per chi lo scrive (stile, intenzioni): contenuto del documento, mai musica. L'assistente la include solo se l'utente non la esclude. */
  note?: string;
  /** Come stanno le battute delle tracce: insieme ("shared", di partenza) o in gruppi indipendenti. Assente vuol dire insieme. */
  structure?: "shared" | "independent";
  /** I gruppi di tracce con battute proprie; arrivano con il nucleo (Spec 001). Assente: un solo gruppo condiviso. */
  groups?: Group[];
  /** Dove i gruppi indipendenti si allineano; arrivano con il nucleo (Spec 001). */
  anchors?: SyncAnchor[];
  /** Come si stampa: carta, margini, scala, che cosa e come. Sta nel documento. */
  print?: PrintSettings;
}

/** Un gruppo di tracce con la propria impaginazione in battute. */
export interface Group { id: string; ts: [number, number]; bars: number; /** Le tracce del gruppo, per posizione. */ tracks?: number[] }
/** Un punto in cui i gruppi si allineano: per ogni gruppo, l'indice della battuta che comincia lì. */
export interface SyncAnchor { at: Record<string, number> }

export const beatTicks = (b: Beat) => {
  let t = (Q * 4) / b.d;
  if (b.dots === 1) t = (t * 3) / 2;
  if (b.dots === 2) t = (t * 7) / 4;
  return b.tup ? (t * b.tup[1]) / b.tup[0] : t;
};
// arrotondato: undicine e tredicine non cadono su unità intere
export const voiceTicks = (v?: Beat[]) => Math.round((v ?? []).reduce((a, b) => a + beatTicks(b), 0));
/** Fa delle battute da..a un solo ritornello suonato `times` volte. Con meno di 2 esecuzioni lo toglie. I segni di ritornello interni all'area spariscono. */
export function setRepeat(bars: Bar[], from: number, to: number, times: number) {
  for (let i = from; i <= to; i++) { delete bars[i].repeatStart; delete bars[i].repeatEnd; }
  if (times > 1) { bars[from].repeatStart = true; bars[to].repeatEnd = times; }
}
export const barTicks = (b: Bar) => (Q * 4 * b.ts[0]) / b.ts[1];

/** Battiti al minuto riferiti alla semiminima, a partire dal valore dato nell'unità indicata. */
export function quarterBpm(bpm: number, unit?: Bar["tempoUnit"]): number {
  if (!unit) return bpm;
  const quarters = (4 / unit.d) * (unit.dots === 1 ? 1.5 : 1);
  return bpm * quarters;
}

/** Durata che una battuta occupa davvero: quella nominale, o il contenuto più lungo se è in levare. */
export function barContentTicks(song: Song, bar: number): number {
  const b = song.bars[bar];
  if (!b?.pickup) return b ? barTicks(b) : 0;
  let longest = 0;
  for (const tr of song.tracks) for (const v of tr.bars[bar] ?? []) longest = Math.max(longest, voiceTicks(v));
  return longest;
}

const NOTE_NAMES = ["Do", "Do♯", "Re", "Mi♭", "Mi", "Fa", "Fa♯", "Sol", "La♭", "La", "Si♭", "Si"];
export const pitchName = (m: number) => NOTE_NAMES[((m % 12) + 12) % 12];
export const KEY_NAMES: [number, string][] = [
  [0, "Do maggiore / La minore"], [1, "Sol maggiore / Mi minore"], [2, "Re maggiore / Si minore"],
  [3, "La maggiore / Fa♯ minore"], [4, "Mi maggiore / Do♯ minore"], [5, "Si maggiore / Sol♯ minore"],
  [6, "Fa♯ maggiore / Re♯ minore"], [7, "Do♯ maggiore / La♯ minore"],
  [-1, "Fa maggiore / Re minore"], [-2, "Si♭ maggiore / Sol minore"], [-3, "Mi♭ maggiore / Do minore"],
  [-4, "La♭ maggiore / Fa minore"], [-5, "Re♭ maggiore / Si♭ minore"], [-6, "Sol♭ maggiore / Mi♭ minore"],
  [-7, "Do♭ maggiore / La♭ minore"],
];

export const fretted = (t: Track) => t.kind !== "drums" && t.kind !== "keys";
export const midiOf = (t: Track, n: Note) => n.unassigned ?? t.strings[n.s] + t.capo + n.f;
/** L'altezza che suona, dopo la trasposizione dello strumento: è quella che l'analisi armonica legge. */
export const soundingMidi = (t: Track, n: Note) => midiOf(t, n) + (t.transpose ?? 0);
/** Corda e tasto per un'altezza, tra le corde non in `used`, col tasto più vicino a `near`. Nullo se nessuna corda la raggiunge. */
export function placeMidi(midi: number, t: Track, used: number[], near: number): { s: number; f: number } | null {
  const free = t.strings.map((_, s) => s).filter(s => !used.includes(s));
  if (!fretted(t)) return free.length ? { s: free[0], f: midi } : null;
  return free.map(s => ({ s, f: midi - t.strings[s] - t.capo })).filter(p => p.f >= 0 && p.f <= 24).sort((a, c) => Math.abs(a.f - near) - Math.abs(c.f - near))[0] ?? null;
}
/** Batteria: nota MIDI e nome, dall'alto in basso nel piano roll. */
export const DRUM_KIT: [number, string][] = [
  [49, "Crash"], [57, "Crash 2"], [55, "Splash"], [52, "China"], [51, "Ride"], [53, "Campana ride"], [46, "Hi-hat aperto"], [42, "Hi-hat chiuso"], [44, "Hi-hat pedale"],
  [50, "Tom alto"], [47, "Tom medio"], [45, "Tom basso"], [43, "Tom grave"], [41, "Timpano"], [56, "Campanaccio"], [37, "Rimshot"], [38, "Rullante"], [36, "Cassa"],
];
export const drumName = (m: number) => DRUM_KIT.find(d => d[0] === m)?.[1] ?? `Percussione ${m}`;

export const TRACK_COLORS = ["#7b5cc4", "#d9705a", "#3f8fb5", "#c99a2e", "#4d9a6a", "#b8578f"];

/** Dà un id alle tracce che non ne hanno, per esempio quelle lette da un file. */
/** Il brano ha la forma che il resto dell'applicazione dà per scontata? Un file ben formato come JSON ma sbagliato qui non deve arrivare allo stato. */
export function shapeError(song: unknown): string | null {
  const s = song as Partial<Song> | null;
  if (!s || typeof s !== "object" || typeof s.title !== "string" || typeof s.artist !== "string" || !Array.isArray(s.bars) || !Array.isArray(s.tracks))
    return "Il file non contiene un brano valido.";
  if (s.bars.some(b => !b || typeof b !== "object" || !Array.isArray((b as { ts?: unknown }).ts))) return "Il file contiene battute non valide.";
  for (const t of s.tracks) {
    if (!t || typeof t !== "object" || !Array.isArray(t.bars) || t.bars.length !== s.bars.length || !Array.isArray(t.strings) || t.bars.some(b => !Array.isArray(b)))
      return "Il file contiene una traccia non valida.";
  }
  return null;
}

export const newId = () => Math.random().toString(36).slice(2, 10).padEnd(8, "0");
/** Visita tutto ciò che porta un'identità: battute, tracce, movimenti e note, nell'ordine del brano. */
export function eachIdentified(song: Song, f: (x: { id?: string }) => void) {
  for (const b of song.bars) f(b);
  for (const t of song.tracks) f(t);
  for (const t of song.tracks) for (const cell of t.bars) for (const voice of cell) for (const b of voice) { f(b); for (const n of b.notes) f(n); }
}
/** Vero se qualcosa non ha ancora identità: è il controllo economico che dice se serve `ensureIds`. */
export function unidentified(song: Song): boolean {
  let missing = false;
  eachIdentified(song, x => { if (!x.id) missing = true; });
  return missing;
}
/**
 * Dà un'identità a ogni battuta, traccia, movimento e nota che non ne ha. Chi ripete l'identità di un altro ne riceve una nuova.
 * Di norma la tiene il primo in ordine; `keep` indica gli oggetti che c'erano già prima della modifica, e quelli hanno la precedenza:
 * una copia messa prima dell'originale non gli ruba l'identità. Le identità sono uniche in tutto il brano, di qualunque genere.
 */
export function ensureIds(song: Song, keep?: Set<object>) {
  // via rapida, quasi sempre: nessun duplicato, si dà solo un'identità a chi non l'ha
  const used = new Set<string>(), missing: { id?: string }[] = [];
  let repeated = false;
  const see = (x: { id?: string }) => { const id = x.id; if (!id) missing.push(x); else if (used.has(id)) repeated = true; else used.add(id); };
  for (const b of song.bars) see(b);
  for (const t of song.tracks) { see(t); for (const cell of t.bars) for (const voice of cell) for (const b of voice) { see(b); for (const n of b.notes) see(n); } }
  if (!repeated) {
    for (const x of missing) { do x.id = newId(); while (used.has(x.id)); used.add(x.id); }
    return;
  }
  // via lenta: chi ripete l'identità di un altro la perde, e `keep` dice chi è l'altro
  const owner = new Map<string, object>();
  if (keep) eachIdentified(song, x => { if (x.id && keep.has(x) && !owner.has(x.id)) owner.set(x.id, x); });
  eachIdentified(song, x => { if (x.id && !owner.has(x.id)) owner.set(x.id, x); });
  const fix: { id?: string }[] = [];
  eachIdentified(song, x => { if (!x.id || owner.get(x.id) !== x) fix.push(x); });
  for (const x of fix) { do x.id = newId(); while (owner.has(x.id)); owner.set(x.id, x); }
}

export function newTrack(kind: Track["kind"], name: string, bars: number, color: string): Track {
  return {
    id: Math.random().toString(36).slice(2, 10), name, kind, color, capo: 0, show: kind === "keys" ? "staff" : "both", volume: 80, pan: 0,
    mute: false, solo: false, visible: true,
    // tastiere e batteria non hanno corde: il "tasto" è direttamente la nota MIDI
    strings: kind === "keys" ? Array(10).fill(0) : kind === "drums" ? Array(6).fill(0) : kind === "bass" ? [43, 38, 33, 28] : [64, 59, 55, 50, 45, 40],
    clef: kind === "bass" ? "F8" : kind === "drums" ? "P" : kind === "keys" ? "G" : "G8",
    bars: Array.from({ length: bars }, () => [[]]),
  };
}

export function emptySong(): Song {
  const bars: Bar[] = Array.from({ length: 8 }, () => ({ ts: [4, 4], key: 0 }));
  bars[0].tempo = 120;
  return { title: "Senza titolo", artist: "", bars, tracks: [newTrack("electric", "Chitarra", 8, TRACK_COLORS[0])] };
}

/* ---------- brano dimostrativo ---------- */

// "6/0 5/2" = corda/tasto, corde numerate come le pensa un chitarrista (1 = più acuta)
function b(d: Duration, notes = "", beat: Partial<Beat> = {}, note: Partial<Note> = {}): Beat {
  return {
    d, ...beat,
    notes: notes.split(" ").filter(Boolean).map(x => {
      const [s, f] = x.split("/");
      return { s: +s - 1, f: +f, ...note };
    }),
  };
}

export function demoSong(): Song {
  const N = 16;
  const bars: Bar[] = Array.from({ length: N }, () => ({ ts: [4, 4], key: 1 }));
  Object.assign(bars[0], { section: "Intro", tempo: 108 });
  Object.assign(bars[4], { section: "Strofa", repeatStart: true });
  Object.assign(bars[7], { repeatEnd: 2 });
  Object.assign(bars[8], { section: "Ritornello", tempo: 116 });
  Object.assign(bars[12], { section: "Solo" });

  const pm = { palmMute: true };
  const rhythm = newTrack("electric", "Chitarra ritmica", N, TRACK_COLORS[0]);
  const riff = (tail: Beat[], dyn?: string): Beat[] => [
    b(8, "6/0", { dyn }, pm), b(16, "6/0", {}, pm), b(16, "6/0", {}, pm), b(8, "5/2 4/2", {}, { accent: "accent" }), b(8, "6/0", {}, pm),
    ...tail,
  ];
  const tailA = () => [b(8, "6/3", {}, { hopo: true }), b(8, "6/5"), b(4, "5/2 4/2", {}, { vibrato: "slight" })]; // ogni battuta ha i suoi oggetti: le identità non si dividono tra battute
  const tailB = () => [b(8, "5/5 4/5"), b(8, "5/3 4/3", {}, { slide: "shift" }), b(4, "5/5 4/5")];
  for (let m = 0; m < 4; m++) rhythm.bars[m] = [riff(m % 2 ? tailB() : tailA(), m ? undefined : "f")];
  const arp = (chord: string, n: string[]): Beat[] =>
    n.map((x, i) => b(8, x, i ? {} : { chord, ...(chord === "Em9" ? { dyn: "mp" } : {}) }, { letRing: true }));
  rhythm.bars[4] = [arp("Em9", ["6/0", "5/2", "4/4", "3/0", "2/0", "3/0", "4/4", "5/2"])];
  rhythm.bars[5] = [arp("Cmaj7", ["5/3", "4/2", "3/0", "2/0", "1/0", "2/0", "3/0", "4/2"])];
  rhythm.bars[6] = [arp("G", ["6/3", "4/0", "3/0", "2/0", "1/3", "2/0", "3/0", "4/0"])];
  rhythm.bars[7] = [arp("D/F♯", ["6/2", "4/0", "3/2", "2/3", "1/2", "2/3", "3/2", "4/0"])];
  const pow = (chord: string, n: string, n2: string): Beat[] => [
    b(4, n, { chord, dots: 1, stroke: "down", ...(chord === "E5" ? { dyn: "ff" } : {}) }, { accent: "accent" }), b(8, n, { stroke: "up" }),
    b(8), b(8, n2, {}, pm), b(8, n2, {}, pm), b(8, n, { stroke: "up" }),
  ];
  rhythm.bars[8] = [pow("E5", "6/0 5/2 4/2", "6/0")];
  rhythm.bars[9] = [pow("C5", "5/3 4/5 3/5", "5/3")];
  rhythm.bars[10] = [pow("G5", "6/3 5/5 4/5", "6/3")];
  rhythm.bars[11] = [pow("D5", "5/5 4/7 3/7", "5/5")];
  for (let m = 12; m < 15; m++) rhythm.bars[m] = [riff(m % 2 ? tailB() : tailA())];
  rhythm.bars[15] = [[b(1, "6/0 5/2 4/2", { chord: "E5", fermata: true })]];

  const lead = newTrack("electric", "Chitarra solista", N, TRACK_COLORS[1]);
  lead.bars[8] = [[b(2, "2/12", { dyn: "f" }, { vibrato: "wide" }), b(4, "2/15", {}, { bend: 4 }), b(4, "2/12")]];
  lead.bars[9] = [[b(2, "2/13"), b(4, "1/12"), b(4, "2/13", {}, { slide: "legato" })]];
  lead.bars[10] = [[b(1, "2/12", {}, { vibrato: "wide" })]];
  lead.bars[11] = [[b(2, "3/14"), b(2, "3/14", {}, { tie: true })]];
  const t3 = { tup: [3, 2] as [number, number] };
  lead.bars[12] = [[
    b(8, "3/14", { dyn: "ff" }, { bend: 4 }), b(8, "2/12"), b(8, "1/12"), b(8, "2/15", {}, { hopo: true }),
    b(8, "2/12", t3), b(8, "3/14", t3, { hopo: true }), b(8, "3/12", t3), b(4, "4/14", {}, { vibrato: "wide" }),
  ]];
  lead.bars[13] = [[
    b(16, "4/12", {}, { hopo: true }), b(16, "4/14"), b(16, "3/12", {}, { hopo: true }), b(16, "3/14"),
    b(16, "2/12", {}, { hopo: true }), b(16, "2/15"), b(16, "1/12", {}, { hopo: true }), b(16, "1/15"), b(2, "1/15", {}, { bend: 4, vibrato: "wide" }),
  ]];
  lead.bars[14] = [[
    b(8, "1/12", { hand: "tap" }, { hopo: true }), b(8, "1/15"), b(4, "2/12", {}, { harmonic: "pinch" }),
    b(4, "2/0", {}, { dead: true }), b(4, "3/14", {}, { slide: "out" }),
  ]];
  lead.bars[15] = [[b(1, "3/9", { fermata: true }, { vibrato: "wide" })]];

  const bass = newTrack("bass", "Basso", N, TRACK_COLORS[2]);
  const line = (s: number, f: number, s2: number, f2: number): Beat[] => [
    b(8, `${s}/${f}`), b(8, `${s}/${f}`), b(8), b(8, `${s}/${f}`), b(8, `${s2}/${f2}`), b(8, `${s}/${f}`), b(4, `${s2}/${f2}`),
  ];
  const roots: [number, number, number, number][] = [
    [4, 0, 3, 2], [4, 0, 4, 3], [4, 0, 3, 2], [4, 0, 4, 5], [4, 0, 3, 2], [3, 3, 2, 2], [4, 3, 3, 5], [4, 2, 2, 0],
    [4, 0, 3, 2], [3, 3, 2, 5], [4, 3, 3, 5], [3, 5, 2, 7], [4, 0, 3, 2], [4, 0, 4, 3], [4, 0, 3, 2],
  ];
  roots.forEach((r, m) => (bass.bars[m] = [line(...r)]));
  bass.bars[15] = [[b(1, "4/0", { fermata: true })]];

  const piano = newTrack("keys", "Pianoforte", N, TRACK_COLORS[4]);
  const ch = (d: Duration, ...m: number[]): Beat => ({ d, notes: m.map((f, i) => ({ s: m.length - 1 - i, f })) });
  const chords = [[64, 67, 71], [64, 67, 72], [62, 67, 71], [62, 66, 69]];
  for (let m = 4; m < 12; m++) {
    const c = chords[m % 4];
    piano.bars[m] = [m < 8 ? [ch(2, ...c), ch(4, c[1]), ch(4, c[2])] : [ch(4, ...c), ch(8, c[0]), ch(8, c[1]), ch(4, ...c), ch(4, c[2])]];
  }
  piano.bars[15] = [[{ ...ch(1, 64, 67, 71), fermata: true }]];

  const drums = newTrack("drums", "Batteria", N, TRACK_COLORS[3]);
  for (let m = 0; m < 15; m++) {
    const cym = m >= 8 && m < 12 ? 51 : 42;
    drums.bars[m] = [
      Array.from({ length: 8 }, (_, i) => b(8, (i === 0 && m % 4 === 0 ? "1/49" : `1/${cym}`) + (i === 2 || i === 6 ? " 3/38" : ""))),
      [b(4, "6/36"), b(4), b(8, "6/36"), b(8, "6/36"), b(4)],
    ];
  }
  drums.bars[15] = [[b(1, "1/49 6/36", { fermata: true })]];
  const song: Song = { title: "Bassa marea", artist: "Brano dimostrativo", bars, tracks: [rhythm, lead, piano, bass, drums] };
  ensureIds(song);
  return song;
}
