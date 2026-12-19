// Analisi delle perdite prima di una scrittura: che cosa il formato di arrivo non sa portare, dove e di che genere.
// Si lavora sul brano senza toccarlo; gli scrittori veri (piano 008) daranno lo stesso tipo di rapporto dal confronto con la rilettura.
import { Bar, Beat, Note, Song } from "./model";

export type Category = "preserved" | "reinterpreted" | "invalidated" | "approximated" | "omitted" | "lost";

/** Che cosa sa portare un formato di arrivo. `maxStrings` e `maxTracks` sono limiti; `Infinity` se non ce n'è. */
export interface TargetSupport { id: string; notes: Set<keyof Note>; beats: Set<keyof Beat>; bars: Set<keyof Bar>; maxStrings: number; maxTracks: number }

/** Una voce del rapporto: un fatto in una battuta. `track` vale -1 per ciò che riguarda la struttura e non una traccia. */
export interface LossEntry { category: Category; feature: string; section: string | null; group: string | null; track: number; bar: number; count: number }
export interface LossReport {
  entries: LossEntry[];
  byFeature(): Map<string, LossEntry[]>;
  bySection(): Map<string, LossEntry[]>;
  lossy: boolean;
}

// Il tipo obbliga a classificare ogni campo: aggiungerne uno al modello senza metterlo qui non compila.
// La categoria è quella che vale quando il formato di arrivo NON porta il campo. `s` e `f` non si guardano mai: ogni formato porta corda e tasto.
export const NOTE_LOSS: Record<keyof Note, Category> = {
  id: "omitted", /* identità interna: analyzeLoss non la riporta mai */ s: "lost", f: "lost", tie: "approximated", dead: "approximated", ghost: "omitted", accent: "omitted", staccato: "omitted", letRing: "omitted", palmMute: "omitted",
  hopo: "approximated", slide: "approximated", bend: "omitted", vibrato: "omitted", harmonic: "approximated", trill: "omitted", flip: "reinterpreted", unassigned: "lost",
};
export const BEAT_LOSS: Record<Exclude<keyof Beat, "notes">, Category> = {
  id: "omitted", /* identità interna: analyzeLoss non la riporta mai */ d: "lost", dots: "lost", tup: "approximated", rest: "omitted", dyn: "omitted", text: "omitted", chord: "omitted", stroke: "omitted", hand: "omitted",
  tremolo: "omitted", grace: "omitted", fermata: "omitted", hairpin: "omitted",
};
export const BAR_LOSS: Record<keyof Bar, Category> = {
  id: "omitted", /* identità interna: analyzeLoss non la riporta mai */ ts: "lost", key: "omitted", section: "omitted", link: "reinterpreted", apart: "reinterpreted", frozen: "omitted", tempo: "omitted",
  tempoUnit: "approximated", tempoRamp: "omitted", pickup: "approximated", marker: "omitted", markerEnd: "omitted",
  repeatStart: "approximated", repeatEnd: "approximated", ending: "approximated", double: "omitted", sign: "omitted",
};

/** Un formato che porta tutto: serve da punto di partenza per i bersagli reali e per i test. */
export const fullSupport = (id: string): TargetSupport => ({
  id, notes: new Set(Object.keys(NOTE_LOSS) as (keyof Note)[]), beats: new Set(Object.keys(BEAT_LOSS) as (keyof Beat)[]),
  bars: new Set(Object.keys(BAR_LOSS) as (keyof Bar)[]), maxStrings: Infinity, maxTracks: Infinity,
});

/** Le voci di lettura ("approx", "missing") nel vocabolario delle sei categorie. */
export function levelOf(level: "approx" | "missing" | Category): Category {
  return level === "approx" ? "approximated" : level === "missing" ? "omitted" : level;
}

const present = (v: unknown) => v !== undefined && v !== false;

export function analyzeLoss(song: Song, target: TargetSupport): LossReport {
  // a quale sezione e a quale gruppo di occorrenze appartiene ogni battuta
  const where = song.bars.map(() => ({ section: null as string | null, group: null as string | null }));
  let cur = { section: null as string | null, group: null as string | null };
  song.bars.forEach((b, i) => { if (b.section) cur = { section: b.section, group: b.link ?? null }; where[i] = cur; });

  const found = new Map<string, LossEntry>();
  const add = (category: Category, feature: string, track: number, bar: number, count = 1) => {
    const key = `${feature}|${track}|${bar}`, e = found.get(key);
    if (e) e.count += count;
    else found.set(key, { category, feature, section: where[bar]?.section ?? null, group: where[bar]?.group ?? null, track, bar, count });
  };

  song.bars.forEach((b, i) => {
    for (const k of Object.keys(b) as (keyof Bar)[]) if (k !== "id" && k in BAR_LOSS && present(b[k]) && !target.bars.has(k)) add(BAR_LOSS[k], k, -1, i);
  });
  song.tracks.forEach((t, ti) => {
    if (ti >= target.maxTracks) return add("lost", "track", ti, 0);
    t.bars.forEach((voices, bi) => voices.forEach(voice => voice.forEach(b => {
      for (const k of Object.keys(b) as (keyof Beat)[]) if (k !== "notes" && k !== "id" && k in BEAT_LOSS && present(b[k]) && !target.beats.has(k)) add(BEAT_LOSS[k as keyof typeof BEAT_LOSS], k, ti, bi);
      for (const n of b.notes) {
        if (n.s >= target.maxStrings) { add("lost", "string", ti, bi); continue; }
        for (const k of Object.keys(n) as (keyof Note)[]) if (k !== "id" && k in NOTE_LOSS && present(n[k]) && !target.notes.has(k)) add(NOTE_LOSS[k], k, ti, bi);
      }
    })));
  });

  const entries = [...found.values()].sort((a, b) => a.bar - b.bar || a.track - b.track || a.feature.localeCompare(b.feature));
  const group = (key: (e: LossEntry) => string) => () => {
    const m = new Map<string, LossEntry[]>();
    for (const e of entries) { const k = key(e); m.set(k, [...(m.get(k) ?? []), e]); }
    return m;
  };
  return { entries, byFeature: group(e => e.feature), bySection: group(e => e.section ?? ""), lossy: entries.some(e => e.category !== "preserved") };
}
