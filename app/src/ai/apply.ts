// Applicare all'Originale: un'operazione semantica esplicita e annullabile, controllata contro il brano com'è adesso.
// Si confrontano tre stati per ogni cella toccata: la base dell'anteprima, il risultato proposto e il brano corrente.
import { Song, Track } from "../model";
import { canon, isFrozen, propagate, sections } from "../sections";
import { closure, Preview, resultOf } from "./preview";
import { Op } from "./proposal";
import { moveSections, structureShape } from "./structure";

/** L'editor visto dall'assistente: una sola modifica annullabile, e la fotografia del brano di adesso. */
export interface EditPort { edit(label: string, fn: (song: Song) => void): { ok: boolean; why?: string }; snapshotNow(): Song }
export interface Conflict { track: string; bar: number; kind: "changed-since-base" | "removed" | "track-missing" | "frozen" | "structure" | "linked" }
export interface Expansion { link: string; name: string; occurrences: number }

type Cell = Track["bars"][number];
interface Write { track: number | { created: string }; ref: string; bar: number; cell: Cell }

/** Dove sono, nel brano corrente, le battute e le tracce che l'anteprima ricorda: per identità se ce l'hanno, altrimenti per posizione. */
function locate(base: Song, current: Song) {
  const barIds = new Map<string, number>();
  current.bars.forEach((b, i) => { if (b.id) barIds.set(b.id, i); });
  const trackIds = new Map<string, number>();
  current.tracks.forEach((t, i) => { if (t.id) trackIds.set(t.id, i); });
  return {
    bar: (bi: number): number | null => {
      const id = base.bars[bi]?.id;
      if (id) return barIds.get(id) ?? null;
      return bi < current.bars.length ? bi : null;
    },
    track: (ti: number): number | null => {
      const id = base.tracks[ti]?.id;
      if (id) return trackIds.get(id) ?? null;
      return ti < current.tracks.length ? ti : null;
    },
  };
}

/**
 * Che cosa farebbe applicare i cambiamenti scelti al brano di adesso: i conflitti (una cella cambiata dopo la base, una battuta o una traccia
 * sparita, una sezione bloccata), le sezioni collegate che si allargherebbero ad altre occorrenze, e il brano che ne verrebbe.
 * Una cella già uguale al risultato proposto, o ancora uguale alla base, non è un conflitto.
 */
export function plan(p: Preview, picked: string[], current: Song): { conflicts: Conflict[]; expansions: Expansion[]; result: Song; writes: Write[]; res: Song; created: Map<string, number>; moves: Op[] } {
  const want = new Set(closure(p, picked)), idx = new Set<number>();
  for (const c of p.changes) if (want.has(c.id)) c.ops.forEach(i => idx.add(i));
  const res = resultOf(p, picked), where = locate(p.base, current), conflicts: Conflict[] = [], writes: Write[] = [];
  const seen = new Set<string>(), flag = (c: Conflict) => { const k = `${c.track}:${c.bar}:${c.kind}`; if (!seen.has(k)) { seen.add(k); conflicts.push(c); } };
  const created = new Map<string, number>(); // id di addTrack -> posizione nel risultato
  const moves: Op[] = [];
  let next = p.base.tracks.length;
  p.candidate.ops.forEach((op: Op, i) => {
    if (!idx.has(i)) return;
    if (op.op === "addTrack") { created.set(op.id, next++); return; }
    if (op.op === "moveSection") { moves.push(op); return; }
    const isNew = created.has(op.track), ti = isNew ? -1 : p.refs[op.track];
    let cti: number | null = null;
    if (!isNew) {
      cti = ti === undefined ? null : where.track(ti);
      if (cti === null) { flag({ track: op.track, bar: op.from, kind: "track-missing" }); return; }
    }
    for (let b = op.from; b <= op.to; b++) {
      const cb = where.bar(b);
      if (cb === null) { flag({ track: op.track, bar: b, kind: "removed" }); continue; }
      if (isFrozen(current, cb)) { flag({ track: op.track, bar: cb, kind: "frozen" }); continue; }
      // la cella è stata scritta per questa battuta e per questa traccia: un tempo, un capotasto o un'accordatura diversi la rendono sbagliata
      if (JSON.stringify(p.base.bars[b]?.ts) !== JSON.stringify(current.bars[cb].ts)) { flag({ track: op.track, bar: cb, kind: "changed-since-base" }); continue; }
      if (!isNew && (p.base.tracks[ti].capo !== current.tracks[cti!].capo || JSON.stringify(p.base.tracks[ti].strings) !== JSON.stringify(current.tracks[cti!].strings))) { flag({ track: op.track, bar: cb, kind: "changed-since-base" }); continue; }
      const proposed = res.tracks[isNew ? created.get(op.track)! : ti].bars[b];
      if (!isNew) {
        const now = current.tracks[cti!].bars[cb], was = p.base.tracks[ti].bars[b];
        if (canon(now) === canon(proposed)) continue;           // già com'è proposto
        if (canon(now) !== canon(was)) { flag({ track: op.track, bar: cb, kind: "changed-since-base" }); continue; }
      }
      writes.push({ track: isNew ? { created: op.track } : cti!, ref: op.track, bar: cb, cell: structuredClone(proposed) });
    }
  });
  // le sezioni si possono spostare solo se sono ancora come nell'anteprima: altrimenti si sposterebbe la sezione sbagliata
  if (moves.length && structureShape(p.base) !== structureShape(current)) flag({ track: "", bar: 0, kind: "structure" });
  // il brano risultante: il corrente con solo queste celle riscritte e queste sezioni spostate
  // sezioni collegate: scrivere in un'occorrenza si riporta sulle altre. Due occorrenze scritte con musica diversa non si possono conciliare.
  const list = sections(current), expansions = new Map<string, Expansion>(), seenLinked = new Map<string, string>();
  for (const w of writes) {
    const s = list.find(x => w.bar >= x.from && w.bar <= x.to);
    if (!s?.link || s.count < 2) continue;
    if (!expansions.has(s.link)) expansions.set(s.link, { link: s.link, name: s.name ?? "", occurrences: s.count });
    const key = `${s.link}|${typeof w.track === "number" ? w.track : w.track.created}|${w.bar - s.from}`, mine = `${s.from}|${canon(w.cell)}`, other = seenLinked.get(key);
    if (other === undefined) seenLinked.set(key, mine);
    else if (other.split("|")[0] !== String(s.from) && other.slice(other.indexOf("|") + 1) !== canon(w.cell)) flag({ track: w.ref, bar: w.bar, kind: "linked" });
  }
  const result = structuredClone(current);
  settle(result, current, writes, res, created, moves);
  return { conflicts, expansions: [...expansions.values()], result, writes, res, created, moves };
}

/** Le celle approvate, riportate sulle occorrenze collegate come fa l'editor, poi le sezioni spostate: audizione e applicazione danno lo stesso brano. */
function settle(song: Song, current: Song, writes: Write[], res: Song, created: Map<string, number>, moves: Op[]) {
  writeAll(song, writes, res, created);
  if (writes.length) propagate(song, current, structuredClone(song), [...new Set(writes.map(w => w.bar))].map(bar => ({ bar })));
  moveSections(song, moves);
}

/** Scrive le celle approvate in `song`; le tracce nuove si aggiungono con le battute del brano di adesso. */
function writeAll(song: Song, writes: Write[], res: Song, created: Map<string, number>) {
  const made = new Map<string, Track>();
  for (const [id, at] of created) {
    const t = structuredClone(res.tracks[at]);
    t.bars = song.bars.map(() => [[]]);
    made.set(id, t);
  }
  for (const w of writes) {
    if (typeof w.track === "number") song.tracks[w.track].bars[w.bar] = structuredClone(w.cell);
    else made.get(w.track.created)!.bars[w.bar] = structuredClone(w.cell);
  }
  // le tracce nuove vanno nell'ordine della proposta
  for (const t of made.values()) song.tracks.push(t);
}

/** Applica i cambiamenti scelti in un solo passo annullabile. Con conflitti o con sezioni collegate non confermate non tocca nulla. */
export function apply(p: Preview, picked: string[], port: EditPort, confirmed: { expansions: boolean }): { applied: boolean; reason?: "conflict" | "expansion" | "rejected"; message?: string; conflicts?: Conflict[]; expansions?: Expansion[] } {
  const current = port.snapshotNow(), pl = plan(p, picked, current);
  if (pl.conflicts.length) return { applied: false, reason: "conflict", conflicts: pl.conflicts };
  if (pl.expansions.length && !confirmed.expansions) return { applied: false, reason: "expansion", expansions: pl.expansions };
  if (!pl.writes.length && !closure(p, picked).length) return { applied: false, reason: "rejected", message: "Non c'è nulla da applicare" };
  const out = port.edit(`Assistente: ${p.name}`, song => settle(song, current, pl.writes, pl.res, pl.created, pl.moves));
  return out.ok ? { applied: true } : { applied: false, reason: "rejected", ...(out.why ? { message: out.why } : {}) };
}
