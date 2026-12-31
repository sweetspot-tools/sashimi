// Il compositore della richiesta: tutto ciò che si sceglie prima di inviare, e il riepilogo di ciò che parte davvero.
// Funzioni pure sullo stato mostrato; la finestra (composer-ui.ts) le chiama e disegna il risultato.
import { Song } from "../model";
import { Conversation, Reusable, filterFor, reuseHistory, reusedIn } from "./conversation";
import { Destination } from "./connector";
import { ComposedRequest, composeRequest } from "./context";
import { Extra, MODE_LABEL, Mode, Preset, ProfileBlock } from "./modes";
import { NoteBlock, ProjectRef, noteBlocks } from "./notes";
import { structureTarget } from "./structure";
import { BarRange, Position, Scope, Target, TimeChoice, authorizeNewTrack, defaultScope, initialTarget, rangeFor, widenRead } from "./scope";

export interface ComposerState {
  mode: Mode; preset?: string; presetMode?: Mode; instruction: string; scope: Scope; target: Target;
  destination: Destination | null; notes: NoteBlock[]; extra: Extra[]; includeProfile: boolean; reused: string[];
  /** Quante tracce ha il brano: serve a non accettare una traccia che non esiste. */
  trackCount: number;
  /** Se c'è un profilo con qualcosa dentro: senza, "incluso" direbbe il falso. Non detto vuol dire non lo so. */
  hasProfile?: boolean;
  /** Cosa si era scelto prima della revisione dell'intero brano, da riportare quando si torna a un'altra modalità. */
  before?: { scope: Scope; target: Target };
  /** Le richieste passate, per ricalcolare il riuso quando si cambia ambito prima di inviare. */
  history?: Reusable[];
}
export interface Summary { lines: string[]; canSend: boolean; blocking: string[] }
export interface ComposerOptions { opener?: ProjectRef | null; chosen?: ProjectRef | null; mode?: Mode; hasProfile?: boolean }

export const TIME_LABEL: Record<TimeChoice, string> = { selection: "Selezione", measure: "Battuta corrente", section: "Sezione corrente", song: "Intero brano" };
const KIND_LABEL = { electric: "chitarra elettrica", acoustic: "chitarra acustica", bass: "basso", keys: "tastiera", drums: "batteria" } as const;
const NO_RANGE: BarRange = { from: 0, to: -1 };

/** La richiesta com'è all'apertura: scelte della conversazione riportate, ambito ricalcolato sulla posizione di adesso. */
export function openComposer(c: Conversation, song: Song, pos: Position, destinations: Destination[], opts: ComposerOptions = {}): ComposerState {
  const scope = defaultScope(song, pos, filterFor(c, song)), target = initialTarget(scope, pos);
  const excluded = new Set<"project" | "song">();
  if (!c.included.project) excluded.add("project");
  if (!c.included.song) excluded.add("song");
  const last = [...c.messages].reverse().find(m => m.request)?.request?.destination;
  const destination = destinations.find(d => d.id === last) ?? (destinations.length === 1 ? destinations[0] : null);
  const state: ComposerState = {
    mode: opts.mode ?? "arrange", instruction: "", scope, target, destination,
    notes: noteBlocks(song, opts.opener ?? null, opts.chosen ?? null, excluded), extra: [],
    includeProfile: c.includeProfile, reused: reusedIn(reuseHistory(c), scope), history: reuseHistory(c), trackCount: song.tracks.length,
    ...(opts.hasProfile === undefined ? {} : { hasProfile: opts.hasProfile }),
  };
  return state.mode === "wholeSong" ? setMode({ ...state, mode: "arrange" }, "wholeSong", song) : state;
}

const clone = (s: ComposerState): ComposerState => structuredClone(s);
/** Il riuso mostrato è sempre quello che l'ambito di adesso comprende. */
const renew = (s: ComposerState): ComposerState => (s.history ? { ...s, reused: reusedIn(s.history, s.scope) } : s);
const barsText = (r: BarRange) => (r.from === r.to ? `battuta ${r.from + 1}` : `battute ${r.from + 1}-${r.to + 1}`);
const sameRange = (a: BarRange, b: BarRange) => a.from === b.from && a.to === b.to;

export function setMode(s: ComposerState, mode: Mode, song?: Song): ComposerState {
  const n = clone(s), was = s.mode; n.mode = mode;
  if (n.preset && n.presetMode !== mode) { delete n.preset; delete n.presetMode; }
  if (mode === "wholeSong" && was !== "wholeSong") {
    // la revisione dell'intero brano legge tutto e non può modificare battute né tracce: solo l'ordine delle sezioni
    n.before = { scope: clone(s).scope, target: clone(s).target };
    n.scope = { ...n.scope, time: "song", read: { from: 0, to: Math.max(0, (song?.bars.length ?? n.scope.read.to + 1) - 1) } };
    n.target = structureTarget();
  } else if (mode !== "wholeSong" && was === "wholeSong" && n.before) {
    n.scope = n.before.scope; n.target = n.before.target; delete n.before;
  }
  return renew(n);
}
/** Un preset deriva sempre da una modalità standard: sceglierlo porta con sé la sua modalità. */
export function setPreset(s: ComposerState, p: Preset | undefined): ComposerState {
  const n = clone(s);
  if (!p) { delete n.preset; delete n.presetMode; return n; }
  n.preset = p.name; n.presetMode = p.mode; n.mode = p.mode;
  return n;
}

/** Cambia il bersaglio o solo ciò che si legge. Leggere l'intero brano non allarga ciò che si può modificare. */
export function setTime(s: ComposerState, time: TimeChoice, song: Song, pos: Position, what: "target" | "read"): ComposerState {
  if (s.mode === "wholeSong") return s; // legge sempre l'intero brano
  if (what === "read") {
    const w = widenRead(s.target, s.scope, time, song, pos);
    return renew({ ...clone(s), scope: w.scope, target: w.target });
  }
  const n = clone(s), range = rangeFor(song, pos, time);
  n.scope = { ...n.scope, time, read: range };
  n.target = { ...n.target, range };
  if (n.target.newTrack && !authorizeNewTrack(n.target)) delete n.target.newTrack;
  return renew(n);
}

export function toggleTrack(s: ComposerState, i: number): ComposerState {
  if (!Number.isInteger(i) || i < 0 || i >= s.trackCount) return s;
  const n = clone(s), whole = s.mode === "wholeSong", flip = (list: number[]) => (list.includes(i) ? list.filter(t => t !== i) : [...list, i].sort((a, b) => a - b));
  n.scope.tracks = flip(n.scope.tracks);
  if (whole) return renew(n);
  n.target.tracks = n.scope.tracks.includes(i) ? [...new Set([...n.target.tracks, i])].sort((a, b) => a - b) : n.target.tracks.filter(t => t !== i);
  return renew(n);
}
export function toggleNote(s: ComposerState, source: "project" | "song"): ComposerState {
  const n = clone(s);
  for (const b of n.notes) if (b.source === source) b.included = !b.included;
  return n;
}
export function toggleProfile(s: ComposerState): ComposerState { return { ...clone(s), includeProfile: !s.includeProfile }; }
export function toggleExtra(s: ComposerState, id: string): ComposerState {
  const n = clone(s);
  for (const e of n.extra) if (e.id === id) e.approved = !e.approved;
  return n;
}
/** Una destinazione si sceglie solo fra quelle offerte: un id sconosciuto la toglie. */
export function chooseDestination(s: ComposerState, id: string, destinations: Destination[]): ComposerState {
  return { ...clone(s), destination: destinations.find(d => d.id === id) ?? null };
}
export function requestNewTrack(s: ComposerState, kind: Target["newTrack"] extends infer N ? (N extends { kind: infer K } ? K : never) : never, name: string, range: BarRange | null): ComposerState {
  if (s.mode === "wholeSong") return s; // la revisione dell'intero brano non aggiunge tracce
  const n = clone(s);
  n.target.newTrack = { kind, name, range: range ? { ...range } : { ...NO_RANGE } };
  return n;
}
export function removeNewTrack(s: ComposerState): ComposerState {
  const n = clone(s); delete n.target.newTrack;
  return n;
}

/** Ciò che la musicista vede accanto a Invia, e ciò che impedisce di inviare. */
export function summary(s: ComposerState, song: Song): Summary {
  const blocking: string[] = [], lines: string[] = [];
  const d = s.destination;
  lines.push(d ? `Destinazione: ${d.label}, ${d.host}, ${d.local ? "su questo computer" : "fuori da questo computer"}` : "Destinazione: nessuna");
  if (!d) blocking.push("Scegli una destinazione prima di inviare");
  lines.push(`Modalità: ${MODE_LABEL[s.mode]}${s.preset ? `, preset «${s.preset}»` : ""}`);
  const same = sameRange(s.scope.read, s.target.range);
  const whole = s.mode === "wholeSong";
  lines.push(whole ? "Bersaglio: solo l'ordine delle sezioni" : `Bersaglio: ${same ? `${TIME_LABEL[s.scope.time]}, ` : ""}${barsText(s.target.range)}`);
  const names = (list: number[]) => list.map(i => song.tracks[i]?.name ?? `traccia ${i + 1}`).join(", ");
  lines.push(`Tracce: ${s.scope.tracks.length ? names(s.scope.tracks) : "nessuna"}`);
  if (!whole && (!s.scope.tracks.length || (!s.target.tracks.length && !s.target.newTrack))) blocking.push("Scegli almeno una traccia da modificare");
  const nt = s.target.newTrack;
  if (nt) {
    lines.push(`Traccia nuova: ${nt.name.trim() || "senza nome"} (${KIND_LABEL[nt.kind]}), ${nt.range.to < nt.range.from ? "nessun intervallo" : barsText(nt.range)}`);
    if (!nt.name.trim()) blocking.push("La traccia nuova non ha un nome");
    else if (nt.range.to < nt.range.from) blocking.push("La traccia nuova non ha un intervallo di tempo: indicalo prima di inviare");
    else if (!authorizeNewTrack(s.target)) blocking.push("L'intervallo della traccia nuova deve stare dentro il bersaglio");
  }
  lines.push(`Lettura: ${TIME_LABEL[s.scope.time]}, ${barsText(s.scope.read)}`);
  const kept = s.notes.filter(n => n.included).map(n => n.label), left = s.notes.filter(n => !n.included).map(n => `esclusa ${n.label}`);
  lines.push(`Note: ${kept.length || left.length ? [...kept, ...left].join("; ") : "nessuna"}`);
  lines.push(`Profilo: ${!s.includeProfile ? "escluso" : s.hasProfile === false ? "nessuno scritto" : "incluso"}`);
  lines.push(`Riuso: ${s.reused.length ? `${s.reused.length} ${s.reused.length === 1 ? "messaggio" : "messaggi"} di questa conversazione` : "nessuno"}`);
  if (s.extra.length) lines.push(`Contesto aggiuntivo: ${s.extra.map(e => `${e.label} (${e.approved ? "approvato" : "non inviato"})`).join("; ")}`);
  return { lines, canSend: blocking.length === 0, blocking };
}

/** La richiesta da inviare, costruita da ciò che è mostrato. Si rifiuta se il riepilogo dice che non si può inviare. */
export function compose(s: ComposerState, song: Song, presets: Preset[], profile: ProfileBlock | undefined): ComposedRequest {
  const sum = summary(s, song);
  if (!sum.canSend) throw new Error(sum.blocking[0]);
  const preset = s.preset ? presets.find(p => p.name === s.preset) : undefined;
  return composeRequest({ song, mode: s.mode, preset, instruction: s.instruction, scope: s.scope, target: s.target, notes: s.notes, extra: s.extra, profile: s.includeProfile ? profile : undefined, reused: s.reused });
}

/** Il testo di una nota come si mostra prima dell'invio: su una riga, tagliato se lungo. Ciò che parte si deve poter leggere. */
export function noteShown(n: NoteBlock): string {
  const one = n.text.replace(/\s+/g, " ").trim();
  return one.length > 200 ? `${one.slice(0, 200)}…` : one;
}

/** Nella revisione le tracce che la versione rivista ha aggiunto fanno parte dell'ambito: il modello deve vederle e poterle riscrivere. */
export function includeFrom(s: ComposerState, first: number, count: number): ComposerState {
  if (s.mode === "wholeSong") return s;
  const n = clone(s), add = (xs: number[]) => { for (let i = first; i < first + count; i++) if (!xs.includes(i)) xs.push(i); xs.sort((a, b) => a - b); };
  add(n.scope.tracks); add(n.target.tracks);
  n.trackCount = Math.max(n.trackCount, first + count);
  return renew(n);
}
