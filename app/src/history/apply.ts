// Applicare modifiche semantiche a un brano (Spec 005, "Incoming proposals", "Reverting"): tutto o niente, senza spostare nulla in silenzio.
// Il brano di partenza non si tocca. Si lavora su una copia, si applicano le modifiche e si controlla che il risultato sia coerente:
// se una modifica non trova il suo bersaglio, o il bersaglio non è più com'era, o il risultato non è valido, non si applica niente.
import { Beat, Song, Track, barTicks, eachIdentified, voiceTicks } from "../model";
import { blocks, canon } from "../sections";
import { same } from "../snapshot";
import { Change, barKey, indexCell } from "./diff";
import type { Id } from "./ids";

export type ApplyResult =
  | { ok: true; song: Song; applied: string[] }
  | { ok: false; reason: "incoherent" | "dangling" | "stale"; change: string; detail: string };
export type Finding = { code: "rhythm" | "dangling" | "structure"; at: Id; track?: Id };

/** Ciò che non va in un brano. Non lo cambia. Una voce vuota non è un errore; una voce con musica deve riempire la battuta. */
export function validateSong(song: Song): Finding[] {
  const out: Finding[] = [], ids = new Set(song.tracks.map(t => t.id)), seen = new Set<string>(), twice = new Set<string>();
  eachIdentified(song, x => { if (!x.id) return; if (seen.has(x.id)) twice.add(x.id); seen.add(x.id); });
  for (const id of twice) out.push({ code: "structure", at: id });
  song.tracks.forEach(t => {
    if (t.bars.length !== song.bars.length) out.push({ code: "structure", at: t.id });
    t.bars.forEach((cell, i) => {
      const cap = barTicks(song.bars[i] ?? { ts: [4, 4] });
      for (const voice of cell) {
        if (voice.length && Math.abs(voiceTicks(voice) - cap) > 0.5) { out.push({ code: "rhythm", at: barKey(song, i), track: t.id }); break; }
      }
      for (const voice of cell) for (const b of voice) for (const n of b.notes) if (n.s < 0 || n.s >= t.strings.length) out.push({ code: "structure", at: n.id ?? barKey(song, i) });
    });
  });
  song.bars.forEach((b, i) => { if (b.apart?.some(x => !ids.has(x))) out.push({ code: "dangling", at: barKey(song, i) }); });
  for (const link of unsynchronized(song)) out.push({ code: "structure", at: link });
  return out;
}

/** Collegamenti le cui occorrenze non hanno lo stesso contenuto. Le tracce che un'occorrenza tiene a parte non contano. Non usa le impronte in memoria: il brano può essere in modifica. */
function unsynchronized(song: Song): Id[] {
  const groups = new Map<string, { from: number; to: number }[]>();
  for (const b of blocks(song)) if (b.link) groups.set(b.link, [...(groups.get(b.link) ?? []), b]);
  const parts = (b: { from: number; to: number }) => {
    const { id: _i, tempo: _t, link: _l, frozen: _f, apart, ...first } = song.bars[b.from];
    let head = canon(first);
    for (let i = b.from + 1; i <= b.to; i++) head += "," + canon(song.bars[i]);
    const out = new Map([["", head]]);
    for (const t of song.tracks) if (!apart?.includes(t.id)) out.set(t.id, t.bars.slice(b.from, b.to + 1).map(c => canon(c)).join("."));
    return out;
  };
  const bad: Id[] = [];
  for (const [link, list] of groups) {
    if (list.length < 2) continue;
    const first = parts(list[0]);
    if (list.slice(1).some(b => { for (const [k, v] of parts(b)) if (first.has(k) && first.get(k) !== v) return true; return false; })) bad.push(link);
  }
  return bad;
}

class Refusal {
  constructor(readonly reason: "incoherent" | "dangling" | "stale", readonly change: string, readonly detail: string) {}
}
const refuse = (reason: Refusal["reason"], c: Change, detail: string): never => { throw new Refusal(reason, c.id, detail); };
/** Il valore attuale è quello che la modifica si aspetta? Una proprietà che compare si aspetta di non esserci. */
const expects = (cur: unknown, c: Change) => (c.kind === "add" ? cur === undefined : same(cur, c.before));
const setField = (o: object, c: Change) => { const r = o as Record<string, unknown>; if (c.kind === "remove") delete r[c.field!]; else r[c.field!] = structuredClone(c.after); };
const grow = (cell: Beat[][], voice: number) => { while (cell.length <= voice) cell.push([]); return cell[voice]; };
const asc = (a: Change, b: Change) => (a.place?.index ?? 0) - (b.place?.index ?? 0);
const cut = <T,>(xs: T[], x: T) => { const i = xs.indexOf(x); if (i >= 0) xs.splice(i, 1); };

function run(base: Song, cs: Change[]): Song {
  const s = structuredClone(base), keyOf = (song: Song) => new Map(song.bars.map((_, i) => [barKey(song, i), i]));
  const at = keyOf(s), baseAt = keyOf(base);
  const track = (c: Change, id: Id | undefined): Track => s.tracks.find(t => t.id === id) ?? refuse("dangling", c, `track ${id} is not in the song`);
  const barOf = (c: Change, key: Id | undefined) => at.get(key as Id) ?? refuse("dangling", c, `bar ${key} is not in the song`);
  const cellOf = (c: Change) => track(c, c.trackId).bars[barOf(c, c.barId)];
  const field = (c: Change) => c.field !== undefined && c.kind !== "move";

  // 0. ciò che si toglie deve essere ancora com'era, controllato sul brano di partenza prima di toccare niente
  for (const c of cs) {
    if (c.kind !== "remove" || c.field !== undefined) continue;
    if (c.scope === "bar") {
      const i = baseAt.get(c.target) ?? refuse("dangling", c, `bar ${c.target} is not in the song`), was = c.before as { bar: unknown; cells: Record<Id, Beat[][]> };
      if (!same(base.bars[i], was.bar)) refuse("stale", c, `bar ${c.target} is not as it was`);
      for (const t of base.tracks) if (was.cells[t.id] && !same(t.bars[i], was.cells[t.id])) refuse("stale", c, `the content of bar ${c.target} in ${t.name} is not as it was`);
    } else if (c.scope === "track") {
      const t = base.tracks.find(x => x.id === c.target) ?? refuse("dangling", c, `track ${c.target} is not in the song`);
      if (!same(t, c.before)) refuse("stale", c, `track ${t.name} is not as it was`);
    } else if (c.scope === "beat" || c.scope === "note") {
      const cell = cellOf(c), x = c.scope === "beat" ? indexCell(cell).beats.get(c.target)?.beat : indexCell(cell).notes.get(c.target)?.note;
      if (!x) refuse("dangling", c, `${c.scope} ${c.target} is not in bar ${c.barId}`);
      if (!same(x, c.before)) refuse("stale", c, `${c.scope} ${c.target} is not as it was`);
    }
  }

  // 1. proprietà: del brano, delle tracce, delle battute, dei movimenti e delle note
  for (const c of cs) {
    if (!field(c)) continue;
    if (c.scope === "meta") {
      const f = c.field as "title" | "artist";
      if (c.target !== "song" || (f !== "title" && f !== "artist")) refuse("incoherent", c, `unknown property ${c.field}`);
      if (!expects(s[f], c)) refuse("stale", c, `the ${f} is not as it was`);
      s[f] = c.after as string;
    } else {
      const o = c.scope === "track" ? track(c, c.target)
        : c.scope === "bar" ? s.bars[barOf(c, c.target)]
        : c.scope === "beat" ? indexCell(cellOf(c)).beats.get(c.target)?.beat
        : c.scope === "note" ? indexCell(cellOf(c)).notes.get(c.target)?.note : undefined;
      if (!o) refuse("dangling", c, `${c.scope} ${c.target} is not in the song`);
      if (!expects((o as unknown as Record<string, unknown>)[c.field!], c)) refuse("stale", c, `${c.field} of ${c.scope} ${c.target} is not as it was`);
      setField(o!, c);
    }
  }

  // 2. dentro le celle: note spostate staccate, note e movimenti tolti, movimenti spostati e aggiunti, note aggiunte e spostate
  const of = (scope: string, kind: string) => cs.filter(c => c.scope === scope && c.kind === kind && c.field === undefined);
  const noteMoves = cs.filter(c => c.scope === "note" && c.kind === "move");
  const detached = noteMoves.map(c => {
    const found = indexCell(cellOf(c)).notes.get(c.target) ?? refuse("dangling", c, `note ${c.target} is not in bar ${c.barId}`);
    cut(indexCell(cellOf(c)).beats.get(found.beat)!.beat.notes, found.note);
    return found.note;
  });
  for (const c of of("note", "remove")) { const e = indexCell(cellOf(c)).notes.get(c.target)!; cut(indexCell(cellOf(c)).beats.get(e.beat)!.beat.notes, e.note); }
  for (const c of of("beat", "remove")) { const cell = cellOf(c), e = indexCell(cell).beats.get(c.target)!; cut(cell[e.voice], e.beat); }
  const beatMoves = cs.filter(c => c.scope === "beat" && c.kind === "move");
  const lifted = beatMoves.map(c => { const cell = cellOf(c), e = indexCell(cell).beats.get(c.target) ?? refuse("dangling", c, `beat ${c.target} is not in bar ${c.barId}`); cut(cell[e.voice], e.beat); return e.beat; });
  // i movimenti spostati rientrano nel posto che hanno tra quelli comuni, dal più vicino all'inizio
  beatMoves.map((c, i) => ({ c, beat: lifted[i] })).sort((p, q) => (p.c.after as { index: number }).index - (q.c.after as { index: number }).index).forEach(({ c, beat }) => {
    const to = c.after as { voice: number; index: number }, v = grow(cellOf(c), to.voice);
    v.splice(Math.min(to.index, v.length), 0, beat);
  });
  for (const c of of("beat", "add").sort((p, q) => (p.place!.voice! - q.place!.voice!) || p.place!.index - q.place!.index)) {
    const cell = cellOf(c);
    if (indexCell(cell).beats.has(c.target)) refuse("stale", c, `beat ${c.target} is already in bar ${c.barId}`);
    const v = grow(cell, c.place!.voice ?? 0);
    v.splice(Math.min(c.place!.index, v.length), 0, structuredClone(c.after as Beat));
  }
  const inserts = [...of("note", "add").map(c => ({ c, note: structuredClone(c.after) as Beat["notes"][number] })), ...noteMoves.map((c, i) => ({ c, note: detached[i] }))];
  inserts.sort((p, q) => asc(p.c, q.c)).forEach(({ c, note }) => {
    const cell = cellOf(c), idx = indexCell(cell);
    if (c.kind === "add" && idx.notes.has(c.target)) refuse("stale", c, `note ${c.target} is already in bar ${c.barId}`);
    const parent = idx.beats.get(c.place!.parent!)?.beat ?? refuse("dangling", c, `beat ${c.place!.parent} is not in bar ${c.barId}`);
    parent.notes.splice(Math.min(c.place!.index, parent.notes.length), 0, note);
  });

  // 3. struttura: battute e tracce che si tolgono, battute che si spostano, battute e tracce che si aggiungono
  for (const c of cs.filter(x => x.scope === "bar" && x.kind === "remove" && x.field === undefined).sort((p, q) => barOf(q, q.target) - barOf(p, p.target))) {
    const i = s.bars.findIndex((_, k) => barKey(s, k) === c.target);
    s.bars.splice(i, 1); s.tracks.forEach(t => t.bars.splice(i, 1));
  }
  for (const c of cs.filter(x => x.scope === "track" && x.kind === "remove" && x.field === undefined)) cut(s.tracks, track(c, c.target));
  // le tracce spostate escono e rientrano nel posto che hanno tra quelle comuni, dal più vicino all'inizio
  const trackMoves = cs.filter(c => c.scope === "track" && c.kind === "move");
  const trackLifted = trackMoves.map(c => { const t = track(c, c.target); cut(s.tracks, t); return t; });
  trackMoves.map((c, i) => ({ c, t: trackLifted[i] })).sort((p, q) => asc(p.c, q.c)).forEach(({ c, t }) => s.tracks.splice(Math.min(c.place!.index, s.tracks.length), 0, t));
  const moves = cs.filter(c => c.scope === "meta" && c.kind === "move");
  const blocksOut = moves.map(c => {
    const i = s.bars.findIndex((_, k) => barKey(s, k) === c.target);
    if (i < 0) refuse("dangling", c, `bar ${c.target} is not in the song`);
    const n = c.span ?? 1;
    return { c, bars: s.bars.splice(i, n), cells: s.tracks.map(t => t.bars.splice(i, n)) };
  });
  for (const m of blocksOut.sort((p, q) => asc(p.c, q.c))) {
    const to = Math.min(m.c.place!.index, s.bars.length);
    s.bars.splice(to, 0, ...m.bars); s.tracks.forEach((t, k) => t.bars.splice(to, 0, ...m.cells[k]));
  }
  for (const c of cs.filter(x => x.scope === "bar" && x.kind === "add" && x.field === undefined).sort(asc)) {
    if (s.bars.some((_, k) => barKey(s, k) === c.target)) refuse("stale", c, `bar ${c.target} is already in the song`);
    const to = Math.min(c.place!.index, s.bars.length), p = c.after as { bar: unknown; cells: Record<Id, Beat[][]> };
    s.bars.splice(to, 0, structuredClone(p.bar) as Song["bars"][number]);
    s.tracks.forEach(t => t.bars.splice(to, 0, structuredClone(p.cells[t.id] ?? [[]])));
  }
  for (const c of cs.filter(x => x.scope === "track" && x.kind === "add" && x.field === undefined).sort(asc)) {
    if (s.tracks.some(t => t.id === c.target)) refuse("stale", c, `track ${c.target} is already in the song`);
    s.tracks.splice(Math.min(c.place!.index, s.tracks.length), 0, structuredClone(c.after as Track));
  }
  return s;
}

/** Applica le modifiche al brano, tutte o nessuna. Rende una copia, mai il brano di partenza cambiato. */
export function applyChanges(base: Song, changes: Change[]): ApplyResult {
  try {
    const song = run(base, changes);
    // si rifiuta solo ciò che l'applicazione ha introdotto: un brano già imperfetto non blocca modifiche che non c'entrano
    const key = (f: Finding) => `${f.code}|${f.at}|${f.track ?? ""}`, had = new Set(validateSong(base).map(key)), fresh = validateSong(song).filter(f => !had.has(key(f)));
    if (fresh.length) {
      const f = fresh[0], inLink = new Set(blocks(song).filter(x => x.link === f.at).flatMap(x => Array.from({ length: x.to - x.from + 1 }, (_, k) => barKey(song, x.from + k))));
      const culprit = changes.find(c => c.barId === f.at && (f.track === undefined || c.trackId === f.track)) ?? changes.find(c => c.target === f.at) ?? changes.find(c => c.barId && inLink.has(c.barId)) ?? changes[0];
      const what = f.code === "rhythm" ? `a voice in bar ${f.at} would not fill the bar` : f.code === "dangling" ? `bar ${f.at} refers to something that is not in the song` : `the structure around ${f.at} would be inconsistent`;
      return { ok: false, reason: "incoherent", change: culprit?.id ?? "", detail: what };
    }
    return { ok: true, song, applied: changes.map(c => c.id) };
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, reason: e.reason, change: e.change, detail: e.detail };
    throw e;
  }
}
