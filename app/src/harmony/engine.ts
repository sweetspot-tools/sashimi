// Cache, versioni e ritmo dell'analisi. Tutto qui è dato derivato: vive in memoria, non entra mai nel brano né nella cronologia.
import { Bar, Song, Track } from "../model";
import { activeScale } from "./authored";
import { CATALOG_VERSION } from "./catalog";
import { hash } from "./hash";
import { AnalysisScope, chooseScope, wholeScope } from "./scope";
import { TonalProposal, proposeRegions, proposeRegionsSteps } from "./segment";

export const ANALYZER_VERSION = 1;

export interface Analysis { revision: string; analyzer: number; catalog: number; scope: AnalysisScope; proposals: TonalProposal[]; stale: boolean }

const MAX_CACHED = 32;
const SLICE_MS = 4; // quanto lavora la corsa lunga prima di cedere il controllo

const barText = (b: Bar) =>
  `${b.ts[0]}/${b.ts[1]}|${b.key}|${b.scale ? `${b.scale.tonic}${b.scale.id}` : ""}|${b.repeatStart ? 1 : 0}|${b.repeatEnd ?? 0}|${b.ending?.join(",") ?? ""}|${b.section ?? ""}|${b.link ?? ""}|${b.pickup ? 1 : 0}`;

/** Intestazione e contenuto della traccia che l'analisi legge: mute, solo, volume e nome non ne fanno parte. */
const trackText = (t: Track, from: number, to: number) => {
  const out = [`${t.kind}|${t.strings.join(",")}|${t.capo}|${t.transpose ?? 0}`];
  for (let i = from; i <= to; i++) {
    out.push((t.bars[i] ?? []).map(v => v.map(b => `${b.d}.${b.dots ?? 0}.${b.tup ? b.tup.join(":") : ""}.${b.rest ? 1 : 0}.${b.chord ?? ""}[${b.notes.map(n => `${n.s}/${n.f}${n.tie ? "t" : ""}${n.dead ? "x" : ""}${n.unassigned ?? ""}`).join(" ")}]`).join(",")).join(";"));
  }
  return out.join("\n");
};

/** Il contenuto delle battute da..a che l'analisi legge. Le tracce di percussioni non entrano: non sono analizzate. */
function contentRevision(song: Song, from: number, to: number, tracks: number[] | undefined, experiment: string): string {
  const parts = [experiment, song.structure ?? ""];
  for (let i = from; i <= to; i++) parts.push(barText(song.bars[i]));
  const decl = activeScale(song.bars, from);
  parts.push(decl ? `${decl.decl.tonic}${decl.decl.id}@${decl.from}` : "");
  song.tracks.forEach((t, k) => { if (t.kind !== "drums" && (!tracks || tracks.includes(k))) parts.push(`#${k}\n${trackText(t, from, to)}`); });
  return hash(parts.join("\n"));
}

/** Identità di tutto ciò da cui dipende l'analisi del brano: note, armature, scale, sigle, struttura, accordatura, capotasto, trasposizione. */
export const revisionOf = (song: Song, experiment = ""): string => contentRevision(song, 0, song.bars.length - 1, undefined, experiment);

const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0));

export interface GuidanceOptions { versions?: { analyzer: number; catalog: number }; experiment?: string }

export function createGuidance(opts: GuidanceOptions = {}) {
  const versions = opts.versions ?? { analyzer: ANALYZER_VERSION, catalog: CATALOG_VERSION };
  const experiment = opts.experiment ?? "";
  const cache = new Map<string, Analysis>();
  let latest: Analysis | null = null, wholeResult: Analysis | null = null;
  const keyOf = (scope: AnalysisScope) => `${scope.from}-${scope.to}-${scope.tracks?.join(",") ?? ""}-${versions.analyzer}-${versions.catalog}`;
  const revisionFor = (song: Song, scope: AnalysisScope) => contentRevision(song, scope.from, scope.to, scope.tracks, experiment);

  return {
    /** L'analisi immediata attorno al cursore. Uguale finché non cambiano le battute che legge, né le versioni dell'analizzatore e del catalogo. */
    current(song: Song, cursorBar: number): Analysis {
      const scope = chooseScope(song, cursorBar);
      const key = keyOf(scope), revision = revisionFor(song, scope), hit = cache.get(key);
      if (hit && !hit.stale && hit.revision === revision) return (latest = hit);
      const analysis: Analysis = { revision, analyzer: versions.analyzer, catalog: versions.catalog, scope, proposals: proposeRegions(song, scope), stale: false };
      cache.delete(key);
      cache.set(key, analysis);
      if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value as string);
      return (latest = analysis);
    },
    /** L'ultimo risultato pubblicato dall'analisi immediata, marcato `stale` se nel frattempo è stato invalidato. */
    last: (): Analysis | null => latest,
    /** Il risultato precedente per questo ambito se non è più attuale; `null` se è attuale o non c'è. Mai presentato come corrente. */
    stale(song: Song, cursorBar: number): Analysis | null {
      const scope = chooseScope(song, cursorBar), hit = cache.get(keyOf(scope));
      if (!hit) return null;
      return hit.stale || hit.revision !== revisionFor(song, scope) ? { ...hit, stale: true } : null;
    },
    /**
     * L'analisi di tutto il brano, a pezzi: cede il controllo tra un pezzo e l'altro. `null` se interrotta, o se il brano è cambiato mentre
     * girava: un risultato per una revisione che non c'è più non si pubblica.
     */
    async runWhole(song: Song, signal: { aborted: boolean }): Promise<Analysis | null> {
      const revision = revisionOf(song, experiment), scope = wholeScope(song);
      await tick();
      if (signal.aborted) return null;
      const steps = proposeRegionsSteps(song, scope);
      let proposals: TonalProposal[] | null = null, since = performance.now();
      while (!proposals) {
        const r = steps.next();
        if (r.done) { proposals = r.value; break; }
        if (performance.now() - since >= SLICE_MS) {
          await tick();
          if (signal.aborted) return null;
          since = performance.now();
        }
      }
      if (signal.aborted || revisionOf(song, experiment) !== revision) return null;
      return (wholeResult = { revision, analyzer: versions.analyzer, catalog: versions.catalog, scope, proposals, stale: false });
    },
    /** Il risultato dell'ultima corsa completa, marcato `stale` dopo `invalidate`. */
    whole: (): Analysis | null => wholeResult,
    /** Tutto ciò che c'è in cache resta leggibile ma non è più attuale: la prossima richiesta ricalcola. */
    invalidate(): void {
      for (const [k, a] of cache) cache.set(k, { ...a, stale: true });
      if (latest) latest = { ...latest, stale: true };
      if (wholeResult) wholeResult = { ...wholeResult, stale: true };
    },
  };
}
