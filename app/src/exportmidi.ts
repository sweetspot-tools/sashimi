// Esportazione MIDI: mette insieme piano, umanizzazione, canali e traccia del direttore, e dice prima cosa non passa nel file.
import { t } from "./i18n";
import { type Song, Q } from "./model";
import { type MidiEvent, encodeSmf } from "./smf";
import { type PlanDiagnostic, type PlayPlan, boundPlan, compilePlay, fill, pickOccurrence, toPpq } from "./perfplan";
import { humanize } from "./humanize";
import { allocate } from "./midialloc";
import { renderTracks } from "./midirender";
import { conductorEvents } from "./tempomap";

export interface ExportOptions {
  /** Battute scritte, estremi compresi. Il file prende la prima passata che le suona. */
  range?: { fromBar: number; toBar: number };
  /** Quantità di umanizzazione, da 1 a 100. Assente o 0: le note restano sulla griglia. */
  humanizePct?: number;
  /** Quante porte MIDI si possono usare. Il valore di partenza è una. */
  maxPorts?: number;
  /** Quanti esperimenti attivi il file lascia fuori: lo sa chi chiama, il file è sempre l'Originale. */
  excludedExperiments?: number;
}
export interface ExportItem { code: string; scope: string; material: boolean; text: string }
export interface ExportReport { items: ExportItem[]; materialCount: number }

const item = (code: string, scope: string, material: boolean, text: string): ExportItem => ({ code, scope, material, text });
const num = (x: number) => String(Math.round(x * 100) / 100);

/** Il tratto di piano da scrivere. `null` se l'intervallo non suona nulla. */
function bounded(plan: PlayPlan, song: Song, range: NonNullable<ExportOptions["range"]>): PlayPlan | null {
  const last = song.bars.length - 1, clamp = (x: number) => Math.max(0, Math.min(last, Math.floor(Number.isFinite(x) ? x : 0)));
  const a = clamp(range.fromBar), b = clamp(range.toBar), fromBar = Math.min(a, b), toBar = Math.max(a, b);
  // una battuta scritta che non suona mai (un finale che nessuna passata raggiunge) non apre né chiude il tratto; la prima passata di una battuta viene sempre dopo quella di ogni battuta che la precede sulla carta
  const bars = Array.from({ length: toBar - fromBar + 1 }, (_, i) => fromBar + i).filter(x => pickOccurrence(plan, x) >= 0);
  if (!bars.length) return null;
  const first = pickOccurrence(plan, bars[0]), end = pickOccurrence(plan, bars[bars.length - 1]);
  const from = plan.occurrences[first].start, to = plan.occurrences[end].start + plan.occurrences[end].len;
  const cut = boundPlan(plan, from, to);
  // il silenzio del levare appartiene all'inizio del brano: parte dalla prima battuta, non da un tratto in mezzo
  return from === 0 ? { ...cut, leadTicks: plan.leadTicks } : cut;
}

function build(song: Song, opts: ExportOptions) {
  const full = compilePlay(song), items: ExportItem[] = [];
  let plan = full;
  if (opts.range) {
    const cut = bounded(full, song, opts.range);
    if (!cut) {
      plan = boundPlan(full, 0, 0);
      items.push(item("range.empty", "range", true, t("export.rangeEmpty")));
    } else plan = cut;
  }
  const pct = Math.min(100, opts.humanizePct ?? 0);
  const played = humanize(plan, pct);
  const alloc = allocate(song.tracks, { maxPorts: opts.maxPorts ?? 1 });
  const rendered = renderTracks(played, song, alloc);

  if (plan.leadTicks > 0) items.push(item("pickup.offset", "bar 1", false, fill(t("export.pickup"), { quarters: num(plan.leadTicks / Q) })));
  const written = new Set(plan.occurrences.map(o => o.bar)).size;
  if (plan.occurrences.length > written) items.push(item("repeats.expanded", "song", false, fill(t("export.repeats"), { played: plan.occurrences.length, written })));
  if (pct > 0) items.push(item("humanize.included", "song", false, fill(t("export.humanize"), { pct: num(pct) })));
  for (const bar of [...new Set(plan.occurrences.map(o => o.bar))].sort((x, y) => x - y)) {
    const b = song.bars[bar];
    if (b.marker !== undefined && b.markerEnd !== undefined) items.push(item("marker.range.end.lost", `bar ${bar + 1}`, true, fill(t("export.markerEnd"), { name: b.marker })));
  }
  const excluded = Math.floor(opts.excludedExperiments ?? 0);
  if (excluded > 0) items.push(item("experiments.excluded", "song", false, fill(t("export.experiments"), { count: excluded })));
  const more: PlanDiagnostic[] = [...plan.diagnostics, ...rendered.diagnostics, ...alloc.losses];
  for (const d of more) items.push(item(d.code, d.scope, d.material, d.text));
  return { plan: played, alloc, tracks: rendered.tracks, report: { items, materialCount: items.filter(i => i.material).length } };
}

/** Il rapporto che il file darebbe, senza scriverlo: serve alla conferma prima dell'esportazione. */
export function analyzeExport(song: Song, opts: ExportOptions = {}): ExportReport {
  return build(song, opts).report;
}

/** File MIDI di tipo 1: la traccia del direttore e una traccia per ogni traccia del brano, tutte chiuse alla stessa fine. */
export function exportMidi(song: Song, opts: ExportOptions = {}): { bytes: Uint8Array; report: ExportReport } {
  const { plan, tracks, report } = build(song, opts), end: MidiEvent = { at: toPpq(plan.leadTicks + plan.durationTicks), type: "end" };
  return { bytes: encodeSmf([[...conductorEvents(plan), end], ...tracks.map(t => [...t, end])]), report };
}

/** Quali voci del rapporto riguardano il solo tempo del brano: tutto il resto parla di note che il file di tempi non ha. */
const CONDUCTOR_CODES = new Set(["marker.range.end.lost", "pickup.offset", "repeats.expanded", "experiments.excluded"]);

/** Il rapporto della mappa dei tempi: la traccia del direttore e basta, sul brano intero. */
export function analyzeTempoMap(song: Song, opts: Pick<ExportOptions, "excludedExperiments"> = {}): ExportReport {
  const items = build(song, opts).report.items.filter(i => CONDUCTOR_CODES.has(i.code) || i.code.startsWith("FLOW_"));
  return { items, materialCount: items.filter(i => i.material).length };
}
