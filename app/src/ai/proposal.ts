// La risposta del provider è un dato non fidato: qui si legge con un elenco chiuso di campi e si convalida con le stesse regole dell'editor.
// Niente di ciò che esce di qui come "ok" è fuori dal bersaglio, impossibile da suonare o con battute che non tornano.
import { realize } from "../fretting";
import { Beat, Duration, Note, Slide, Song, Track, barContentTicks, barTicks, beatTicks, midiOf, newTrack } from "../model";
import { sections } from "../sections";
import { Mode } from "./modes";
import { Target, authorizeNewTrack } from "./scope";

export interface NoteSpec { d: Duration; dots?: number; tup?: [number, number]; pitches: number[]; s?: number; f?: number; tech?: Partial<Note>; text?: string; chord?: string }
export type Op =
  | { op: "addTrack"; id: string; kind: Track["kind"]; name: string }
  | { op: "setBars"; track: string; from: number; to: number; bars: NoteSpec[][] } // `track` è un riferimento (T1...) o l'id di un addTrack
  | { op: "clearBars"; track: string; from: number; to: number }
  | { op: "moveSection"; from: number; to: number }; // solo nella revisione dell'intero brano
export interface Candidate { name: string; explanation?: string; ops: Op[] }
export interface Diagnostic { op: number; code: "scope" | "unknown-ref" | "overflow" | "unplayable" | "schema" | "dependency"; message: string; candidate?: number }

/* ---------- limiti: una risposta enorme non deve poter bloccare l'applicazione ---------- */
const MAX_CANDIDATES = 5, MAX_OPS = 64, MAX_BARS_PER_OP = 128, MAX_GROUPS_PER_BAR = 128, MAX_PITCHES = 10, MAX_NAME = 80, MAX_EXPLANATION = 4000, MAX_TEXT = 80, MAX_CHORD = 24;
const KINDS: Track["kind"][] = ["electric", "acoustic", "bass", "keys", "drums"];
const DURATIONS: Duration[] = [1, 2, 4, 8, 16, 32, 64];
const BOOL_TECH = ["tie", "dead", "ghost", "staccato", "letRing", "palmMute", "hopo", "trill"] as const;
const SLIDES: Slide[] = ["shift", "legato", "in", "out"];
const HARMONICS = ["natural", "artificial", "pinch", "tap", "semi"] as const;
const TECH_KEYS = [...BOOL_TECH, "accent", "slide", "bend", "vibrato", "harmonic"];

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;
const plainText = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
const unknownKeys = (o: Record<string, unknown>, allowed: readonly string[]) => Object.keys(o).filter(k => !allowed.includes(k));

type Sink = (message: string) => null;

function parseTech(v: unknown, bad: Sink): Partial<Note> | null {
  if (!isObj(v)) return bad("tech non è un oggetto");
  const extra = unknownKeys(v, TECH_KEYS);
  if (extra.length) return bad(`tech ha campi non ammessi: ${extra.join(", ")}`);
  const out: Partial<Note> = {};
  for (const k of BOOL_TECH) if (v[k] !== undefined) { if (typeof v[k] !== "boolean") return bad(`tech.${k} non è vero o falso`); if (v[k]) out[k] = true; }
  if (v.accent !== undefined) { if (v.accent !== "accent" && v.accent !== "heavy") return bad("tech.accent non è valido"); out.accent = v.accent; }
  if (v.slide !== undefined) { if (!SLIDES.includes(v.slide as Slide)) return bad("tech.slide non è valido"); out.slide = v.slide as Slide; }
  if (v.bend !== undefined) { if (!isInt(v.bend, 1, 16)) return bad("tech.bend non è un intero da 1 a 16"); out.bend = v.bend; }
  if (v.vibrato !== undefined) { if (v.vibrato !== "slight" && v.vibrato !== "wide") return bad("tech.vibrato non è valido"); out.vibrato = v.vibrato; }
  if (v.harmonic !== undefined) { if (!HARMONICS.includes(v.harmonic as never)) return bad("tech.harmonic non è valido"); out.harmonic = v.harmonic as Note["harmonic"]; }
  return out;
}

function parseNoteSpec(v: unknown, bad: Sink): NoteSpec | null {
  if (!isObj(v)) return bad("un gruppo di note non è un oggetto");
  const extra = unknownKeys(v, ["d", "dots", "tup", "pitches", "s", "f", "tech", "text", "chord"]);
  if (extra.length) return bad(`un gruppo di note ha campi non ammessi: ${extra.join(", ")}`);
  if (!DURATIONS.includes(v.d as Duration)) return bad("la durata non è valida");
  if (v.dots !== undefined && !isInt(v.dots, 0, 2)) return bad("i punti sono da 0 a 2");
  let tup: [number, number] | undefined;
  if (v.tup !== undefined) {
    if (!Array.isArray(v.tup) || v.tup.length !== 2 || !isInt(v.tup[0], 2, 16) || !isInt(v.tup[1], 1, 16)) return bad("la terzina o simili non è valida");
    tup = [v.tup[0], v.tup[1]];
  }
  if (!Array.isArray(v.pitches) || v.pitches.length > MAX_PITCHES || !v.pitches.every(p => isInt(p, 0, 127))) return bad(`le altezze sono fino a ${MAX_PITCHES} numeri MIDI da 0 a 127`);
  if ((v.s !== undefined || v.f !== undefined) && v.pitches.length !== 1) return bad("corda e tasto valgono solo per una nota sola");
  if (v.s !== undefined && !isInt(v.s, 0, 11)) return bad("la corda non è valida");
  if (v.f !== undefined && !isInt(v.f, 0, 127)) return bad("il tasto non è valido");
  if (v.text !== undefined && !plainText(v.text, MAX_TEXT)) return bad("il testo non è valido");
  if (v.chord !== undefined && !plainText(v.chord, MAX_CHORD)) return bad("la sigla non è valida");
  let tech: Partial<Note> | undefined;
  if (v.tech !== undefined) { const t = parseTech(v.tech, bad); if (!t) return null; tech = t; }
  const n: NoteSpec = { d: v.d as Duration, pitches: [...(v.pitches as number[])] };
  if (v.dots) n.dots = v.dots as number;
  if (tup) n.tup = tup;
  if (v.s !== undefined) n.s = v.s as number;
  if (v.f !== undefined) n.f = v.f as number;
  if (tech && Object.keys(tech).length) n.tech = tech;
  if (v.text !== undefined) n.text = v.text as string;
  if (v.chord !== undefined) n.chord = v.chord as string;
  return n;
}

function parseOp(v: unknown, bad: Sink): Op | null {
  if (!isObj(v)) return bad("un'operazione non è un oggetto");
  const track = (): string | null => (plainText(v.track, 32) && /^[A-Za-z0-9_-]+$/.test(v.track) ? v.track : bad("la traccia non è un riferimento valido"));
  const range = (): boolean => isInt(v.from, 0, 100000) && isInt(v.to, 0, 100000) && v.from <= v.to && v.to - v.from < MAX_BARS_PER_OP;
  switch (v.op) {
    case "addTrack": {
      const extra = unknownKeys(v, ["op", "id", "kind", "name"]);
      if (extra.length) return bad(`addTrack ha campi non ammessi: ${extra.join(", ")}`);
      if (!plainText(v.id, 32) || !/^[A-Za-z0-9_-]+$/.test(v.id) || /^T\d+$/.test(v.id)) return bad("l'id della traccia nuova non è valido (non può essere T1, T2...)");
      if (!KINDS.includes(v.kind as Track["kind"])) return bad("il tipo di traccia non è valido");
      if (!plainText(v.name, MAX_NAME) || !v.name.trim()) return bad("il nome della traccia non è valido");
      return { op: "addTrack", id: v.id, kind: v.kind as Track["kind"], name: v.name.trim() };
    }
    case "setBars": {
      const extra = unknownKeys(v, ["op", "track", "from", "to", "bars"]);
      if (extra.length) return bad(`setBars ha campi non ammessi: ${extra.join(", ")}`);
      const t = track();
      if (!t) return null;
      if (!range()) return bad("l'intervallo di battute non è valido");
      if (!Array.isArray(v.bars) || v.bars.length !== (v.to as number) - (v.from as number) + 1) return bad("le battute non corrispondono all'intervallo");
      const bars: NoteSpec[][] = [];
      for (const bar of v.bars) {
        if (!Array.isArray(bar) || bar.length > MAX_GROUPS_PER_BAR) return bad("una battuta non è un elenco di gruppi di note");
        const g: NoteSpec[] = [];
        for (const n of bar) { const s = parseNoteSpec(n, bad); if (!s) return null; g.push(s); }
        bars.push(g);
      }
      return { op: "setBars", track: t, from: v.from as number, to: v.to as number, bars };
    }
    case "clearBars": {
      const extra = unknownKeys(v, ["op", "track", "from", "to"]);
      if (extra.length) return bad(`clearBars ha campi non ammessi: ${extra.join(", ")}`);
      const t = track();
      if (!t) return null;
      if (!range()) return bad("l'intervallo di battute non è valido");
      return { op: "clearBars", track: t, from: v.from as number, to: v.to as number };
    }
    case "moveSection": {
      const extra = unknownKeys(v, ["op", "from", "to"]);
      if (extra.length) return bad(`moveSection ha campi non ammessi: ${extra.join(", ")}`);
      if (!isInt(v.from, 0, 10000) || !isInt(v.to, 0, 10000)) return bad("le sezioni non sono valide");
      return { op: "moveSection", from: v.from, to: v.to };
    }
    default: return bad("operazione sconosciuta");
  }
}

/**
 * Legge la risposta del provider. Un candidato ben formato passa; uno con un campo che non conosciamo, fuori misura o del tipo sbagliato
 * si scarta per intero e si dice perché: non si corregge a mezzo e non si lascia passare solo il pezzo buono.
 */
export function parseResponse(raw: unknown): { candidates: Candidate[]; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [], candidates: Candidate[] = [];
  const fail = (message: string, candidate?: number, op = -1): null => { diagnostics.push({ op, code: "schema", message, ...(candidate !== undefined ? { candidate } : {}) }); return null; };
  if (!isObj(raw) || unknownKeys(raw, ["candidates"]).length || !Array.isArray(raw.candidates)) { fail("la risposta non ha la forma {candidates: [...]}"); return { candidates, diagnostics }; }
  if (!raw.candidates.length) fail("la risposta non contiene proposte");
  if (raw.candidates.length > MAX_CANDIDATES) fail(`la risposta ha più di ${MAX_CANDIDATES} proposte: si leggono le prime`);
  raw.candidates.slice(0, MAX_CANDIDATES).forEach((c, ci) => {
    const bad: Sink = m => fail(m, ci);
    if (!isObj(c)) return void bad("una proposta non è un oggetto");
    const extra = unknownKeys(c, ["name", "explanation", "ops"]);
    if (extra.length) return void bad(`una proposta ha campi non ammessi: ${extra.join(", ")}`);
    if (!plainText(c.name, MAX_NAME) || !c.name.trim()) return void bad("la proposta non ha un nome valido");
    if (c.explanation !== undefined && (typeof c.explanation !== "string" || c.explanation.length > MAX_EXPLANATION)) return void bad("la spiegazione non è valida");
    if (!Array.isArray(c.ops) || c.ops.length > MAX_OPS) return void bad(`le operazioni sono un elenco di al più ${MAX_OPS}`);
    const ops: Op[] = [];
    for (let i = 0; i < c.ops.length; i++) {
      const op = parseOp(c.ops[i], m => fail(m, ci, i));
      if (!op) return;
      ops.push(op);
    }
    candidates.push({ name: c.name.trim(), ...(c.explanation ? { explanation: c.explanation } : {}), ops });
  });
  return { candidates, diagnostics };
}

/* ---------- convalida contro il brano di base e il bersaglio autorizzato ---------- */

export interface ValidateOptions { mode?: Mode }

/** La durata di un gruppo di note, nelle stesse unità dell'editor. */
export const specTicks = (n: Pick<NoteSpec, "d" | "dots" | "tup">): number => beatTicks({ d: n.d, ...(n.dots ? { dots: n.dots } : {}), ...(n.tup ? { tup: n.tup } : {}), notes: [] } as Beat);

/**
 * Quali operazioni di un candidato si possono applicare, e perché le altre no. Ogni operazione si legge contro il brano di base:
 * deve stare nel bersaglio, citare tracce che esistono, riempire le battute esattamente e dare note suonabili sullo strumento.
 * La spostamento di sezione vale solo nella revisione dell'intero brano. Una traccia nuova è ammessa solo se il bersaglio la autorizza.
 */
export function validate(c: Candidate, base: Song, target: Target, refs: Record<string, number>, opts: ValidateOptions = {}): { ok: Op[]; diagnostics: Diagnostic[] } {
  const ok: Op[] = [], diagnostics: Diagnostic[] = [];
  const added = new Map<string, { ok: boolean; track: Track }>();
  const written = new Map<string, Set<number>>(); // traccia -> battute già scritte da questo candidato
  const ends = new Map<string, Map<number, number[]>>(); // traccia -> battuta -> altezze dell'ultimo movimento, come le lascia questo candidato
  let newTrackTaken = false;
  const nb = base.bars.length;
  c.ops.forEach((op, i) => {
    const no = (code: Diagnostic["code"], message: string) => { diagnostics.push({ op: i, code, message }); };
    if (op.op === "addTrack") {
      if (added.has(op.id)) return no("schema", `l'id ${op.id} è usato due volte`);
      if (!authorizeNewTrack(target)) { added.set(op.id, { ok: false, track: newTrack(op.kind, op.name, 0, "#000") }); return no("scope", "il bersaglio non autorizza una traccia nuova con il suo intervallo"); }
      if (target.newTrack!.kind !== op.kind) { added.set(op.id, { ok: false, track: newTrack(op.kind, op.name, 0, "#000") }); return no("scope", `il bersaglio autorizza una traccia ${target.newTrack!.kind}, non ${op.kind}`); }
      if (newTrackTaken) { added.set(op.id, { ok: false, track: newTrack(op.kind, op.name, 0, "#000") }); return no("scope", "il bersaglio autorizza una sola traccia nuova"); }
      newTrackTaken = true;
      added.set(op.id, { ok: true, track: newTrack(op.kind, op.name, nb, "#000") });
      ok.push(op);
      return;
    }
    if (op.op === "moveSection") {
      if (opts.mode !== "wholeSong") return no("scope", "lo spostamento di sezioni vale solo nella revisione dell'intero brano");
      const n = sections(base).length;
      if (op.from >= n || op.to > n) return no("unknown-ref", `la sezione ${op.from} o la posizione ${op.to} non esistono: il brano ha ${n} sezioni`);
      if (op.to === op.from || op.to === op.from + 1) return no("schema", "lo spostamento non cambia nulla");
      ok.push(op);
      return;
    }
    // setBars e clearBars: risolvere la traccia
    let t: Track, range: { from: number; to: number }, key: string;
    const newOne = added.get(op.track);
    if (refs[op.track] !== undefined) {
      const ti = refs[op.track];
      if (!base.tracks[ti]) return no("unknown-ref", `la traccia ${op.track} non è nel brano`);
      if (!target.tracks.includes(ti)) return no("scope", `la traccia ${op.track} non si può modificare in questa richiesta`);
      t = base.tracks[ti]; range = target.range; key = `t${ti}`;
    } else if (newOne) {
      if (!newOne.ok) return no("dependency", `la traccia nuova ${op.track} non è stata autorizzata`);
      t = newOne.track; range = target.newTrack!.range; key = `n:${op.track}`;
    } else if (/^T\d+$/.test(op.track)) return no("unknown-ref", `il riferimento ${op.track} non esiste`);
    else return no("dependency", `la traccia ${op.track} richiede prima un addTrack con quell'id`);
    if (op.from < range.from || op.to > range.to) return no("scope", `le battute ${op.from}-${op.to} sono fuori dall'intervallo modificabile ${range.from}-${range.to}`);
    if (op.to >= nb) return no("scope", `la battuta ${op.to} non esiste: il brano ha ${nb} battute`);
    const seen = written.get(key) ?? new Set<number>();
    for (let b = op.from; b <= op.to; b++) if (seen.has(b)) return no("schema", `la battuta ${b} della traccia ${op.track} è scritta da due operazioni`);
    if (op.op === "clearBars") {
      const e = ends.get(key) ?? new Map<number, number[]>();
      for (let b = op.from; b <= op.to; b++) { seen.add(b); e.set(b, []); }
      ends.set(key, e); written.set(key, seen); ok.push(op); return;
    }
    // setBars: durate esatte, poi note suonabili
    for (let k = 0; k < op.bars.length; k++) {
      const bi = op.from + k, bar = base.bars[bi], total = barTicks(bar), content = Math.round(op.bars[k].reduce((a, n) => a + specTicks(n), 0));
      const cap = bar.pickup ? barContentTicks(base, bi) || total : total; // un levare che ha già musica non si allunga con una sola proposta
      const fits = bar.pickup ? content > 0 && content <= Math.round(cap) : content === Math.round(total);
      if (!fits) return no("overflow", `la battuta ${bi} ${content > total ? "è troppo lunga" : "è troppo corta"}: ${content} unità contro ${Math.round(total)}`);
    }
    let near = 3, prev: number[] = [];
    if (op.from > 0 && base.tracks.includes(t)) { const v = t.bars[op.from - 1]?.[0]; const b = v?.[v.length - 1]; if (b) prev = b.notes.map(n => midiOf(t, n)); }
    const left = op.from > 0 ? ends.get(key)?.get(op.from - 1) : undefined; // una battuta già riscritta da questo candidato vale più di quella del brano
    if (left) prev = left;
    for (let k = 0; k < op.bars.length; k++) {
      for (const g of op.bars[k]) {
        const pitches = g.pitches;
        if (new Set(pitches).size !== pitches.length) return no("unplayable", `la battuta ${op.from + k} ripete la stessa altezza in un accordo`);
        if (g.tech?.tie && (!pitches.length || !pitches.every(p => prev.includes(p)))) return no("unplayable", `la legatura alla battuta ${op.from + k} non ha una nota uguale prima di sé`);
        const used: number[] = [];
        for (const p of pitches) {
          const r = realize(t, p, used, near, pitches.length === 1 ? { s: g.s, f: g.f } : {});
          if ("error" in r) return no("unplayable", `l'altezza ${p} non si può suonare su ${t.name}: ${r.error === "unreachable" ? "fuori dalla estensione" : r.error === "string-taken" ? "le corde non bastano" : "corda o tasto non danno quella nota"}`);
          used.push(r.s); near = r.f;
        }
        prev = pitches;
      }
    }
    const e = ends.get(key) ?? new Map<number, number[]>();
    op.bars.forEach((groups, k) => e.set(op.from + k, groups.length ? [...groups[groups.length - 1].pitches] : []));
    ends.set(key, e);
    for (let b = op.from; b <= op.to; b++) seen.add(b);
    written.set(key, seen);
    ok.push(op);
  });
  return { ok, diagnostics };
}
