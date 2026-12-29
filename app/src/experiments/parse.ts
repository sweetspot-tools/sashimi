// Lettura di dati sperimentali provenienti dal disco o da un collaboratore: tutto è non fidato.
// Si valida l'intero documento prima di restituirlo. Un solo difetto lo respinge per intero e non si tocca nulla.
import { Bar, Song, barTicks } from "../model";
import type { Alternative, Experiments, Group, Op, Scope } from "./types";

/** 0 -> "A", 25 -> "Z", 26 -> "AA": numerazione biiettiva in base 26. */
export function labelAt(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export const labelIndex = (l: string) => [...l].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/** L'etichetta che segue la più alta data nel gruppo, anche a un'alternativa poi tolta: le lettere di una tolta non si riusano. */
export const nextLabel = (g: Group): string => labelAt(Math.max(g.issued ?? 0, g.alternatives.reduce((m, a) => Math.max(m, labelIndex(a.label)), -1) + 1));

// Soglie di difesa contro dati ostili, non limiti del prodotto: un documento onesto non le raggiunge mai.
// Il numero di alternative non ha un massimo di prodotto (Spec 004); questa è solo la cintura contro un file costruito per esaurire la memoria.
export const MAX_ALTERNATIVES = 50_000;
export const MAX_GROUPS = 10_000;
const MAX_NAME = 1000, MAX_OPS = 100_000;
const MAX_VOICES = 8, MAX_BEATS = 4096, MAX_NOTES = 64, MAX_LABEL = 6;

class Bad extends Error {}
type Rec = Record<string, unknown>;
const fail = (where: string, why: string): never => { throw new Bad(`${where}: ${why}`); };
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isInt = (x: unknown, min = -Infinity, max = Infinity): x is number => typeof x === "number" && Number.isInteger(x) && x >= min && x <= max;
const isStr = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= 200;
const POISON = new Set(["__proto__", "constructor", "prototype"]);
const DURATIONS = new Set([1, 2, 4, 8, 16, 32, 64]);
const SCOPE_KINDS = new Set(["range", "tracks-range", "measures", "segment", "section", "arrangement", "song"]);

function checkKeys(where: string, o: Record<string, unknown>) {
  for (const k of Object.keys(o)) if (POISON.has(k)) fail(where, `chiave vietata ${k}`);
}
function checkMeter(where: string, ts: unknown) {
  if (!Array.isArray(ts) || ts.length !== 2 || !isInt(ts[0], 1, 64) || !isInt(ts[1], 1, 64)) fail(where, "tempo in chiave non valido");
}
function checkCell(where: string, cell: unknown) {
  if (!Array.isArray(cell) || cell.length > MAX_VOICES) return fail(where, "cella non valida");
  for (const voice of cell) {
    if (!Array.isArray(voice) || voice.length > MAX_BEATS) return fail(where, "voce non valida");
    for (const b of voice) {
      if (!isObj(b) || !DURATIONS.has(b.d as number) || !Array.isArray(b.notes) || b.notes.length > MAX_NOTES) return fail(where, "movimento non valido");
      checkKeys(where, b);
      for (const n of b.notes) if (!isObj(n) || !isInt(n.s, 0, 63) || !isInt(n.f, 0, 127)) return fail(where, "nota non valida");
    }
  }
}
function checkBar(where: string, bar: unknown): Bar {
  if (!isObj(bar) || !isStr(bar.id)) return fail(where, "battuta senza identità");
  checkKeys(where, bar); checkMeter(where, bar.ts);
  return bar as unknown as Bar;
}
function checkCells(where: string, cells: unknown, tracks: string[]) {
  if (!isObj(cells)) return fail(where, "celle mancanti");
  const keys = Object.keys(cells);
  for (const t of tracks) if (!(t in cells) || !Object.prototype.hasOwnProperty.call(cells, t)) fail(where, `manca la traccia ${t}`);
  for (const k of keys) { if (!tracks.includes(k)) fail(where, `traccia sconosciuta ${k}`); checkCell(`${where} traccia ${k}`, cells[k]); }
}
// Tipo di ogni campo di battuta e di traccia: una modifica con un valore di altra forma romperebbe il disegno o il suono al momento di applicarla.
type Field = (v: unknown) => boolean;
const num: Field = v => typeof v === "number" && Number.isFinite(v);
const bool: Field = v => typeof v === "boolean";
const str: Field = v => typeof v === "string" && v.length <= 200;
const oneOf = (...xs: string[]): Field => v => typeof v === "string" && xs.includes(v);
const intIn = (min: number, max: number): Field => v => isInt(v, min, max);
const listOf = (f: Field, max: number): Field => v => Array.isArray(v) && v.length <= max && v.every(f);
const BAR_FIELDS: Record<string, { ok: Field; optional: boolean }> = {
  ts: { ok: () => true, optional: false }, // la guarda a parte controlla il metro
  key: { ok: intIn(-7, 7), optional: false },
  section: { ok: str, optional: true },
  link: { ok: str, optional: true },
  apart: { ok: listOf(str, 64), optional: true },
  frozen: { ok: v => v === true, optional: true },
  tempo: { ok: v => num(v) && (v as number) > 0 && (v as number) <= 1000, optional: true },
  tempoUnit: { ok: v => isObj(v) && Object.keys(v).every(k => k === "d" || k === "dots") && DURATIONS.has(v.d as number) && (v.dots === undefined || v.dots === 0 || v.dots === 1), optional: true },
  tempoRamp: { ok: v => num(v) && (v as number) > 0 && (v as number) <= 1000, optional: true },
  pickup: { ok: v => v === true, optional: true },
  marker: { ok: v => typeof v === "string" && v.length > 0 && v.length <= 200, optional: true },
  markerEnd: { ok: intIn(0, 99999), optional: true },
  repeatStart: { ok: bool, optional: true },
  repeatEnd: { ok: intIn(1, 999), optional: true },
  ending: { ok: listOf(intIn(1, 99), 99), optional: true },
  double: { ok: bool, optional: true },
  sign: { ok: oneOf("segno", "coda"), optional: true },
  scale: { ok: v => isObj(v) && Object.keys(v).every(k => k === "tonic" || k === "id") && isInt(v.tonic, 0, 11) && typeof v.id === "string" && v.id.length > 0 && v.id.length <= 64, optional: true },
};
const TRACK_FIELDS: Record<string, { ok: Field; optional: boolean }> = {
  name: { ok: str, optional: false },
  kind: { ok: oneOf("electric", "acoustic", "bass", "keys", "drums"), optional: false },
  instrument: { ok: str, optional: true },
  strings: { ok: listOf(intIn(0, 127), 16), optional: false },
  capo: { ok: intIn(0, 24), optional: false },
  transpose: { ok: intIn(-48, 48), optional: true },
  clef: { ok: oneOf("G", "F", "G8", "F8", "P"), optional: false },
  color: { ok: str, optional: false },
  show: { ok: oneOf("both", "staff", "tab"), optional: false },
  supports: { ok: listOf(oneOf("both", "staff", "tab"), 3), optional: true },
  volume: { ok: num, optional: false },
  pan: { ok: num, optional: false },
  mute: { ok: bool, optional: false },
  solo: { ok: bool, optional: false },
  visible: { ok: bool, optional: false },
};
/** Un valore null in una modifica cancella il campo, ma solo se il campo è facoltativo. */
function checkFields(where: string, o: Rec, fields: typeof BAR_FIELDS, patch: boolean) {
  for (const [k, v] of Object.entries(o)) {
    const f = fields[k];
    if (!f) fail(where, `campo sconosciuto ${k}`);
    if (v === null && patch && f.optional) continue;
    if (v === null || !f.ok(v)) fail(where, `valore non valido per ${k}`);
  }
}
function checkPatch(where: string, patch: unknown, forbidden: string[], fields: typeof BAR_FIELDS) {
  if (!isObj(patch)) return fail(where, "modifica non valida");
  checkKeys(where, patch);
  for (const k of Object.keys(patch)) if (forbidden.includes(k)) fail(where, `campo non modificabile ${k}`);
  if ("ts" in patch) checkMeter(where, patch.ts);
  checkFields(where, patch, fields, true);
}

function checkGroup(g: unknown, gi: number, seenGroups: Set<string>) {
  if (!isObj(g)) return fail(`gruppo ${gi}`, "non è un oggetto");
  if (!isStr(g.id)) return fail(`gruppo ${gi}`, "senza identità");
  const where = `gruppo ${g.id}`;
  if (seenGroups.has(g.id)) fail(where, "identità duplicata");
  seenGroups.add(g.id);
  if (typeof g.name !== "string") fail(where, "senza nome");
  if ((g.name as string).length > MAX_NAME) fail(where, "nome troppo lungo");

  // base: la fotografia a cui tutto è riferito
  const base = g.base;
  if (!isObj(base) || !isStr(base.revision) || !Array.isArray(base.bars) || !Array.isArray(base.trackOrder) || !isObj(base.cells)) return fail(where, "base non valida");
  const trackOrder = base.trackOrder as unknown[];
  const tracks = new Set<string>();
  for (const t of trackOrder) { if (!isStr(t) || tracks.has(t)) fail(where, "tracce della base non valide"); tracks.add(t as string); }
  const baseBars = new Map<string, Bar>(), baseIdx = new Map<string, number>();
  (base.bars as unknown[]).forEach((b, i) => {
    const bar = checkBar(`${where} base battuta ${i}`, b);
    if (baseBars.has(bar.id!)) fail(where, `battuta duplicata ${bar.id}`);
    baseBars.set(bar.id!, bar); baseIdx.set(bar.id!, i);
  });
  checkKeys(where, base.cells);
  for (const id of baseBars.keys()) {
    if (!Object.prototype.hasOwnProperty.call(base.cells, id)) fail(where, `la base non ha le celle della battuta ${id}`);
    checkCells(`${where} base battuta ${id}`, (base.cells as Record<string, unknown>)[id], trackOrder as string[]);
  }
  for (const id of Object.keys(base.cells)) if (!baseBars.has(id)) fail(where, `celle di una battuta assente dalla base: ${id}`);
  if (base.heads !== undefined) {
    if (!isObj(base.heads)) fail(where, "proprietà delle tracce non valide");
    checkKeys(where, base.heads as Rec);
    for (const [t, h] of Object.entries(base.heads as Rec)) { if (!tracks.has(t) || !isObj(h)) fail(where, `proprietà di una traccia assente dalla base: ${t}`); checkKeys(where, h as Rec); const { id: _id, ...rest } = h as Rec; checkFields(`${where} proprietà ${t}`, rest, TRACK_FIELDS, false); }
  }

  // ambito
  const sc = g.scope as Scope | undefined;
  if (!isObj(sc) || !SCOPE_KINDS.has(sc.kind)) return fail(where, "ambito non valido");
  if (!isStr(sc.fromBar) || !baseIdx.has(sc.fromBar) || !isStr(sc.toBar) || !baseIdx.has(sc.toBar)) return fail(where, "ambito su battute assenti dalla base");
  const from = baseIdx.get(sc.fromBar)!, to = baseIdx.get(sc.toBar)!;
  if (to < from) fail(where, "la fine dell'ambito precede l'inizio");
  for (const [k, id] of [["fromTick", sc.fromBar], ["toTick", sc.toBar]] as const) {
    const t = sc[k];
    if (t === undefined) continue;
    if (!isInt(t, 0, barTicks(baseBars.get(id)!))) fail(where, `${k} fuori dalla battuta o non finito`);
  }
  if (from === to && sc.fromTick !== undefined && sc.toTick !== undefined && sc.toTick < sc.fromTick) fail(where, "la fine dell'ambito precede l'inizio");
  if (sc.tracks !== "all") {
    if (!Array.isArray(sc.tracks)) fail(where, "tracce dell'ambito non valide");
    const seen = new Set<string>();
    for (const t of sc.tracks as unknown[]) { if (!isStr(t) || !tracks.has(t) || seen.has(t)) fail(where, "tracce dell'ambito assenti dalla base o duplicate"); seen.add(t as string); }
  }

  // alternative
  if (!Array.isArray(g.alternatives)) return fail(where, "alternative mancanti");
  if (g.alternatives.length > MAX_ALTERNATIVES) fail(where, `troppe alternative: ${g.alternatives.length}`);
  const alts = g.alternatives as unknown[];
  const ids = new Set<string>(), labels = new Set<string>(), source = new Map<string, string>();
  for (const [ai, a] of alts.entries()) {
    if (!isObj(a) || !isStr(a.id)) return fail(where, `alternativa ${ai} senza identità`);
    if (ids.has(a.id)) fail(where, `alternativa ${a.id} duplicata`);
    ids.add(a.id);
    if (typeof a.label !== "string" || !/^[A-Z]+$/.test(a.label) || a.label.length > MAX_LABEL) fail(`${where} alternativa ${a.id}`, "etichetta non valida");
    if (labels.has(a.label as string)) fail(`${where} alternativa ${a.label}`, "etichetta duplicata");
    labels.add(a.label as string);
    if (!isStr(a.source)) fail(`${where} alternativa ${a.label}`, "origine non valida");
    source.set(a.id, a.source as string);
  }
  // Un'origine che non è più nel gruppo è un'alternativa tolta: resta come testo di provenienza e non è un errore.
  const checked = new Set<string>(); // le catene già percorse non si ripercorrono: il controllo resta lineare
  for (const id of source.keys()) { // la catena termina all'Originale o a un'alternativa tolta, mai in un giro
    const path = new Set<string>();
    let cur = id;
    while (cur !== "original" && source.has(cur) && !checked.has(cur)) {
      if (path.has(cur)) fail(where, `catena di derivazione ciclica da ${id}`);
      path.add(cur); cur = source.get(cur)!;
    }
    for (const p of path) checked.add(p);
  }
  for (const a of alts as Alternative[]) checkAlternative(where, a, baseBars, [...tracks]);
  if (g.active !== "original" && !(typeof g.active === "string" && ids.has(g.active))) fail(where, "alternativa attiva assente dal gruppo");
  if (g.olderOriginal !== undefined && typeof g.olderOriginal !== "boolean") fail(where, "olderOriginal non valido");
  if (g.issued !== undefined && !isInt(g.issued, 0, 1_000_000)) fail(where, "contatore delle etichette non valido");
}

function checkAlternative(gw: string, a: Alternative, baseBars: Map<string, Bar>, tracks: string[]) {
  const w = `${gw} alternativa ${a.label}`;
  if (!isStr(a.baseRevision)) fail(w, "revisione di base non valida");
  if (a.name !== undefined && (typeof a.name !== "string" || a.name.length > MAX_NAME)) fail(w, "nome non valido");
  if (!Array.isArray(a.changes)) return fail(w, "modifiche mancanti");
  if (a.changes.length > MAX_OPS) fail(w, `troppe modifiche: ${a.changes.length}`);
  const live = new Set(baseBars.keys()), everSeen = new Set(baseBars.keys());
  const bar = (op: number, id: unknown) => { if (typeof id !== "string" || !live.has(id)) fail(`${w} op ${op}`, `battuta sconosciuta o già cancellata ${String(id)}`); };
  a.changes.forEach((o: Op, i) => {
    const ow = `${w} op ${i}`;
    if (!isObj(o)) return fail(ow, "non è un oggetto");
    switch (o.op) {
      case "cell": bar(i, o.bar); if (typeof o.track !== "string" || !tracks.includes(o.track)) fail(ow, "traccia sconosciuta"); checkCell(ow, o.cell); break;
      case "barProps": bar(i, o.bar); checkPatch(ow, o.patch, ["id"], BAR_FIELDS); break;
      case "trackProps": if (typeof o.track !== "string" || !tracks.includes(o.track)) fail(ow, "traccia sconosciuta"); checkPatch(ow, o.patch, ["id", "bars"], TRACK_FIELDS); break;
      case "insertBar": {
        if (o.after !== null) bar(i, o.after);
        const nb = checkBar(ow, o.bar);
        if (everSeen.has(nb.id!)) fail(ow, `identità di battuta già usata ${nb.id}`);
        checkCells(ow, o.cells, tracks);
        live.add(nb.id!); everSeen.add(nb.id!); break;
      }
      case "deleteBar": bar(i, o.bar); live.delete(o.bar); break;
      default: fail(ow, `operazione sconosciuta ${String((o as { op?: unknown }).op)}`);
    }
  });
  const f = a.frozen;
  if (!isObj(f) || !Array.isArray(f.bars) || !Array.isArray(f.sections)) return fail(w, "stato bloccato non valido");
  for (const b of f.bars as unknown[]) if (typeof b !== "string" || !everSeen.has(b)) fail(w, `battuta bloccata assente: ${String(b)}`);
  for (const s of f.sections as unknown[]) if (typeof s !== "string") fail(w, "sezione bloccata non valida");
}

/** `original` è il brano aperto: la base di ogni gruppo ne è una copia più vecchia e porta da sé la propria verità, quindi qui non serve a convalidare. */
export function parseExperiments(raw: unknown, _original: Song): { ok: true; value: Experiments } | { ok: false; error: string } {
  try {
    if (!isObj(raw) || !Array.isArray(raw.groups)) return { ok: false, error: "documento esperimenti non valido" };
    if (raw.groups.length > MAX_GROUPS) return { ok: false, error: `troppi gruppi: ${raw.groups.length}` };
    const seen = new Set<string>();
    raw.groups.forEach((g, i) => checkGroup(g, i, seen));
    return { ok: true, value: structuredClone({ groups: raw.groups }) as Experiments };
  } catch (e) {
    return { ok: false, error: e instanceof Bad ? e.message : `documento esperimenti illeggibile: ${(e as Error).message}` };
  }
}
