// Gli indicatori contestuali della battuta attiva (Spec 006): al massimo uno per categoria, con un modo di piegarli se non c'è posto.
import { t } from "./i18n";
import { KEY_NAMES, type Song, barTicks, voiceTicks } from "./model";

export type Category = "events" | "experiment" | "state";
export interface Indicator { category: Category; count: number; detail: string[]; overflow?: boolean }
/** Quanti indicatori al massimo vicino alla battuta. Il limite è provvisorio (Spec 006), perciò ha un nome. */
export const MAX_INDICATORS = 3;

const fill = (text: string, v: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? String(v[k]) : m));
const quarters = (ticks: number) => +(ticks / 20160).toFixed(2);

/** Gli eventi della battuta: tempo, cambi di tonalità e di tempo in chiave rispetto alla battuta prima, sezione, ritornelli, finali, doppia barra, segni. */
function eventsAt(song: Song, bar: number): string[] {
  const b = song.bars[bar], prev = song.bars[bar - 1] ?? { ts: [4, 4], key: 0 }, out: string[] = [];
  if (b.tempo !== undefined) out.push(fill(t("ind.tempo"), { n: +b.tempo.toFixed(2) }));
  if (b.key !== prev.key) out.push(fill(t("ind.key"), { name: KEY_NAMES.find(k => k[0] === b.key)?.[1] ?? String(b.key) }));
  if (b.ts[0] !== prev.ts[0] || b.ts[1] !== prev.ts[1]) out.push(fill(t("ind.ts"), { n: b.ts[0], d: b.ts[1] }));
  if (b.section) out.push(fill(t("ind.section"), { name: b.section }));
  if (b.repeatStart) out.push(t("ind.repStart"));
  if (b.repeatEnd !== undefined) out.push(fill(t("ind.repEnd"), { n: b.repeatEnd }));
  if (b.ending?.length) out.push(fill(t("ind.ending"), { n: b.ending.join(", ") }));
  if (b.double) out.push(t("ind.double"));
  if (b.sign) out.push(fill(t("ind.sign"), { name: b.sign }));
  return out;
}

/** Le voci che non riempiono la battuta, una riga ciascuna. Una voce vuota non conta: è solo una battuta ancora da scrivere. */
function rhythmAt(song: Song, bar: number): string[] {
  const cap = barTicks(song.bars[bar]), out: string[] = [];
  for (const tr of song.tracks) (tr.bars[bar] ?? []).forEach((v, i) => {
    const used = voiceTicks(v);
    if (!v.length || used === cap) return;
    out.push(fill(t(used > cap ? "ind.overfull" : "ind.incomplete"), { track: tr.name, voice: i + 1, used: quarters(used), cap: quarters(cap) }));
  });
  return out;
}

/** Gli indicatori della battuta: eventi, esperimento, stato, in quest'ordine. Se sono più di `max`, i primi restano e gli altri si piegano in una sola voce. */
export function indicatorsAt(song: Song, bar: number, extra: { experiments?: number; comments?: number; pendingReview?: number } = {}, max = MAX_INDICATORS): Indicator[] {
  if (!song.bars[bar]) return [];
  const list: Indicator[] = [], events = eventsAt(song, bar), state = rhythmAt(song, bar);
  if (events.length) list.push({ category: "events", count: events.length, detail: events });
  if (extra.experiments) list.push({ category: "experiment", count: extra.experiments, detail: [fill(t("ind.experiments"), { n: extra.experiments })] });
  const detail = [...state], count = state.length + (extra.comments ?? 0) + (extra.pendingReview ?? 0);
  if (extra.comments) detail.push(fill(t("ind.comments"), { n: extra.comments }));
  if (extra.pendingReview) detail.push(fill(t("ind.review"), { n: extra.pendingReview }));
  if (count) list.push({ category: "state", count, detail });
  const room = Math.max(1, max);
  if (list.length <= room) return list;
  const rest = list.slice(room - 1);
  return [...list.slice(0, room - 1), { category: rest[0].category, count: rest.reduce((n, i) => n + i.count, 0), detail: rest.flatMap(i => i.detail), overflow: true }];
}
