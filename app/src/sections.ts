// Sezioni della canzone. Le occorrenze collegate hanno lo stesso `link` sulla prima battuta e lo stesso contenuto:
// nel brano sono scritte per esteso, e ogni modifica a una si riporta sulle altre nello stesso passo.
import { Song } from "./model";

export interface Block { from: number; to: number; name?: string; link?: string }
export interface Section extends Block {
  /** Occorrenza numero `nth` di `count`; `def` numera le sezioni diverse. */
  nth: number; count: number; def: number;
  /** Uguale a un'altra sezione con lo stesso nome, ma non collegata. */
  twin: boolean;
}

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const newLink = () => Math.random().toString(36).slice(2, 10);

export function blocks(song: Song): Block[] {
  const out: Block[] = [];
  song.bars.forEach((b, i) => { if (!i || b.section) out.push({ from: i, to: i, name: b.section, link: b.section ? b.link : undefined }); else out[out.length - 1].to = i; });
  return out;
}

/* Impronte: battute e celle fotografate non cambiano, quindi ognuna si legge una volta sola. */
const prints = new WeakMap<object, number>(), known = new Map<string, number>();
const canon = (v: unknown): string => Array.isArray(v) ? `[${v.map(canon).join()}]` : v && typeof v === "object"
  ? `{${Object.keys(v).sort().filter(k => (v as Record<string, unknown>)[k] !== undefined).map(k => `${k}:${canon((v as Record<string, unknown>)[k])}`).join()}}` : JSON.stringify(v);
function print(o: object): number {
  let n = prints.get(o);
  if (!n) { const s = canon(o); n = known.get(s); if (!n) known.set(s, (n = known.size + 1)); prints.set(o, n); }
  return n;
}
/** Contenuto di una sezione in una fotografia. La velocità d'ingresso appartiene all'occorrenza, non alla sezione. */
function content(snap: Song, b: Block): string {
  const { tempo: _t, link: _l, frozen: _f, ...first } = snap.bars[b.from];
  let s = canon(first);
  for (let i = b.from; i <= b.to; i++) { if (i > b.from) s += "," + print(snap.bars[i]); for (const t of snap.tracks) s += "." + print(t.bars[i]); }
  return s;
}

let seen: { bars: object; tracks: object; list: Section[] } | null = null;
/** Sezioni del brano fotografato, con numero di occorrenze. */
export function sections(snap: Song): Section[] {
  if (seen && seen.bars === snap.bars && seen.tracks === snap.tracks) return seen.list;
  const list = blocks(snap), defs = new Map<string, number>(), total = new Map<string, number>(), nth = new Map<string, number>(), same = new Map<string, Set<string>>();
  const id = (b: Block) => b.link ?? `@${b.from}`, texts = list.map(b => (b.name ? content(snap, b) : `@${b.from}`));
  list.forEach((b, i) => { const k = id(b); total.set(k, (total.get(k) ?? 0) + 1); same.set(texts[i], (same.get(texts[i]) ?? new Set()).add(k)); if (!defs.has(k)) defs.set(k, defs.size); });
  const out = list.map((b, i) => { const k = id(b), n = (nth.get(k) ?? 0) + 1; nth.set(k, n); return { ...b, nth: n, count: total.get(k)!, def: defs.get(k)!, twin: same.get(texts[i])!.size > 1 }; });
  seen = { bars: snap.bars, tracks: snap.tracks, list: out };
  return out;
}
/** Colore di una sezione: uguale per tutte le sue occorrenze. */
export const hue = (s: Section) => Math.round((s.def * 137.5 + 265) % 360);

/** Un collegamento con una sola occorrenza non è un collegamento. */
export function tidyLinks(song: Song) {
  const n = new Map<string, number>();
  for (const b of song.bars) { if (b.link && !b.section) delete b.link; if (b.link) n.set(b.link, (n.get(b.link) ?? 0) + 1); }
  for (const b of song.bars) if (b.link && n.get(b.link)! < 2) delete b.link;
}

/** Riporta sulle occorrenze collegate ciò che è cambiato in una. Rende quante ne ha toccate e il nome. */
export function propagate(song: Song, before: Song, after: Song, marks: { bar: number }[]): { count: number; name: string } | null {
  const groups = new Map<string, Block[]>(), was = new Map<string, Block>();
  for (const b of blocks(after)) if (b.link) groups.set(b.link, [...(groups.get(b.link) ?? []), b]);
  if (!groups.size) return null;
  for (const b of blocks(before)) if (b.link && !was.has(b.link)) was.set(b.link, b);
  const jobs: { at: Block; bars: Song["bars"]; cells: Song["tracks"][0]["bars"][] }[] = [];
  let name = "";
  for (const [link, all] of groups) {
    let list = all.map(b => ({ b, s: content(after, b) }));
    if (list.every(x => x.s === list[0].s)) continue;
    const old = was.get(link);
    if (old && after.bars.length === before.bars.length) {
      // è cambiato il confine, non la musica: quella occorrenza diventa una sezione a sé
      const len = old.to - old.from;
      list = list.filter(x => { if (x.b.to - x.b.from === len) return true; delete song.bars[x.b.from].link; return false; });
    }
    const base = old && content(before, old), changed = list.filter(x => x.s !== base);
    const src = changed.find(x => marks[0].bar >= x.b.from && marks[0].bar <= x.b.to) ?? changed[0];
    if (!src) continue;
    const bars = song.bars.slice(src.b.from, src.b.to + 1), cells = song.tracks.map(t => t.bars.slice(src.b.from, src.b.to + 1));
    for (const x of list) if (x.s !== src.s) { name = src.b.name ?? ""; jobs.push({ at: x.b, bars: clone(bars), cells: clone(cells) }); }
  }
  for (const j of jobs.sort((a, b) => b.at.from - a.at.from)) {
    const n = j.at.to - j.at.from + 1, d = j.bars.length - n, tempo = song.bars[j.at.from].tempo;
    if (tempo) j.bars[0].tempo = tempo; else delete j.bars[0].tempo;
    song.bars.splice(j.at.from, n, ...j.bars);
    song.tracks.forEach((t, i) => t.bars.splice(j.at.from, n, ...j.cells[i]));
    for (const m of marks) if (m.bar > j.at.to) m.bar += d;
  }
  return jobs.length ? { count: jobs.length, name } : null;
}

export interface Piece extends Block { /** Copia indipendente, con un nome suo. */ variation?: boolean }
/** Rimonta il brano con i pezzi indicati, nell'ordine indicato. Un pezzo usato più volte diventa un'occorrenza collegata. */
export function assemble(song: Song, pieces: Piece[]) {
  const names = new Set(song.bars.map(b => b.section).filter(Boolean)), used = new Set<number>(), bars: Song["bars"] = [], cells = song.tracks.map((): Song["tracks"][0]["bars"] => []);
  // velocità in vigore all'inizio di ogni battuta, com'era prima
  const speed: number[] = [];
  song.bars.forEach((b, i) => speed.push(b.tempo ?? speed[i - 1] ?? 120));
  const times = new Map<number, number>();
  for (const p of pieces) if (!p.variation) times.set(p.from, (times.get(p.from) ?? 0) + 1);
  let now = NaN;
  for (const p of pieces) {
    const first = song.bars[p.from];
    if ((pieces.length > 1 && p !== pieces[0]) || times.get(p.from)! > 1) first.section ??= "Inizio";
    if (times.get(p.from)! > 1) first.link ??= newLink();
  }
  for (const p of pieces) {
    const fresh = used.has(p.from) || p.variation, take = <T,>(a: T[]) => { const s = a.slice(p.from, p.to + 1); return fresh ? clone(s) : s; };
    const b = take(song.bars), start = speed[p.from];
    if (!p.variation) used.add(p.from);
    if (p.variation) {
      delete b[0].link; delete b[0].frozen;
      const stem = (b[0].section ?? "Inizio").replace(/ \d+$/, "");
      let n = 2; while (names.has(`${stem} ${n}`)) n++;
      names.add((b[0].section = `${stem} ${n}`));
    }
    // ogni sezione tiene la velocità che aveva, qualunque cosa le venga messa prima
    if (now !== start) b[0].tempo = start;
    now = speed[p.to];
    bars.push(...b);
    song.tracks.forEach((t, i) => cells[i].push(...take(t.bars)));
  }
  song.bars = bars;
  song.tracks.forEach((t, i) => (t.bars = cells[i]));
}

/** Nome libero per una nuova versione: «chorus» diventa «chorus 2», poi «chorus 3». */
export function nextName(song: Song, name = "Inizio") {
  const names = new Set(song.bars.map(b => b.section)), stem = name.replace(/ \d+$/, "");
  let n = 2; while (names.has(`${stem} ${n}`)) n++;
  return `${stem} ${n}`;
}
/** Fa delle battute da..a una sezione sola con il nome dato. Il resto della sezione che le conteneva prende un nome nuovo, «Strofa» diventa «Strofa 2». */
export function carve(song: Song, from: number, to: number, name: string) {
  const list = blocks(song), last = list.find(x => to >= x.from && to <= x.to)!, exact = list.some(x => x.from === from && x.to === to);
  if (!exact) for (let i = from; i <= to; i++) { delete song.bars[i].link; if (i > from) delete song.bars[i].section; }
  song.bars[from].section = name;
  const rest = song.bars[to + 1];
  if (rest && !rest.section) rest.section = nextName(song, last.name);
}

/** Battute che ripetono una sezione già comparsa prima: si leggono, ma si modificano dall'originale. */
const reps = new WeakMap<object, (Block | null)[]>();
export function isRepeat(song: Song, bar: number): Block | null {
  let list = reps.get(song.bars);
  if (!list) {
    const seen = new Set<string>();
    list = [];
    for (const b of blocks(song)) { const r = b.link && seen.has(b.link) ? b : null; if (b.link) seen.add(b.link); for (let i = b.from; i <= b.to; i++) list.push(r); }
    reps.set(song.bars, list);
  }
  return list[bar] ?? null;
}
/** Una ripetizione cambiata da sola, cioè non dall'originale: rende il collegamento e quale occorrenza. */
export function lockedChange(before: Song, after: Song): { link: string; nth: number; name: string } | null {
  const groups = new Map<string, Block[]>(), was = new Map<string, Block>();
  for (const b of blocks(after)) if (b.link) groups.set(b.link, [...(groups.get(b.link) ?? []), b]);
  if (!groups.size) return null;
  for (const b of blocks(before)) if (b.link && !was.has(b.link)) was.set(b.link, b);
  for (const [link, list] of groups) {
    const old = was.get(link);
    if (!old || list.length < 2) continue;
    const base = content(before, old), first = content(after, list[0]);
    for (let k = 1; k < list.length; k++) { const s = content(after, list[k]); if (s !== base && s !== first) return { link, nth: k, name: list[k].name ?? "" }; }
  }
  return null;
}

/** Collega le sezioni con lo stesso nome e lo stesso contenuto. Rende quante sezioni sono collegate così. */
export function linkTwins(song: Song, snap: Song): number {
  const by = new Map<string, Block[]>();
  let n = 0;
  for (const b of blocks(snap)) if (b.name) { const c = content(snap, b); by.set(c, [...(by.get(c) ?? []), b]); }
  for (const list of by.values()) if (list.length > 1) { n += list.length; const l = list.find(b => b.link)?.link ?? newLink(); for (const b of list) song.bars[b.from].link = l; }
  return n;
}

/** Una definizione è bloccata se lo è la prima battuta di una sua occorrenza: una qualunque delle occorrenze collegate basta. */
function frozenBlocks(song: Song, list = blocks(song)): Block[] {
  const links = new Set(list.filter(b => song.bars[b.from].frozen && b.link).map(b => b.link!));
  return list.filter(b => song.bars[b.from].frozen || (b.link && links.has(b.link)));
}
/** Il blocco della sezione bloccata che contiene `bar`, se c'è. */
export function isFrozen(song: Song, bar: number): Block | null {
  return frozenBlocks(song).find(b => bar >= b.from && bar <= b.to) ?? null;
}
/**
 * Una sezione bloccata il cui contenuto è cambiato. Il numero e la posizione delle occorrenze possono cambiare, il contenuto no:
 * il confronto è tra i contenuti che le definizioni bloccate avevano prima e quelli che hanno dopo.
 */
export function frozenViolation(before: Song, after: Song): { name: string; from: number } | null {
  const was = frozenBlocks(before);
  if (!was.length) return null;
  const byLink = new Map<string, string>(), all = new Set<string>();
  for (const b of was) { const c = content(before, b); all.add(c); if (b.link) byLink.set(b.link, c); }
  const now = blocks(after), still = new Set(frozenBlocks(after, now));
  for (const b of now) {
    const c = content(after, b), expected = b.link ? byLink.get(b.link) : undefined;
    if (expected !== undefined) { if (c !== expected) return { name: b.name ?? "", from: b.from }; }
    else if (still.has(b) && !all.has(c)) return { name: b.name ?? "", from: b.from };
  }
  // una definizione bloccata che sparisce lo fa per intero: se resta qualche sezione che prima non c'era, qualcuno ne ha tolto un pezzo
  const present = new Set(now.map(b => content(after, b))), known = new Set(blocks(before).map(b => content(before, b)));
  for (const b of was) {
    if (present.has(content(before, b))) continue;
    if (now.some(x => !known.has(content(after, x)))) return { name: b.name ?? "", from: b.from };
  }
  return null;
}
/** Imposta o toglie il blocco su tutte le occorrenze collegate della sezione che contiene `bar`. Rende quante sezioni sono cambiate. */
export function setFrozen(song: Song, bar: number, on: boolean): number {
  const list = blocks(song), b = list.find(x => bar >= x.from && bar <= x.to);
  if (!b) return 0;
  let n = 0;
  for (const x of list) if (x === b || (b.link && x.link === b.link)) { if (!!song.bars[x.from].frozen !== on) n++; if (on) song.bars[x.from].frozen = true; else delete song.bars[x.from].frozen; }
  return n;
}
