// Sezioni della canzone. Le occorrenze collegate hanno lo stesso `link` sulla prima battuta e lo stesso contenuto:
// nel brano sono scritte per esteso, e ogni modifica a una si riporta sulle altre nello stesso passo.
import { Beat, Song } from "./model";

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
// L'identità di una battuta (`id`) non fa parte del suo contenuto: due occorrenze uguali restano uguali.
const prints = new WeakMap<object, number>(), known = new Map<string, number>();
export const canon = (v: unknown): string => Array.isArray(v) ? `[${v.map(canon).join()}]` : v && typeof v === "object"
  ? `{${Object.keys(v).sort().filter(k => k !== "id" && (v as Record<string, unknown>)[k] !== undefined).map(k => `${k}:${canon((v as Record<string, unknown>)[k])}`).join()}}` : JSON.stringify(v);
function print(o: object): number {
  let n = prints.get(o);
  if (!n) { const s = canon(o); n = known.get(s); if (!n) known.set(s, (n = known.size + 1)); prints.set(o, n); }
  return n;
}
/**
 * Le parti di una sezione in una fotografia, ognuna con la sua impronta: "" è la struttura (battute), poi una per traccia.
 * Le tracce che l'occorrenza tiene a parte non ci sono. La velocità d'ingresso, il collegamento, il blocco e l'elenco delle
 * tracce a parte appartengono all'occorrenza, non alla sezione.
 */
function partsOf(snap: Song, b: Block): Map<string, string> {
  const { id: _i, tempo: _t, link: _l, frozen: _f, apart, ...first } = snap.bars[b.from];
  let head = canon(first);
  for (let i = b.from + 1; i <= b.to; i++) head += "," + print(snap.bars[i]);
  const out = new Map([["", head]]);
  snap.tracks.forEach((t, k) => {
    if (apart?.includes(t.id)) return;
    let s = "";
    for (let i = b.from; i <= b.to; i++) s += "." + print(t.bars[i]);
    out.set(t.id ?? `#${k}`, s);
  });
  return out;
}
/** Contenuto di una sezione in una fotografia, senza le tracce che l'occorrenza tiene a parte. `only` limita il confronto a certe tracce. */
function content(snap: Song, b: Block, only?: Set<string>): string {
  let s = "";
  const parts = [...partsOf(snap, b)].filter(([k]) => !only || k === "" || only.has(k));
  if (only) parts.sort((a, c) => (a[0] < c[0] ? -1 : 1));
  for (const [k, v] of parts) s += `${k}=${v}|`;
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
  const ids = new Set(song.tracks.map(t => t.id));
  for (const b of song.bars) if (b.apart) { b.apart = b.apart.filter(x => ids.has(x)); if (!b.link || !b.apart.length) delete b.apart; }
}

/** Riporta sulle occorrenze collegate ciò che è cambiato in una. Rende quante ne ha toccate e il nome. Le tracce a parte non si toccano. */
export function propagate(song: Song, before: Song, after: Song, marks: { bar: number }[]): { count: number; name: string } | null {
  const groups = new Map<string, Block[]>(), was = new Map<string, Block>();
  for (const b of blocks(after)) if (b.link) groups.set(b.link, [...(groups.get(b.link) ?? []), b]);
  if (!groups.size) return null;
  for (const b of blocks(before)) if (b.link && !was.has(b.link)) was.set(b.link, b);
  // per ogni occorrenza da aggiornare: le parti da prendere e da quale occorrenza
  const jobs = new Map<Block, { src: Block; keys: Set<string> }[]>();
  // di ogni occorrenza di una sezione collegata: quale è, tra le sue, prima e dopo la modifica
  const nth = new Map<Block, { link: string; i: number }>(), preOf = new Map<string, Block[]>();
  for (const [link, all] of groups) {
    const pre = blocks(before).filter(b => b.link === link);
    if (pre.length === all.length) { preOf.set(link, pre); all.forEach((b, i) => nth.set(b, { link, i })); }
  }
  let name = "";
  for (const [link, all] of groups) {
    let list = all.slice();
    const old = was.get(link), parts = new Map(list.map(b => [b, partsOf(after, b)]));
    if (old && after.bars.length === before.bars.length) {
      // è cambiato il confine, non la musica: quella occorrenza diventa una sezione a sé
      const len = old.to - old.from;
      list = list.filter(x => { if (x.to - x.from === len) return true; delete song.bars[x.from].link; return false; });
    }
    const base = old && partsOf(before, old), keys = new Set<string>();
    for (const x of list) for (const k of parts.get(x)!.keys()) keys.add(k);
    for (const k of keys) {
      const members = list.filter(x => parts.get(x)!.has(k));
      if (members.length < 2 || members.every(x => parts.get(x)!.get(k) === parts.get(members[0])!.get(k))) continue;
      const changed = members.filter(x => parts.get(x)!.get(k) !== base?.get(k));
      const src = changed.find(x => marks[0].bar >= x.from && marks[0].bar <= x.to) ?? changed[0];
      if (!src) continue;
      name = src.name ?? "";
      for (const x of members) if (parts.get(x)!.get(k) !== parts.get(src)!.get(k)) {
        const to = jobs.get(x) ?? [];
        let j = to.find(y => y.src === src);
        if (!j) to.push((j = { src, keys: new Set() }));
        j.keys.add(k);
        jobs.set(x, to);
      }
    }
  }
  const cut = (b: Block) => ({ bars: clone(song.bars.slice(b.from, b.to + 1)), cells: song.tracks.map(t => clone(t.bars.slice(b.from, b.to + 1))) });
  // le fonti si leggono prima di scrivere: poi si sostituisce da fondo, perché le posizioni restino valide
  // le identità si portano per corrispondenza: prima della modifica le due occorrenze erano uguali, quindi ciò che era in un posto dell'una era nello stesso posto dell'altra
  const idsOf = (src: Block, at: Block) => {
    const a = nth.get(src), b = nth.get(at);
    return a && b && a.link === b.link ? idsBefore(before, preOf.get(a.link)![a.i], preOf.get(b.link)![b.i]) : undefined;
  };
  const todo = [...jobs].map(([at, list]) => ({ at, list: list.map(j => ({ ...j, ...cut(j.src), ids: idsOf(j.src, at) })) })).sort((a, b) => b.at.from - a.at.from);
  for (const { at, list } of todo) {
    const n = at.to - at.from + 1, mine = song.bars[at.from], tempo = mine.tempo, apart = mine.apart, frozen = mine.frozen;
    let bars = clone(song.bars.slice(at.from, at.to + 1)), len = n, barsFrom: (typeof list)[number] | undefined;
    const cells = song.tracks.map(t => clone(t.bars.slice(at.from, at.to + 1))), cellsFrom: ((typeof list)[number] | undefined)[] = [];
    for (const j of list) {
      if (j.keys.has("")) { bars = j.bars; len = j.bars.length; barsFrom = j; }
    }
    song.tracks.forEach((t, i) => {
      for (const j of list) if (j.keys.has(t.id ?? `#${i}`)) { cells[i] = j.cells[i]; cellsFrom[i] = j; }
      // una traccia che non cambia deve comunque avere tante battute quante la struttura: si allunga con battute vuote o si accorcia
      while (cells[i].length < len) cells[i].push([[]]);
      cells[i].length = len;
    });
    // le battute riscritte restano le stesse battute: tengono la loro identità, quelle in più ne avranno una nuova
    bars.forEach((b, k) => {
      const was = barsFrom?.ids ? (b.id ? barsFrom.ids.get(b.id) : undefined) : k < n ? song.bars[at.from + k].id : undefined;
      if (was) b.id = was; else delete b.id;
    });
    if (tempo) bars[0].tempo = tempo; else delete bars[0].tempo;
    if (apart) bars[0].apart = apart; else delete bars[0].apart;
    if (frozen) bars[0].frozen = frozen; else delete bars[0].frozen;
    // le note riscritte restano le stesse note: tengono la loro identità dove posizione e corda coincidono, le altre ne avranno una nuova
    song.tracks.forEach((t, i) => {
      const ids = cellsFrom[i]?.ids;
      cells[i].forEach((cell, k) => { if (ids) remapIds(cell, ids); else if (k < n) carryIds(t.bars[at.from + k], cell); else carryIds([], cell); });
    });
    const d = len - n;
    song.bars.splice(at.from, n, ...bars);
    song.tracks.forEach((t, i) => t.bars.splice(at.from, n, ...cells[i]));
    for (const m of marks) if (m.bar > at.to) m.bar += d;
  }
  return jobs.size ? { count: jobs.size, name } : null;
}

/** Per ogni identità di `s` (battute, movimenti, note) quella che sta nello stesso posto di `t`, in una fotografia in cui le due occorrenze erano uguali. */
function idsBefore(snap: Song, s: Block, t: Block): Map<string, string> {
  const m = new Map<string, string>(), pair = (a?: { id?: string }, b?: { id?: string }) => { if (a?.id && b?.id) m.set(a.id, b.id); };
  for (let k = 0; k <= Math.min(s.to - s.from, t.to - t.from); k++) {
    pair(snap.bars[s.from + k], snap.bars[t.from + k]);
    for (const tr of snap.tracks) {
      const mine = tr.bars[s.from + k] ?? [], other = tr.bars[t.from + k] ?? [];
      mine.forEach((voice, v) => voice.forEach((beat, j) => {
        const twin = other[v]?.[j];
        pair(beat, twin);
        beat.notes.forEach((n, x) => pair(n, twin?.notes[x]));
      }));
    }
  }
  return m;
}
/** `fresh` è la copia di un'altra occorrenza: ciò che esisteva anche prima prende l'identità del suo corrispondente qui, ciò che è nuovo la riceverà più tardi. */
function remapIds(fresh: Beat[][], ids: Map<string, string>) {
  fresh.forEach(voice => voice.forEach(b => {
    const was = b.id ? ids.get(b.id) : undefined;
    if (was) b.id = was; else delete b.id;
    for (const n of b.notes) { const wn = n.id ? ids.get(n.id) : undefined; if (wn) n.id = wn; else delete n.id; }
  }));
}
/** `fresh` è una copia di un'altra occorrenza: le identità di quella non valgono qui. Dove `was` ha un movimento e una nota nello stesso posto, le riprende; altrove le toglie. */
function carryIds(was: Beat[][], fresh: Beat[][]) {
  fresh.forEach((voice, v) => voice.forEach((b, k) => {
    const old = was[v]?.[k];
    if (old?.id) b.id = old.id; else delete b.id;
    for (const n of b.notes) { const o = old?.notes.find(x => x.s === n.s); if (o?.id) n.id = o.id; else delete n.id; }
  }));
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
      delete b[0].link; delete b[0].frozen; delete b[0].apart;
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

/** Cosa tocca una modifica fatta alla battuta `bar`: le altre occorrenze collegate, in ogni traccia. Nullo se la sezione non è collegata. */
export function linkedImpact(song: Song, bar: number): { occurrences: number; tracks: number[]; name: string } | null {
  const list = blocks(song), b = list.find(x => bar >= x.from && bar <= x.to);
  if (!b?.link) return null;
  const others = list.filter(x => x.link === b.link).length - 1;
  return others > 0 ? { occurrences: others, tracks: song.tracks.map((_, i) => i), name: b.name ?? "" } : null;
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
  // aggiungere, togliere o spostare una traccia non cambia la sezione: si confrontano solo le tracce che ci sono prima e dopo
  const ids = new Set(before.tracks.map(t => t.id).filter(id => after.tracks.some(t => t.id === id)));
  const same = before.tracks.length === after.tracks.length && before.tracks.every((t, i) => t.id === after.tracks[i].id) ? undefined : ids;
  const byLink = new Map<string, Set<string>>(), all = new Set<string>();
  for (const b of was) { const c = content(before, b, same); all.add(c); if (b.link) byLink.set(b.link, (byLink.get(b.link) ?? new Set()).add(c)); }
  const now = blocks(after), still = new Set(frozenBlocks(after, now));
  for (const b of now) {
    const c = content(after, b, same), expected = b.link ? byLink.get(b.link) : undefined;
    // le occorrenze di una definizione possono differire per le tracce tenute a parte: vale uno qualunque dei contenuti che aveva
    if (expected) { if (!expected.has(c)) return { name: b.name ?? "", from: b.from }; }
    else if (still.has(b) && !all.has(c)) return { name: b.name ?? "", from: b.from };
  }
  // una definizione bloccata che sparisce lo fa per intero: se resta qualche sezione che prima non c'era, qualcuno ne ha tolto un pezzo
  const present = new Set(now.map(b => content(after, b, same))), known = new Set(blocks(before).map(b => content(before, b, same)));
  for (const b of was) {
    if (present.has(content(before, b, same))) continue;
    if (now.some(x => !known.has(content(after, x, same)))) return { name: b.name ?? "", from: b.from };
  }
  return null;
}
/**
 * Un'occorrenza collegata con una traccia tenuta a parte non può cambiare numero di battute da sola: le altre non saprebbero
 * a quale battuta corrisponde il contenuto a parte. Rende il nome della sezione se le occorrenze di un gruppo, dopo la modifica, hanno lunghezze diverse.
 */
export function apartResize(song: Song): string | null {
  const groups = new Map<string, Block[]>();
  for (const b of blocks(song)) if (b.link) groups.set(b.link, [...(groups.get(b.link) ?? []), b]);
  for (const list of groups.values()) {
    if (!list.some(b => song.bars[b.from].apart?.length)) continue;
    if (list.some(b => b.to - b.from !== list[0].to - list[0].from)) return list[0].name ?? "";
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
