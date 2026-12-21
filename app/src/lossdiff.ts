// Il confronto semantico: che cosa dice il brano completo che il file riletto dopo la scrittura non dice più.
// A differenza di `analyzeLoss`, che prevede la perdita dalle capacità del formato, questo guarda il risultato vero.
import type { Song } from "./model";
import { BAR_LOSS, BEAT_LOSS, Category, LossEntry, LossReport, NOTE_LOSS, assemble, isMaterial, locate } from "./loss";

type Rec = Record<string, unknown>;

/** Come un valore conta: falso, nullo, vuoto e assente sono la stessa cosa; l'ordine delle chiavi non conta. */
function norm(v: unknown): unknown {
  if (v === false || v === null || v === undefined) return undefined;
  if (Array.isArray(v)) return v.length ? v.map(x => norm(x) ?? null) : undefined;
  if (typeof v === "object") {
    const o: Rec = {};
    for (const k of Object.keys(v as Rec).sort()) { const x = norm((v as Rec)[k]); if (x !== undefined) o[k] = x; }
    return Object.keys(o).length ? o : undefined;
  }
  return v;
}
const show = (v: unknown): string | undefined => { const s = v === undefined ? "assente" : JSON.stringify(v); return s.length > 60 ? `${s.slice(0, 57)}…` : s; };

/** Confronta due elementi campo per campo. `removed` dà la categoria di un campo che nel riletto non c'è più. */
function diff(a: Rec, b: Rec, skip: Set<string>, removed: Record<string, Category>, found: (feature: string, category: Category, before: unknown, after: unknown) => void, changed: (k: string) => Category = () => "approximated"): void {
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (skip.has(k)) continue;
    const x = norm(a[k]), y = norm(b[k]);
    if (JSON.stringify(x) === JSON.stringify(y)) continue;
    found(k, y === undefined ? (removed[k] ?? "omitted") : x === undefined ? "approximated" : changed(k), x, y);
  }
}

const ENTITY = new Set(["id"]);
const POSITION = (n: Rec) => `${n.s}`;

export function compareSongs(complete: Song, reread: Song, extra: { opaqueInvalidated?: string[]; validation?: string[] } = {}): LossReport {
  const where = locate(complete), out = new Map<string, LossEntry>();
  const add = (category: Category, feature: string, track: number, bar: number, before?: unknown, after?: unknown, count = 1) => {
    const key = `${feature}|${track}|${bar}`, e = out.get(key);
    if (e) { e.count += count; return; }
    out.set(key, { category, feature, section: where[bar]?.section ?? null, group: where[bar]?.group ?? null, track, bar, count, material: isMaterial(feature, category), ...(before !== undefined || after !== undefined ? { before: show(before), after: show(after) } : {}) });
  };

  diff(complete as unknown as Rec, reread as unknown as Rec, new Set([...ENTITY, "bars", "tracks", "opaque"]), {}, (f, c, x, y) => add(c, f, -1, 0, x, y));

  // le ripetizioni espanse: le battute non corrispondono più una a una, e il resto del confronto non avrebbe senso
  const flattened = reread.bars.length > complete.bars.length && complete.bars.some(b => b.repeatEnd) && !reread.bars.some(b => b.repeatEnd);
  if (flattened) add("reinterpreted", "repeats", -1, 0, complete.bars.length, reread.bars.length, reread.bars.length - complete.bars.length);
  else if (reread.bars.length !== complete.bars.length) add("lost", "bars", -1, Math.min(complete.bars.length, reread.bars.length), complete.bars.length, reread.bars.length, Math.abs(reread.bars.length - complete.bars.length));
  const bars = flattened ? 0 : Math.min(complete.bars.length, reread.bars.length);

  for (let i = 0; i < bars; i++) diff(complete.bars[i] as unknown as Rec, reread.bars[i] as unknown as Rec, ENTITY, BAR_LOSS, (f, c, x, y) => add(c, f, -1, i, x, y));

  complete.tracks.forEach((t, ti) => {
    const r = reread.tracks[ti];
    if (!r) return add("lost", "track", ti, 0);
    diff(t as unknown as Rec, r as unknown as Rec, new Set([...ENTITY, "bars"]), {}, (f, c, x, y) => add(c, f, ti, 0, x, y));
    for (let i = 0; i < Math.min(bars, t.bars.length, r.bars.length); i++) {
      const voices = Math.max(t.bars[i].length, r.bars[i].length);
      for (let v = 0; v < voices; v++) {
        const A = t.bars[i][v] ?? [], B = r.bars[i][v] ?? [];
        for (let j = 0; j < Math.max(A.length, B.length); j++) {
          if (!B[j]) { add("lost", "beat", ti, i); continue; }
          if (!A[j]) { add("reinterpreted", "beat", ti, i); continue; }
          diff(A[j] as unknown as Rec, B[j] as unknown as Rec, new Set([...ENTITY, "notes"]), BEAT_LOSS, (f, c, x, y) => add(c, f, ti, i, x, y));
          notes(A[j].notes as unknown as Rec[], B[j].notes as unknown as Rec[], ti, i);
        }
      }
    }
  });
  reread.tracks.slice(complete.tracks.length).forEach((_, k) => add("reinterpreted", "track", complete.tracks.length + k, 0));

  function notes(A: Rec[], B: Rec[], ti: number, bar: number) {
    // le note si appaiano per corda, e dentro la corda per tasto: l'ordine in cui il file le elenca non conta
    const by = (l: Rec[]) => { const m = new Map<string, Rec[]>(); for (const n of l) m.set(POSITION(n), [...(m.get(POSITION(n)) ?? []), n]); for (const g of m.values()) g.sort((p, q) => Number(p.f) - Number(q.f)); return m; };
    const a = by(A), b = by(B);
    for (const s of new Set([...a.keys(), ...b.keys()])) {
      const X = a.get(s) ?? [], Y = b.get(s) ?? [];
      for (let k = 0; k < Math.max(X.length, Y.length); k++) {
        if (!Y[k]) add("lost", "note", ti, bar);
        else if (!X[k]) add("reinterpreted", "note", ti, bar);
        else diff(X[k], Y[k], ENTITY, NOTE_LOSS, (f, c, x, y) => add(c, f, ti, bar, x, y), k_ => (k_ === "f" || k_ === "s" ? "lost" : "approximated"));
      }
    }
  }

  // the blocks a format does not model: kept when the file read back holds the same payload for the same track, whatever bar they hung from
  const key = (e: { source: string; track: number; payload: string }) => `${e.source}|${e.track}|${e.payload}`;
  const back = new Set((reread.opaque ?? []).map(key));
  for (const e of complete.opaque ?? []) if (e.valid && !back.has(key(e))) add("omitted", "opaque", e.track, 0);
  for (const name of extra.opaqueInvalidated ?? []) add("invalidated", `opaque:${name}`, -1, 0);
  for (const msg of extra.validation ?? []) add("lost", `validation:${msg}`, -1, 0);
  return assemble(out.values());
}
