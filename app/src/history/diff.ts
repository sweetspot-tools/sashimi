// Differenza semantica tra due stati del brano (Spec 005, "Comparing musical states").
// Si lavora sulle fotografie immutabili di `snapshot.ts`: una battuta o una cella con lo stesso riferimento ha lo stesso contenuto e non si legge.
// Battute, tracce, movimenti e note si abbinano per identità; la posizione serve solo a chi non ne ha una.
import type { Bar, Beat, Note, Song, Track } from "../model";
import { Block, blocks } from "../sections";
import { same } from "../snapshot";
import type { Id } from "./ids";

export type ChangeKind = "add" | "remove" | "replace" | "move";
export type Scope = "note" | "beat" | "bar" | "track" | "meta";
export interface Change {
  /** Deterministico: `${kind}:${scope}:${target}:${field ?? ""}`. */
  id: string;
  kind: ChangeKind; scope: Scope; target: Id; field?: string;
  /** Battuta del brano nuovo, o del vecchio per una cancellazione; -1 per ciò che non sta in una battuta. */
  bar: number; track?: number; section?: string; link?: string;
  before?: unknown; after?: unknown;
  /** Dove sta, per chi deve applicarla: identità della traccia e della battuta (del brano nuovo, del vecchio per una cancellazione). */
  trackId?: Id; barId?: Id;
  /** Dove si inserisce o si sposta: la voce, la posizione (nel brano nuovo) e il genitore, se c'è (il movimento per una nota). Per una battuta spostata la posizione è tra le battute che ci sono da entrambe le parti. */
  place?: { voice?: number; index: number; parent?: Id };
  /** Battute spostate insieme, la prima è `target`. */
  span?: number;
}
export interface ChangeGroup {
  key: string; section?: string; link?: string; track?: number;
  /** Prima e ultima battuta toccate; [-1, -1] per le modifiche che non stanno in una battuta. */
  bars: [number, number]; changes: Change[];
}

/** Dove sta ogni battuta: la sezione che la contiene e il suo collegamento. */
function locator(song: Song): (bar: number) => { section?: string; link?: string } {
  let at: Map<number, Block> | null = null;
  return bar => {
    if (!at) { at = new Map(); for (const b of blocks(song)) for (let i = b.from; i <= b.to; i++) at.set(i, b); }
    const b = at.get(bar);
    return b ? { ...(b.name ? { section: b.name } : {}), ...(b.link ? { link: b.link } : {}) } : {};
  };
}

/** Gli indici che formano la sottosequenza crescente più lunga: ciò che non ne fa parte è stato spostato. */
function stable(order: number[]): Set<number> {
  const tails: number[] = [], prev: number[] = new Array(order.length).fill(-1);
  for (let i = 0; i < order.length; i++) {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (order[tails[m]] < order[i]) lo = m + 1; else hi = m; }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const keep = new Set<number>();
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) keep.add(i);
  return keep;
}

interface Where { song: Song; bar: number; track?: number }
export interface BeatAt { beat: Beat; voice: number; index: number }
export interface NoteAt { note: Note; beat: string; index: number }
export function indexCell(cell: Beat[][]): { beats: Map<string, BeatAt>; notes: Map<string, NoteAt>; order: Map<string, number> } {
  const beats = new Map<string, BeatAt>(), notes = new Map<string, NoteAt>(), order = new Map<string, number>();
  cell.forEach((voice, v) => voice.forEach((b, i) => {
    const key = b.id ?? `@${v}:${i}`;
    beats.set(key, { beat: b, voice: v, index: i }); order.set(key, i);
    b.notes.forEach((n, k) => notes.set(n.id ?? `@${key}:${k}`, { note: n, beat: key, index: k }));
  }));
  return { beats, notes, order };
}

/** La chiave con cui si cita una battuta: la sua identità, o la posizione per chi non ne ha una. */
export const barKey = (s: Song, i: number) => s.bars[i]?.id ?? `@${i}`;

export function diffSongs(a: Song, b: Song): Change[] {
  if (a === b) return [];
  const out: Change[] = [], locA = locator(a), locB = locator(b);
  const push = (kind: ChangeKind, scope: Scope, target: Id, w: Where, extra: { field?: string; before?: unknown; after?: unknown; place?: Change["place"]; span?: number } = {}) => {
    const where = w.bar >= 0 ? (w.song === a ? locA : locB)(w.bar) : {};
    out.push({
      id: `${kind}:${scope}:${target}:${extra.field ?? ""}`, kind, scope, target, ...(extra.field !== undefined ? { field: extra.field } : {}),
      bar: w.bar, ...(w.track !== undefined ? { track: w.track, trackId: w.song.tracks[w.track].id } : {}), ...(w.bar >= 0 ? { barId: barKey(w.song, w.bar) } : {}), ...where,
      ...(extra.before !== undefined ? { before: extra.before } : {}), ...(extra.after !== undefined ? { after: extra.after } : {}),
      ...(extra.place ? { place: extra.place } : {}), ...(extra.span ? { span: extra.span } : {}),
    });
  };
  /** Un campo per volta: presente da una parte sola è un'aggiunta o una cancellazione, in entrambe diverso una sostituzione. */
  const fields = (x: object, y: object, skip: string[], scope: Scope, target: Id, w: Where) => {
    const p = x as Record<string, unknown>, q = y as Record<string, unknown>;
    for (const k of new Set([...Object.keys(p), ...Object.keys(q)])) {
      if (skip.includes(k) || same(p[k], q[k])) continue;
      const before = p[k], after = q[k];
      push(before === undefined ? "add" : after === undefined ? "remove" : "replace", scope, target, w, { field: k, before, after });
    }
  };

  // brano
  for (const k of ["title", "artist"] as const) if (a[k] !== b[k]) push("replace", "meta", "song", { song: b, bar: -1 }, { field: k, before: a[k], after: b[k] });

  // tracce
  const ta = new Map(a.tracks.map((t, i) => [t.id, i])), tb = new Map(b.tracks.map((t, i) => [t.id, i]));
  // una traccia che si aggiunge o si toglie porta con sé tutto il suo contenuto, battute comprese
  for (const [id, i] of tb) if (!ta.has(id)) push("add", "track", id, { song: b, bar: -1, track: i }, { after: b.tracks[i], place: { index: i } });
  for (const [id, i] of ta) if (!tb.has(id)) push("remove", "track", id, { song: a, bar: -1, track: i }, { before: a.tracks[i], place: { index: i } });
  const tracks: [Track, Track, number][] = [];
  for (const [id, i] of tb) {
    const j = ta.get(id);
    if (j === undefined) continue;
    const x = a.tracks[j], y = b.tracks[i];
    tracks.push([x, y, i]);
    if (x !== y) fields(x, y, ["id", "bars"], "track", id, { song: b, bar: -1, track: i });
  }

  // l'ordine delle tracce: quelle che non stanno nella sottosequenza stabile sono state spostate; il posto è tra le tracce che ci sono da entrambe le parti
  const commonTracks = [...ta].filter(([id]) => tb.has(id));
  const trackRank = new Map([...tb].filter(([id]) => ta.has(id)).map(([id], r) => [id, r]));
  const trackKeep = stable(commonTracks.map(([id]) => tb.get(id)!));
  commonTracks.forEach(([id, from], k) => {
    if (!trackKeep.has(k)) push("move", "track", id, { song: b, bar: -1, track: tb.get(id)! }, { field: "position", before: from, after: tb.get(id)!, place: { index: trackRank.get(id)! } });
  });

  // battute
  const ia = new Map(a.bars.map((x, i) => [x.id ?? `@${i}`, i])), ib = new Map(b.bars.map((x, i) => [x.id ?? `@${i}`, i]));
  // una battuta che si aggiunge o si toglie porta il contenuto delle sue celle nelle tracce che ci sono da entrambe le parti
  const cellsOf = (song: Song, i: number) => Object.fromEntries(tracks.map(([x, y]) => { const t = song === a ? x : y; return [t.id, t.bars[i]]; }));
  for (const [id, i] of ib) if (!ia.has(id)) push("add", "bar", id, { song: b, bar: i }, { after: { bar: b.bars[i], cells: cellsOf(b, i) }, place: { index: i } });
  for (const [id, i] of ia) if (!ib.has(id)) push("remove", "bar", id, { song: a, bar: i }, { before: { bar: a.bars[i], cells: cellsOf(a, i) }, place: { index: i } });
  const common = [...ia].filter(([id]) => ib.has(id)); // nell'ordine del brano vecchio
  const rank = new Map([...ib].filter(([id]) => ia.has(id)).map(([id], r) => [id, r])); // posto tra le battute comuni, nel brano nuovo
  const keep = stable(common.map(([id]) => ib.get(id)!));
  for (let k = 0; k < common.length; k++) {
    if (keep.has(k)) continue;
    const [id, from] = common[k], to = ib.get(id)!, [pid, pfrom] = common[k - 1] ?? [];
    // le battute spostate insieme (contigue prima e dopo) sono un solo spostamento: quello della prima
    if (k > 0 && !keep.has(k - 1) && ib.get(pid)! + 1 === to && pfrom + 1 === from) continue;
    let span = 1;
    while (k + span < common.length && !keep.has(k + span) && ib.get(common[k + span][0])! === to + span && common[k + span][1] === from + span) span++;
    push("move", "meta", id, { song: b, bar: to }, { field: "position", before: from, after: to, place: { index: rank.get(id)! }, ...(span > 1 ? { span } : {}) });
  }
  for (const [id, i] of ib) {
    const j = ia.get(id);
    if (j !== undefined && a.bars[j] !== b.bars[i]) fields(a.bars[j] as Bar, b.bars[i] as Bar, ["id"], "bar", id, { song: b, bar: i });
  }

  // celle: solo quelle con un riferimento diverso, di tracce e battute che ci sono da entrambe le parti
  for (const [x, y, ti] of tracks) {
    for (const [id, i] of ib) {
      const j = ia.get(id);
      if (j === undefined) continue;
      const ca = x.bars[j], cb = y.bars[i];
      if (ca === cb) continue;
      cell(ca, cb, { song: b, bar: i, track: ti });
    }
  }

  function cell(ca: Beat[][], cb: Beat[][], w: Where) {
    const A = indexCell(ca), B = indexCell(cb), added = new Set<string>(), removed = new Set<string>();
    for (const [key, at] of B.beats) if (!A.beats.has(key)) { added.add(key); push("add", "beat", key, w, { after: at.beat, place: { voice: at.voice, index: at.index } }); }
    for (const key of A.beats.keys()) if (!B.beats.has(key)) { removed.add(key); push("remove", "beat", key, w, { before: A.beats.get(key)!.beat }); }
    // la posizione di un movimento si misura tra quelli che ci sono da entrambe le parti: una cancellazione accanto non sposta nessuno
    const rank = (m: typeof A) => { const seen = new Map<number, number>(), r = new Map<string, number>(); for (const [key, at] of m.beats) if (!added.has(key) && !removed.has(key)) { const n = seen.get(at.voice) ?? 0; r.set(key, n); seen.set(at.voice, n + 1); } return r; };
    const ra = rank(A), rb = rank(B);
    for (const [key, at] of B.beats) {
      const was = A.beats.get(key);
      if (!was) continue;
      if (was.voice !== at.voice || ra.get(key) !== rb.get(key)) push("move", "beat", key, w, { field: "position", before: { voice: was.voice, index: ra.get(key) }, after: { voice: at.voice, index: rb.get(key) } });
      if (was.beat !== at.beat) fields(was.beat, at.beat, ["id", "notes"], "beat", key, w);
    }
    for (const [key, at] of B.notes) {
      const was = A.notes.get(key);
      if (!was) { if (!added.has(at.beat)) push("add", "note", key, w, { after: at.note, place: { parent: at.beat, index: at.index } }); continue; }
      if (was.beat !== at.beat) push("move", "note", key, w, { field: "beat", before: was.beat, after: at.beat, place: { parent: at.beat, index: at.index } });
      if (was.note !== at.note) fields(was.note, at.note, ["id"], "note", key, w);
    }
    for (const [key, at] of A.notes) if (!B.notes.has(key) && !removed.has(at.beat)) push("remove", "note", key, w, { before: at.note });
  }

  return out;
}

/** Le differenze raggruppate come le leggerebbe un musicista: per sezione, poi per traccia, poi per battute contigue. Le occorrenze di una sezione collegata sono un gruppo solo. */
export function groupChanges(cs: Change[]): ChangeGroup[] {
  const by = new Map<string, Change[]>();
  for (const c of cs) {
    const base = c.bar < 0 ? `${c.scope}:${c.track ?? ""}` : `${c.link ? `link:${c.link}` : `section:${c.section ?? ""}`}|${c.track ?? ""}`;
    const list = by.get(base);
    if (list) list.push(c); else by.set(base, [c]);
  }
  const groups: ChangeGroup[] = [], made = new Map<string, number>();
  for (const [base, list] of by) {
    const sorted = list.slice().sort((p, q) => p.bar - q.bar);
    let run: Change[] = [];
    const flush = () => {
      if (!run.length) return;
      const first = run[0], bars: [number, number] = [first.bar, run[run.length - 1].bar];
      const n = made.get(base) ?? 0;
      made.set(base, n + 1);
      groups.push({ key: `${base}#${n}`, ...(first.section ? { section: first.section } : {}), ...(first.link ? { link: first.link } : {}), ...(first.track !== undefined ? { track: first.track } : {}), bars, changes: run });
      run = [];
    };
    for (const c of sorted) {
      if (run.length && !c.link && c.bar - run[run.length - 1].bar > 1) flush();
      run.push(c);
    }
    flush();
  }
  // nell'ordine del brano: per prima battuta della sezione, poi traccia, poi battute
  const start = new Map<string, number>();
  for (const g of groups) { const s = g.section ?? ""; start.set(s, Math.min(start.get(s) ?? Infinity, g.bars[0])); }
  return groups.sort((p, q) => (start.get(p.section ?? "") ?? 0) - (start.get(q.section ?? "") ?? 0) || (p.track ?? -1) - (q.track ?? -1) || p.bars[0] - q.bars[0]);
}
