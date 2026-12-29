// Una revisione si appoggia alla versione che rivede: ciò che la nuova risposta non riscrive resta com'era nella proposta precedente.
// Il modello ha visto il brano con quella proposta già dentro (tracce aggiunte comprese): le sue risposte si riportano sul brano originale
// come un'unica proposta, così l'anteprima resta ancorata al brano e l'applicazione controlla ciò che c'è davvero.
import { Song } from "../model";
import { Preview } from "./preview";
import { Candidate, Op } from "./proposal";

export interface Layered { candidate: Candidate; refs: Record<string, number> }

type Bars = Extract<Op, { op: "setBars" | "clearBars" }>;
const isBars = (o: Op): o is Bars => o.op === "setBars" || o.op === "clearBars";

/**
 * `revised` è la proposta che si rivede, `n` la nuova risposta (già convalidata sul brano che il modello ha visto, `seenRefs` sono i suoi T1...),
 * `original` il brano a cui la proposta è ancorata. Rende la proposta unica e i riferimenti validi sul brano originale.
 */
export function layerRevision(revised: Preview, n: Candidate, seenRefs: Record<string, number>, original: Song): Layered {
  const refs: Record<string, number> = {}, first = original.tracks.length;
  const addedBefore = revised.candidate.ops.filter((o): o is Extract<Op, { op: "addTrack" }> => o.op === "addTrack").map(o => o.id);
  const mine = new Set(n.ops.filter(o => o.op === "addTrack").map(o => (o as Extract<Op, { op: "addTrack" }>).id));
  const renamed = (id: string) => `${id}~n`;
  /** Un nome stabile per la traccia a cui punta un'operazione: la posizione se è del brano, l'id se è aggiunta. */
  const keyOld = (t: string) => (revised.refs[t] !== undefined ? `#${revised.refs[t]}` : t);
  const keyNew = (t: string): string => {
    if (mine.has(t)) return renamed(t);
    const at = seenRefs[t];
    if (at === undefined) return t;
    return at < first ? `#${at}` : addedBefore[at - first] ?? t;
  };
  const back = (key: string, prefix: string): string => {
    if (!key.startsWith("#")) return key;
    const name = `${prefix}${key.slice(1)}`;
    refs[name] = Number(key.slice(1));
    return name;
  };
  // le battute che la nuova risposta riscrive, per traccia
  const covered = new Map<string, Set<number>>();
  for (const o of n.ops) {
    if (!isBars(o)) continue;
    const k = keyNew(o.track), set = covered.get(k) ?? new Set<number>();
    for (let b = o.from; b <= o.to; b++) set.add(b);
    covered.set(k, set);
  }
  const ops: Op[] = [];
  for (const o of revised.candidate.ops) {
    if (!isBars(o)) { ops.push(structuredClone(o)); continue; }
    const k = keyOld(o.track), cut = covered.get(k), track = back(k, "r");
    // ciò che la nuova risposta non riscrive resta, a tratti
    let from = o.from;
    for (let b = o.from; b <= o.to + 1; b++) {
      const gone = b > o.to || !!cut?.has(b);
      if (gone) {
        if (b > from) ops.push(o.op === "clearBars" ? { op: "clearBars", track, from, to: b - 1 } : { op: "setBars", track, from, to: b - 1, bars: structuredClone(o.bars.slice(from - o.from, b - o.from)) });
        from = b + 1;
      }
    }
  }
  for (const o of n.ops) {
    if (o.op === "addTrack") ops.push({ ...o, id: renamed(o.id) });
    else if (o.op === "moveSection") ops.push({ ...o });
    else ops.push({ ...structuredClone(o), track: back(keyNew(o.track), "n") });
  }
  return { candidate: { ...n, ops }, refs };
}
