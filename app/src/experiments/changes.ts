// Modifiche semantiche di un'alternativa rispetto alla base del suo gruppo (Spec 004).
// Granularità: una cella (battuta di una traccia) per volta, più le proprietà di battuta e di traccia. Battute e tracce si citano per identità.
// Non rappresentate, di proposito: lo spostamento di battute già presenti e l'aggiunta o la rimozione di tracce.
//
// MISURE (prototipo richiesto dalla Spec 004, "Remaining design work"): dimensione serializzata di un insieme di modifiche.
// Brano di 4 tracce da 40 battute (160 celle, 17253 byte in JSON), una nota cambiata in ciascuna cella modificata:
//   1 cella   ->    151 byte
//   10 celle  ->   1501 byte
//   100 celle ->  15001 byte
// Crescita lineare, circa 150 byte per cella: cambiare una nota costa una cella, non il brano. Con più di circa 100 celle su 160
// l'insieme si avvicina alla dimensione del brano: oltre quella soglia un'alternativa conviene come copia dell'intero ambito.
import type { Beat, Bar, Song, Track } from "../model";
import type { BarId, ChangeSet, Op, Scope, TrackId } from "./types";

export class ChangeError extends Error {}
const bad = (why: string): never => { throw new ChangeError(why); };

/** Byte della serializzazione JSON: la misura con cui si confrontano le rappresentazioni. */
export const changeSize = (c: ChangeSet): number => JSON.stringify(c).length;

const clone = <T>(x: T): T => structuredClone(x);
type Rec = Record<string, unknown>;

/** Uguaglianza profonda; un campo `undefined` vale quanto uno assente. L'identità degli oggetti salta il confronto. */
export function eq(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) { const y = b as unknown[]; return a.length === y.length && a.every((v, i) => eq(v, y[i])); }
  const x = a as Rec, y = b as Rec, keys = new Set([...Object.keys(x), ...Object.keys(y)]);
  for (const k of keys) if (!eq(x[k], y[k])) return false;
  return true;
}

/** Come `eq`, ma le identità di movimenti e note non contano: un brano le riceve a ogni modifica, e un'alternativa scritta senza non per questo è diversa. Quelle di battute e tracce contano. */
export function eqContent(a: Track[], b: Track[]): boolean {
  const loose = (x: unknown, y: unknown): boolean => {
    if (x === y) return true;
    if (typeof x !== "object" || typeof y !== "object" || !x || !y) return false;
    if (Array.isArray(x) !== Array.isArray(y)) return false;
    if (Array.isArray(x)) { const z = y as unknown[]; return x.length === z.length && x.every((v, i) => loose(v, z[i])); }
    const p = x as Rec, q = y as Rec;
    for (const k of new Set([...Object.keys(p), ...Object.keys(q)])) if (k !== "id" && !loose(p[k], q[k])) return false;
    return true;
  };
  return a.length === b.length && a.every((t, i) => { const { bars: x, ...hx } = t, { bars: y, ...hy } = b[i]; return eq(hx, hy) && loose(x, y); });
}

/** Differenze di proprietà: il valore nuovo, o null dove il campo è sparito. */
function propsPatch(a: Rec, b: Rec, skip: string[]): Rec | null {
  const patch: Rec = {};
  for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
    if (skip.includes(k) || eq(a[k], b[k])) continue;
    patch[k] = b[k] === undefined ? null : clone(b[k]);
  }
  return Object.keys(patch).length ? patch : null;
}

const needIds = (s: Song, what: string) => { if (s.bars.some(b => !b.id) || s.tracks.some(t => !t.id)) bad(`${what}: battute o tracce senza identità`); };

/** Le modifiche che portano `base` a `result` dentro l'ambito. Con `whole` anche le battute inserite prima della prima e dopo l'ultima: serve a confrontare due brani interi.  Ordine fisso: inserimenti, proprietà di battuta, proprietà di traccia, celle, cancellazioni. */
export function diff(base: Song, result: Song, scope: Scope, whole = false): ChangeSet {
  needIds(base, "base"); needIds(result, "risultato");
  const from = base.bars.findIndex(b => b.id === scope.fromBar), to = base.bars.findIndex(b => b.id === scope.toBar);
  if (from < 0 || to < 0 || to < from) bad("ambito fuori dalla base");
  const baseIdx = new Map(base.bars.map((b, i) => [b.id!, i])), resIdx = new Map(result.bars.map((b, i) => [b.id!, i]));
  const scoped = scope.tracks === "all" ? base.tracks.map(t => t.id) : scope.tracks;
  const resTrack = new Map(result.tracks.map(t => [t.id, t]));
  for (const t of base.tracks) if (!resTrack.has(t.id)) bad(`la traccia ${t.id} non c'è nel risultato`);
  for (const t of scoped) if (!base.tracks.some(x => x.id === t)) bad(`traccia dell'ambito assente dalla base: ${t}`);

  const out: Op[] = [];
  // inserimenti, nell'ordine del risultato: ognuno cita la battuta che lo precede
  const added = new Set<BarId>();
  result.bars.forEach((b, i) => {
    if (baseIdx.has(b.id!)) return;
    const prev = i === 0 ? null : result.bars[i - 1].id!;
    const prevIdx = prev === null ? -1 : baseIdx.get(prev);
    const inside = prev === null ? whole && from === 0 : added.has(prev) || (prevIdx !== undefined && prevIdx >= from && (prevIdx < to || (whole && prevIdx === to && to === base.bars.length - 1)));
    if (!inside) return;
    added.add(b.id!);
    const cells: Record<TrackId, Beat[][]> = {};
    for (const t of base.tracks) cells[t.id] = clone(resTrack.get(t.id)!.bars[i]);
    out.push({ op: "insertBar", after: prev, bar: clone(b) as Bar, cells });
  });
  // proprietà di battuta
  for (let i = from; i <= to; i++) {
    const a = base.bars[i], r = resIdx.has(a.id!) ? result.bars[resIdx.get(a.id!)!] : null;
    if (!r) continue;
    const patch = propsPatch(a as unknown as Rec, r as unknown as Rec, ["id"]);
    if (patch) out.push({ op: "barProps", bar: a.id!, patch });
  }
  // proprietà di traccia
  for (const t of base.tracks) {
    if (!scoped.includes(t.id)) continue;
    const patch = propsPatch(t as unknown as Rec, resTrack.get(t.id)! as unknown as Rec, ["id", "bars"]);
    if (patch) out.push({ op: "trackProps", track: t.id, patch });
  }
  // celle
  for (let i = from; i <= to; i++) {
    const id = base.bars[i].id!, ri = resIdx.get(id);
    if (ri === undefined) continue;
    for (const t of base.tracks) {
      if (!scoped.includes(t.id)) continue;
      const was = t.bars[i], now = resTrack.get(t.id)!.bars[ri];
      if (!eq(was, now)) out.push({ op: "cell", bar: id, track: t.id, cell: clone(now) });
    }
  }
  // cancellazioni
  for (let i = from; i <= to; i++) if (!resIdx.has(base.bars[i].id!)) out.push({ op: "deleteBar", bar: base.bars[i].id! });
  return out;
}

/**
 * Un brano nuovo: `base` con le modifiche applicate. Non tocca `base` e non ne condivide nulla.
 * Con `lenient` le modifiche che citano ciò che nel brano non c'è più (battute o tracce tolte dopo) si saltano, e le tracce
 * nate dopo l'inserimento ricevono una cella vuota: serve a mostrare un'alternativa su un Originale cambiato.
 */
export function apply(base: Song, changes: ChangeSet, lenient = false): Song {
  needIds(base, "base");
  const song = clone(base);
  const bar = (id: unknown) => { const i = song.bars.findIndex(b => b.id === id); return i < 0 ? bad(`battuta sconosciuta ${String(id)}`) : i; };
  const track = (id: unknown): Track => song.tracks.find(t => t.id === id) ?? bad(`traccia sconosciuta ${String(id)}`);
  const patch = (target: Rec, p: Rec) => {
    for (const [k, v] of Object.entries(p)) { if (v === null) delete target[k]; else target[k] = clone(v); }
  };
  for (const o of changes) {
    try { step(o); } catch (e) { if (!lenient || !(e instanceof ChangeError)) throw e; }
  }
  return song;

  function step(o: Op) {
    switch (o.op) {
      case "cell": { const b = bar(o.bar); track(o.track).bars[b] = clone(o.cell); break; }
      case "barProps": patch(song.bars[bar(o.bar)] as unknown as Rec, o.patch); break;
      case "trackProps": patch(track(o.track) as unknown as Rec, o.patch); break;
      case "insertBar": {
        const at = o.after === null ? 0 : bar(o.after) + 1;
        if (song.bars.some(b => b.id === o.bar.id)) bad(`identità di battuta già presente ${o.bar.id}`);
        if (!lenient) {
          for (const t of song.tracks) if (!o.cells[t.id]) bad(`l'inserimento non ha la cella della traccia ${t.id}`);
          for (const k of Object.keys(o.cells)) track(k);
        }
        song.bars.splice(at, 0, clone(o.bar));
        for (const t of song.tracks) t.bars.splice(at, 0, o.cells[t.id] ? clone(o.cells[t.id]) : [[]]);
        break;
      }
      case "deleteBar": { const b = bar(o.bar); song.bars.splice(b, 1); for (const t of song.tracks) t.bars.splice(b, 1); break; }
      default: bad(`operazione sconosciuta ${String((o as { op?: unknown }).op)}`);
    }
  }
}
