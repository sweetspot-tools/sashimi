import * as S from "./state";
import { st, prefs } from "./state";
import { G, bendLabel, display } from "./render";
import { Clef, Duration, KEY_NAMES, Note, Beat, fretted } from "./model";
import { convertFillToRests, fillOf } from "./fill";
import { afterStop, applyProfile, bindKey, beatAt, clampScale, effectiveKey, propertiesTab, reindexTrack, returnToShared as returnPlan, setShow, structureCommands, supportsOf } from "./workspace";
import { type TranslationKey, t } from "./i18n";
import { editAtWritten, performanceRows } from "./performance";
import { applyUiScale } from "./uiscale";
import { nearby } from "./nearby";
import { confirmDialog, confirmExport, form, openSearch, showShortcuts } from "./dialogs";
import { nativeMidiIo, runExport } from "./midiexport";
import { endPractice, loadConfig, practiceNow, previousLevel, saveConfig, startPractice, togglePracticePause } from "./practicemode";
import { MAX_BPM, MIN_BPM, tempoSegments } from "./automation";
import { UNITS, setMarker, setPickup, setTempoRamp, setTempoUnit, unitFromId, unitId } from "./barfields";
import { exportSource } from "./experiments/exportSource";
import { isTauri } from "@tauri-apps/api/core";
import { player } from "./player";
import { cursorKey, resolveLaunch, transport } from "./transport";
import { trackDialog } from "./track";
import { newScoreDialog, saveTemplateDialog } from "./newscore";
import { openChooser } from "./open";
import { openLibrary } from "./libraryPanel";
import { openPrintPreview } from "./preview";
import { requestClose, stepTab } from "./tabactions";
import { tabs as openTabs } from "./docs";
import { saveDocument } from "./savedirect";
import { openArrange } from "./arrange";
import { isFrozen, sections } from "./sections";
import { setScaleDecl } from "./harmony/authored";
import { guideHooks } from "./guideapi";
import { customizing, toggleCustomize } from "./customize";
import * as X from "./experiments/actions";
import { openSelector } from "./experiments/ui";
import { ex } from "./experiments/store";

export interface Command {
  id: string; label: string; group: string;
  glyph?: string; text?: string; key?: string; words?: string;
  desc?: string; // una riga che dice a che cosa serve, mostrata nei risultati di ricerca
  run?: () => void; on?: () => boolean; off?: () => boolean;
  soon?: string; // motivo per cui non è ancora disponibile
}
export const commands: Command[] = [];
const add = (group: string, ...c: Omit<Command, "group">[]) => c.forEach(x => commands.push({ group, ...x }));
export const cmd = (id: string) => commands.find(c => c.id === id)!;
export const byGroup = (g: string) => commands.filter(c => c.group === g);
/** I tasti con cui i comandi nascono, prima di ogni scelta personale. */
let defaultKeys: Record<string, string | undefined> | null = null;
const defaults = () => defaultKeys ??= Object.fromEntries(commands.map(x => [x.id, x.key]));
/** Dà ai comandi il tasto scelto da chi usa il programma, o quello di partenza. */
export function applyKeys() { const d = defaults(); for (const x of commands) x.key = effectiveKey(prefs, x.id, d); }
/** Cambia il tasto di un comando; se è di un altro o della partitura dice di chi, e non cambia nulla. */
export function rebindKey(id: string, key: string): { conflict: string } | undefined {
  const next = bindKey(prefs, id, key, defaults());
  if ("conflict" in next) return next;
  if (next !== prefs) { Object.assign(prefs, next); S.savePrefs(); }
  applyKeys();
  return undefined;
}
export const resetKeys = () => { prefs.keys = {}; S.savePrefs(); applyKeys(); };
/** Il nome di un tasto premuto, come lo scrivono i comandi: `Ctrl+Shift+m`. */
export function keyName(e: KeyboardEvent) {
  const ctrl = e.ctrlKey || e.metaKey, k = e.key.length === 1 ? e.key.toLowerCase() : e.key, letter = /^[a-z]$/.test(k);
  return (ctrl ? "Ctrl+" : "") + (e.altKey ? "Alt+" : "") + (e.shiftKey && (letter || e.key.length > 1 || e.key === " ") ? "Shift+" : "") + k;
}
export const enabled = (c: Command) => !!c.run && !c.off?.();

const noteOn = (k: keyof Note, v: unknown = true) => () => { const t = S.targetNotes(); return t.length > 0 && t.every(n => n[k] === v); };
const noNote = () => !S.targetNotes().length;
const beatOn = (k: keyof Beat, v: unknown = true) => () => S.beat()?.[k] === v;
const N = (id: string, label: string, k: keyof Note, v: never | unknown, rest: Partial<Command>) =>
  ({ id, label, run: () => S.toggleNotes(label, k, v as never), on: noteOn(k, v), off: noNote, ...rest });
const B = (id: string, label: string, k: keyof Beat, v: unknown, rest: Partial<Command>) =>
  ({ id, label, run: () => S.toggleBeats(label, k, v as never), on: beatOn(k, v), ...rest });
const bar = () => st.song.bars[st.cur.bar];
/** Il tratto di tempo sotto il cursore: valore, unità e rampa come li legge il lettore. */
const tempoHere = () => tempoSegments(st.song.bars).find(x => x.fromBar <= st.cur.bar && st.cur.bar <= x.toBar)!;
/** Scrive un campo di battuta con la sua regola: se il campo lo rifiuta non cambia nulla e il perché va nella riga di stato. */
function fieldEdit(label: string, fn: () => string | null) {
  let why: string | null = null;
  S.edit(label, () => { why = fn(); });
  if (why) { st.hint = t(why as TranslationKey); S.refresh(); }
}
const toBar = (x: string, d: number) => (Number.isFinite(+x) && x.trim() !== "" ? Math.round(+x) - 1 : d);

const DUR: [Duration, string][] = [[1, "Semibreve"], [2, "Minima"], [4, "Semiminima"], [8, "Croma"], [16, "Semicroma"], [32, "Biscroma"], [64, "Semibiscroma"]];
add("Durata",
  ...DUR.map(([d, label]) => ({ id: `dur${d}`, label, glyph: G.met[d], run: () => S.setDuration(d), on: () => (S.beat()?.d ?? st.dur) === d, words: `1/${d}` })),
  { id: "dot", label: "Punto", text: "•", key: ".", run: () => S.setDots(1), on: () => (S.beat() ? S.beat()!.dots : st.dots) === 1 },
  { id: "ddot", label: "Doppio punto", text: "••", run: () => S.setDots(2), on: () => (S.beat() ? S.beat()!.dots : st.dots) === 2 },
  { id: "triplet", label: "Terzina", text: "3", key: "/", run: () => S.setTuplet([3, 2]), on: () => String(S.beat() ? S.beat()!.tup : st.tup) === "3,2" },
  { id: "tuplet", label: "Altro gruppo irregolare…", text: "n:m", words: "quintina sestina settimina", run: () => form("Gruppo irregolare", [
      { id: "t", label: "Gruppo", options: [["", "Nessuno"], ["3,2", "Terzina (3:2)"], ["5,4", "Quintina (5:4)"], ["6,4", "Sestina (6:4)"], ["7,4", "Settimina (7:4)"], ["9,8", "Nove (9:8)"]], value: String(S.beat()?.tup ?? "") },
    ], v => { const t = v.t ? v.t.split(",").map(Number) as [number, number] : undefined; if (String(S.beat()?.tup) !== String(t)) S.setTuplet(t); }),
    on: () => { const t = S.beat() ? S.beat()!.tup : st.tup; return !!t && t[0] !== 3; } },
  { id: "rest", label: "Pausa", glyph: G.rest[4], key: "r", run: S.makeRest, on: () => !!S.beat() && !S.beat()!.notes.length },
  { id: "tie", label: "Legatura di valore", text: "⁀", key: "l", run: S.tie, on: noteOn("tie") },
);
add("Voce", { id: "voiceDim", label: "Sfuma le altre voci", run: () => { prefs.dimVoices = !prefs.dimVoices; S.savePrefs(); S.refresh(true); }, on: () => !prefs.dimVoices, words: "voci grigio evidenzia tutte" }, ...[0, 1, 2, 3].map(v => ({ id: `voice${v + 1}`, label: `Voce ${v + 1}: parte indipendente nello stesso rigo`, text: String(v + 1), key: `Ctrl+${v + 1}`, run: () => S.setVoice(v), on: () => st.cur.voice === v })));
add("Nota",
  { id: "up", label: "Semitono su", glyph: G.sharp, key: "Shift+ArrowUp", run: () => S.shiftPitch(1), off: noNote, words: "diesis alterazione" },
  { id: "down", label: "Semitono giù", glyph: G.flat, key: "Shift+ArrowDown", run: () => S.shiftPitch(-1), off: noNote, words: "bemolle alterazione" },
  N("flip", "Grafia enarmonica", "flip", true, { text: "♯♭" }),
  N("ghost", "Nota fantasma", "ghost", true, { text: "(•)", key: "o", words: "ghost" }),
  N("dead", "Nota morta", "dead", true, { glyph: G.xHead, key: "x", words: "stoppata muta" }),
  N("staccato", "Staccato", "staccato", true, { glyph: G.staccato }),
  N("accent", "Accento", "accent", "accent", { glyph: G.accent }),
  N("heavy", "Accento forte", "accent", "heavy", { glyph: G.marcato, words: "marcato" }),
  B("fermata", "Corona", "fermata", true, { glyph: G.fermata, words: "fermata" }),
  { id: "grace", label: "Acciaccatura…", text: "♪̸", key: "g", words: "abbellimento grace", off: () => !S.beat()?.notes.length || !fretted(S.track()), on: () => S.beat()?.grace !== undefined,
    run: () => form("Acciaccatura", [{ id: "f", label: "Tasto (vuoto = nessuna)", type: "number", min: 0, max: 29, value: String(S.beat()?.grace ?? "") }],
      v => S.edit("Acciaccatura", () => { const b = S.beat()!; if (v.f === "") delete b.grace; else b.grace = +v.f; })) },
  { id: "strUp", label: "Stessa nota, corda più acuta", text: "↑", key: "Alt+ArrowUp", run: () => S.shiftString(-1), off: () => !S.note() || !fretted(S.track()) },
  { id: "strDown", label: "Stessa nota, corda più grave", text: "↓", key: "Alt+ArrowDown", run: () => S.shiftString(1), off: () => !S.note() || !fretted(S.track()) },
);
add("Tecniche",
  N("hopo", "Hammer-on / pull-off", "hopo", true, { text: "H·P", key: "h", words: "legato" }),
  { id: "bend", label: "Bend…", text: "⤴", key: "b", off: noNote, on: () => { const t = S.targetNotes(); return t.length > 0 && t.every(n => n.bend); },
    run: () => form("Bend", [{ id: "q", label: "Ampiezza", options: [["0", "Nessuno"], ...[1, 2, 3, 4, 5, 6, 8].map(q => [String(q), q === 4 ? "Tono intero (full)" : `${bendLabel(q)} di tono`] as [string, string])], value: String(S.targetNotes()[0]?.bend ?? 4) }],
      v => S.edit("Bend", () => S.targetNotes().forEach(n => { if (+v.q) n.bend = +v.q; else delete n.bend; }))) },
  N("slideShift", "Slide", "slide", "shift", { text: "╱", key: "s", words: "glissato" }),
  N("slideLegato", "Slide legato", "slide", "legato", { text: "⌒╱", key: "Alt+s" }),
  N("slideIn", "Slide in entrata", "slide", "in", { text: "╱•" }),
  N("slideOut", "Slide in uscita", "slide", "out", { text: "•╲" }),
  N("vib", "Vibrato", "vibrato", "slight", { text: "∿", key: "v" }),
  N("vibWide", "Vibrato ampio", "vibrato", "wide", { text: "∿∿", key: "Shift+v" }),
  N("palm", "Palm mute", "palmMute", true, { text: "P.M.", key: "p" }),
  N("ring", "Let ring", "letRing", true, { text: "ring", key: "i", words: "lascia suonare" }),
  N("harmN", "Armonico naturale", "harmonic", "natural", { glyph: G.diamond, key: "y" }),
  N("harmA", "Armonico artificiale", "harmonic", "artificial", { text: "A.H." }),
  N("harmT", "Armonico con tapping", "harmonic", "tap", { text: "T.H." }),
  N("harmP", "Pinch harmonic", "harmonic", "pinch", { text: "P.H.", words: "pinch harmonic" }),
  N("trill", "Trillo", "trill", true, { glyph: G.trill }),
  B("trem8", "Tremolo picking in crome", "tremolo", 1, { glyph: G.trem1 }),
  B("trem16", "Tremolo picking in semicrome", "tremolo", 2, { glyph: G.trem2 }),
  B("trem32", "Tremolo picking in biscrome", "tremolo", 3, { glyph: G.trem3 }),
  B("tap", "Tapping", "hand", "tap", { text: "T" }),
  B("slap", "Slap", "hand", "slap", { text: "S" }),
  B("pop", "Pop", "hand", "pop", { text: "P" }),
  B("downstroke", "Pennata in giù", "stroke", "down", { glyph: G.downBow }),
  B("upstroke", "Pennata in su", "stroke", "up", { glyph: G.upBow }),
);
add("Dinamica",
  ...Object.entries(G.dyn).map(([k, glyph]) => B(`dyn-${k}`, `Dinamica ${k}`, "dyn", k, { glyph })),
  B("cresc", "Crescendo", "hairpin", "cresc", { text: "<" }),
  B("dim", "Diminuendo", "hairpin", "dim", { text: ">" }),
);
const toggleBar = (label: string, fn: () => void) => () => S.edit(label, fn);
/** Con un'area selezionata i due strumenti del ritornello lavorano insieme: apre sulla prima battuta, chiude sull'ultima e chiede quante volte. */
const repeatArea = () => {
  const last = st.song.bars[Math.max(st.cur.bar, st.anchor!.bar)];
  form("Ritornello sulla selezione", [{ id: "n", label: "Esecuzioni totali (0 = nessun ritornello)", type: "number", min: 0, max: 99, value: String(last.repeatEnd ?? 2) }], v => S.repeatSelection(+v.n));
};
add("Battuta",
  { id: "ts", label: "Tempo della battuta…", text: "4/4", key: "Ctrl+t", words: "metro indicazione", run: () => form("Tempo della battuta", [
      { id: "n", label: "Movimenti", type: "number", min: 1, max: 32, value: String(bar().ts[0]) },
      { id: "d", label: "Unità", options: ["1", "2", "4", "8", "16", "32"].map(x => [x, x]), value: String(bar().ts[1]) },
      { id: "all", label: "Applica", options: [["next", "Da qui fino al prossimo cambio"], ["one", "Solo a questa battuta"]], value: "next" },
    ], v => S.edit("Tempo della battuta", () => {
      const old = String(bar().ts);
      for (let i = st.cur.bar; i < st.song.bars.length && (i === st.cur.bar || (v.all === "next" && String(st.song.bars[i].ts) === old)); i++) st.song.bars[i].ts = [+v.n, +v.d];
    })) },
  {
    id: "clef", label: "Chiave…", run: () => {
      const t = S.track();
      if (t.clef === "P") return;
      form("Chiave", [{ id: "c", label: "Chiave della traccia", options: [["G8", "Violino, ottava sotto"], ["G", "Violino"], ["F8", "Basso, ottava sotto"], ["F", "Basso"]], value: t.clef }],
        v => S.edit("Cambia chiave", () => { S.track().clef = v.c as Clef; }), "Cambia");
    }, off: () => S.track().clef === "P", words: "chiave violino basso pentagramma",
  },
  { id: "key", label: "Tonalità…", text: "♯♭", run: () => form("Tonalità", [
    { id: "k", label: "Da questa battuta", options: KEY_NAMES.map(([k, n]) => [String(k), n]), value: String(bar().key) },
    // l'armatura e la scala assistente sono dati separati, ma la scelta normale li imposta insieme; "Lascia com'è" cambia solo l'armatura
    { id: "s", label: "Scala assistente", options: [["", "Lascia com'è"], ["major", "Imposta anche la scala maggiore"], ["minor-natural", "Imposta anche la scala minore naturale"]], value: "major" },
  ],
    v => S.edit("Tonalità", () => {
      const old = bar().key;
      for (let i = st.cur.bar; i < st.song.bars.length && st.song.bars[i].key === old; i++) st.song.bars[i].key = +v.k;
      if (v.s === "major" || v.s === "minor-natural") {
        const major = (((+v.k * 7) % 12) + 12) % 12; // la tonica del relativo maggiore; il minore sta tre semitoni sotto
        setScaleDecl(st.song.bars, st.cur.bar, { tonic: v.s === "major" ? major : (major + 9) % 12, id: v.s });
      }
    })) },
  { id: "tempo", label: "Velocità (BPM)…", text: "♩=", words: "metronomo bpm unità croma puntata", on: () => !!bar().tempo, run: () => {
    const seg = tempoHere();
    form("Velocità", [
      { id: "t", label: t("barfield.tempo.value"), type: "number", min: MIN_BPM, max: MAX_BPM, value: String(seg.bpm) },
      { id: "u", label: t("barfield.tempo.unit"), value: unitId(seg.unit), options: UNITS.map(x => [x.id, t(x.key)]) },
    ], v => fieldEdit(t("barfield.tempo.edit"), () => { bar().tempo = +v.t; return setTempoUnit(st.song, st.cur.bar, unitFromId(v.u)); }));
  } },
  { id: "tempoRamp", label: "Accelerando o rallentando…", words: "rampa graduale accelerando rallentando crescendo tempo", desc: "Il tempo cambia in modo continuo dalla battuta attiva fino alla fine dell'ultima battuta scelta; dopo resta quello d'arrivo", on: () => bar().tempoRamp !== undefined, run: () => {
    const seg = tempoHere(), n = st.song.bars.length;
    form(t("barfield.ramp.title"), [
      { id: "to", label: t("barfield.ramp.to"), type: "number", min: st.cur.bar + 1, max: n, value: String(Math.min(n, st.cur.bar + 1)) },
      { id: "bpm", label: t("barfield.ramp.target"), type: "number", min: MIN_BPM, max: MAX_BPM, value: String(seg.rampTo ?? seg.bpm) },
    ], v => fieldEdit(t("barfield.ramp.title"), () => setTempoRamp(st.song, st.cur.bar, toBar(v.to, st.cur.bar), +v.bpm)));
  } },
  { id: "pickup", label: "Battuta in levare", words: "anacrusi levare inizio incompleta", desc: "La battuta contiene solo le note scritte: suona prima del tempo forte e non si ripete a ogni passaggio. Solo sulla prima battuta del brano o di una sezione, mai dentro un ritornello", on: () => !!bar().pickup, run: () => fieldEdit(t("barfield.pickup.edit"), () => setPickup(st.song, st.cur.bar, !bar().pickup)) },
  { id: "marker", label: "Segnaposto…", words: "marcatore nome punto indicatore intervallo", desc: "Un nome su questa battuta o su un intervallo; nel file MIDI esce solo l'inizio. Nome vuoto lo toglie", on: () => !!bar().marker, run: () => {
    const b = bar(), n = st.song.bars.length;
    form(t("barfield.marker.title"), [
      { id: "name", label: t("barfield.marker.name"), value: b.marker ?? "" },
      { id: "end", label: t("barfield.marker.end"), type: "number", min: st.cur.bar + 1, max: n, value: String((b.markerEnd ?? st.cur.bar) + 1) },
    ], v => fieldEdit(t("barfield.marker.title"), () => setMarker(st.song, st.cur.bar, v.name, toBar(v.end, st.cur.bar))));
  } },
  { id: "repStart", label: "Inizio ritornello", text: "𝄆", on: () => !!bar().repeatStart, run: () => (st.anchor ? repeatArea() : S.edit("Inizio ritornello", () => { if (bar().repeatStart) delete bar().repeatStart; else bar().repeatStart = true; })) },
  { id: "repEnd", label: "Fine ritornello…", text: "𝄇", on: () => !!bar().repeatEnd, run: () => (st.anchor ? repeatArea() : form("Fine ritornello", [{ id: "n", label: "Esecuzioni totali (0 = nessun ritornello)", type: "number", min: 0, max: 99, value: String(bar().repeatEnd ?? 2) }],
    v => S.edit("Fine ritornello", () => { if (+v.n > 1) bar().repeatEnd = +v.n; else delete bar().repeatEnd; }))) },
  { id: "ending", label: "Finale alternativo…", text: "1.", words: "prima seconda volta", on: () => !!bar().ending, run: () => form("Finale alternativo", [{ id: "n", label: "Suona alle volte (es. 1 oppure 1, 2; vuoto = sempre)", value: (bar().ending ?? [1]).join(", ") }],
    v => S.edit("Finale alternativo", () => { const n = [...new Set((v.n.match(/\d+/g) ?? []).map(Number).filter(x => x > 0 && x < 100))]; if (n.length) bar().ending = n; else delete bar().ending; })) },
  { id: "double", label: "Doppia stanghetta", text: "‖", on: () => !!bar().double, run: toggleBar("Doppia stanghetta", () => { if (bar().double) delete bar().double; else bar().double = true; }) },
  { id: "segno", label: "Segno", glyph: G.segno, on: () => bar().sign === "segno", run: toggleBar("Segno", () => { if (bar().sign === "segno") delete bar().sign; else bar().sign = "segno"; }) },
  { id: "coda", label: "Coda", glyph: G.coda, on: () => bar().sign === "coda", run: toggleBar("Coda", () => { if (bar().sign === "coda") delete bar().sign; else bar().sign = "coda"; }) },
  { id: "insBar", label: "Inserisci battuta", text: "+|", key: "Ctrl+Insert", run: () => S.insertBar() },
  { id: "insBarAfter", label: "Inserisci battuta dopo", text: "|+|", run: () => S.insertBar(true) },
  { id: "delBar", label: "Elimina battuta", text: "−|", key: "Ctrl+Shift+Delete", run: S.deleteBar, off: () => st.song.bars.length < 2 },
  { id: "addBar", label: "Aggiungi battuta alla fine", text: "|+", run: S.appendBar },
);
const beatText = (label: string, k: "chord" | "text", hint: string) => () => form(label, [{ id: "t", label: hint, value: S.beat()?.[k] ?? "" }],
  v => S.edit(label, () => { const b = S.ensureBeat(); if (v.t.trim()) b[k] = v.t.trim(); else delete b[k]; }));
add("Testo",
  { id: "section", label: "Sezione…", text: "A", key: "Shift+Insert", words: "strofa ritornello intro marker", on: () => !!bar().section, run: () => form("Sezione", [{ id: "t", label: "Nome (vuoto = nessuna)", value: bar().section ?? "" }],
    v => (bar().section && v.t.trim() ? S.renameSection(v.t) : S.edit("Sezione", () => { if (v.t.trim()) bar().section = v.t.trim(); else delete bar().section; }))) },
  { id: "chord", label: "Sigla dell'accordo…", text: "Am", key: "a", on: () => !!S.beat()?.chord, run: beatText("Accordo", "chord", "Sigla (vuoto = nessuna)") },
  { id: "text", label: "Testo…", text: "T", key: "t", on: () => !!S.beat()?.text, run: beatText("Testo", "text", "Indicazione (vuoto = nessuna)") },
);
const section = () => sections(S.snap)[S.sectionIndex()];
add("Sezione",
  { id: "arrange", label: "Montaggio della canzone…", key: "Ctrl+Shift+m", run: () => openArrange(), words: "sezioni struttura ordine blocchi arrangiamento" },
  { id: "mkSection", label: "Trasforma in sezione…", words: "selezione area crea strofa ritornello", run: () => form("Trasforma in sezione", [{ id: "t", label: "Nome", value: "" }], v => S.makeSection(v.t), "Crea") },
  { id: "selSection", label: "Seleziona sezione", run: () => S.selectBars(...S.sectionAt()) },
  { id: "dupSection", label: "Duplica sezione, collegata", run: () => S.addSection(), words: "riusa ripeti occorrenza" },
  { id: "varSection", label: "Duplica come variazione", run: () => S.addSection(undefined, undefined, true), words: "copia indipendente" },
  { id: "detachSection", label: "Sgancia sezione (nuova versione)", off: () => !section().link, run: () => S.detachSection() },
  { id: "editHere", label: "Modifica solo questa occorrenza", key: "Ctrl+Alt+e", on: () => st.only === "full", run: () => S.armEditHere("full"), words: "sgancia ripetizione collegata singola prossima modifica" },
  { id: "editHereTrack", label: "Modifica solo questa traccia in questa occorrenza", on: () => st.only === "tracks", run: () => S.armEditHere("tracks"), words: "sgancia traccia collegata occorrenza prossima modifica" },
  { id: "swapSection", label: "Scambia sezione con la successiva", key: "Ctrl+Alt+ArrowRight", off: () => sections(S.snap).length < 2 || S.sectionIndex() >= sections(S.snap).length - 1, run: () => S.swapSections(S.sectionIndex(), S.sectionIndex() + 1), words: "sposta ordine inverti sezioni montaggio" },
  { id: "freeze", label: "Blocca sezione", key: "Ctrl+Alt+f", off: () => !!isFrozen(st.song, st.cur.bar), run: () => S.freezeSection(), words: "proteggi definizione condivisa non modificare lucchetto" },
  { id: "unfreeze", label: "Sblocca sezione", key: "Ctrl+Alt+u", off: () => !isFrozen(st.song, st.cur.bar), run: () => S.unfreezeSection(), words: "modifica definizione condivisa lucchetto" },
  { id: "delSection", label: "Elimina sezione", off: () => sections(S.snap).length < 2, run: () => S.removeSection() },
  { id: "renSection", label: "Rinomina sezione…", off: () => !section().name, run: () => form("Sezione", [{ id: "t", label: "Nome", value: section().name ?? "" }], v => S.renameSection(v.t)) },
  { id: "rmSection", label: "Togli il nome della sezione", off: () => !section().name, run: () => S.edit("Togli sezione", () => { delete st.song.bars[section().from].section; }) },
);
add("Modifica",
  { id: "undo", label: "Annulla", text: "↶", key: "Ctrl+z", run: S.undo, off: () => !st.undo.length },
  { id: "redo", label: "Ripeti", text: "↷", key: "Ctrl+Shift+z", run: S.redo, off: () => !st.redo.length },
  { id: "cut", label: "Taglia", text: "✂", key: "Ctrl+x", run: S.cut, off: () => !S.beat() },
  { id: "copy", label: "Copia", text: "⧉", key: "Ctrl+c", run: S.copy, off: () => !S.beat() },
  { id: "paste", label: "Incolla", text: "📋", key: "Ctrl+v", run: S.paste, off: () => !st.clipboard },
  { id: "pasteBlock", label: "Incolla battute strutturali", key: "Ctrl+Shift+v", run: S.pasteBlock, off: () => st.clipboard?.kind !== "block", words: "blocco misure struttura inserisci dopo" },
  { id: "duplicateMeasures", label: "Duplica battute strutturali", key: "Ctrl+Shift+d", run: S.duplicateMeasures, words: "blocco misure struttura copia subito dopo" },
  { id: "copyAll", label: "Copia tutte le tracce", key: "Ctrl+Shift+c", run: S.copyAll, words: "copia speciale multitraccia strumenti parallelo" },
  { id: "entryStep", label: "Dopo un tasto vai al movimento seguente", words: "cursore avanza scrittura tablatura", run: () => { prefs.entryStep = prefs.entryStep === "next" ? "stay" : "next"; S.savePrefs(); S.refresh(true); }, on: () => prefs.entryStep === "next" },
  { id: "delNote", label: "Elimina nota", key: "Delete", run: S.removeNote, off: () => !S.beat(), words: "cancella tasto" },
  { id: "clearBeat", label: "Svuota movimento", key: "Shift+Delete", run: S.clearBeat, off: () => !S.beat(), words: "cancella note tempo resta" },
  { id: "clearSelection", label: "Cancella selezione", key: "Alt+Delete", run: S.clearSelection, off: () => !st.anchor, words: "svuota area tempo resta" },
  { id: "clearMeasure", label: "Svuota battuta", key: "Ctrl+Backspace", run: S.clearMeasure, words: "cancella contenuto misura vuota" },
  { id: "selectBar", label: "Seleziona battuta", key: "Ctrl+b", run: () => { if (!S.voice().length) return; st.anchor = { bar: st.cur.bar, beat: 0 }; st.cur.beat = S.voice().length - 1; S.refresh(); } },
  { id: "selectAll", label: "Seleziona tutta la traccia", key: "Ctrl+a", run: () => { st.anchor = { bar: 0, beat: 0 }; st.cur.bar = st.song.bars.length - 1; st.cur.beat = Math.max(0, S.voice().length - 1); S.refresh(); } },
  { id: "selExpand", label: "Allarga la selezione", key: "Ctrl+Shift+ArrowUp", run: S.expandSelection, words: "estendi livello nota movimento battuta sezione traccia" },
  { id: "selReduce", label: "Riduci la selezione", key: "Ctrl+Shift+ArrowDown", run: S.reduceSelection, off: () => !st.anchor },
  { id: "selStructural", label: "Seleziona battuta strutturale", run: () => S.selectStructural(), words: "misura blocco struttura elimina inserisci" },
  { id: "fillToRests", label: "Silenzio in pause", desc: "Trasforma il silenzio che manca alle voci usate, nella battuta o nelle battute selezionate della traccia, in pause scritte", words: "riempimento silenzio pause battuta incompleta completa voce", run: fillToRests, off: () => !fillBars().some(([, bar, voice]) => fillOf(st.song, st.cur.track, bar, voice)) },
  { id: "insBeat", label: "Inserisci movimento", key: "Insert", run: S.insertBeat },
  { id: "delBeat", label: "Elimina movimento", key: "Ctrl+Delete", run: S.deleteBeats, off: () => !S.beat() },
);
const exportDeps = () => ({ io: isTauri() ? nativeMidiIo : null, confirm: confirmExport, say: (text: string) => { st.hint = text; S.refresh(); }, unavailable: (text: string) => { st.hint = text; S.refresh(); } });
/** Il tratto e l'umanizzazione si scelgono ogni volta: l'umanizzazione parte da zero perché nel file entra solo se la si chiede. */
function midiDialog() {
  const song = exportSource(), last = song.bars.length, whole = (n: number) => Math.max(1, Math.min(last, Math.round(Number.isFinite(n) ? n : 1)));
  form(t("export.title"), [
    { id: "from", label: t("export.from"), type: "number", min: 1, max: last, value: "1" },
    { id: "to", label: t("export.to"), type: "number", min: 1, max: last, value: String(last) },
    { id: "pct", label: t("export.humanizeField"), type: "number", min: 0, max: 100, value: "0" },
  ], v => {
    const from = whole(+v.from), to = whole(+v.to), lo = Math.min(from, to), hi = Math.max(from, to), pct = Math.max(0, Math.min(100, Number.isFinite(+v.pct) ? +v.pct : 0));
    const active = ex.exp.groups.filter(g => g.active !== "original").length;
    void runExport("midi", song, { ...(lo === 1 && hi === last ? {} : { range: { fromBar: lo - 1, toBar: hi - 1 } }), ...(pct > 0 ? { humanizePct: pct } : {}), excludedExperiments: active }, exportDeps());
  }, t("export.title"));
}
/** Le voci della traccia corrente, nella battuta o nelle battute selezionate, come `[traccia, battuta, voce]`. */
function fillBars(): [number, number, number][] {
  const a = Math.min(st.cur.bar, st.anchor?.bar ?? st.cur.bar), z = Math.max(st.cur.bar, st.anchor?.bar ?? st.cur.bar), out: [number, number, number][] = [];
  for (let bar = a; bar <= z; bar++) (st.song.tracks[st.cur.track]?.bars[bar] ?? []).forEach((_, voice) => out.push([st.cur.track, bar, voice]));
  return out;
}
function fillToRests() {
  const todo = fillBars().filter(([tr, bar, voice]) => fillOf(st.song, tr, bar, voice));
  if (!todo.length) return;
  let partial = false;
  S.edit("Silenzio in pause", () => { for (const [tr, bar, voice] of todo) if (!convertFillToRests(st.song, tr, bar, voice)) partial = true; });
  if (partial) { st.hint = t("fill.partial"); S.refresh(); }
}
/** Il tempo di base dello studio: quello della prima battuta del tratto, come è scritto in partitura, perché il passo in bpm si legge nella stessa unità. */
const baseBpm = (bar: number) => tempoSegments(st.song.bars).find(x => x.fromBar <= bar && bar <= x.toBar)?.bpm ?? 120;
/** Il pannello dello studio: le scelte di prima, il tratto è il loop già acceso, la selezione, o la battuta del cursore. */
function practiceDialog() {
  const c = loadConfig(), pct = (x: number) => String(Math.round(x * 100));
  form(t("practice.title"), [
    { id: "start", label: t("practice.start"), type: "number", min: 25, max: 150, value: pct(c.start) },
    { id: "max", label: t("practice.max"), type: "number", min: 25, max: 150, value: pct(c.max) },
    { id: "step", label: t("practice.step"), type: "number", min: 1, max: 100, value: String(c.stepBpm ?? c.stepPct ?? 10) },
    { id: "unit", label: t("practice.unit"), value: c.stepBpm !== undefined ? "bpm" : "pct", options: [["pct", t("practice.unit.pct")], ["bpm", t("practice.unit.bpm")]] },
    { id: "loops", label: t("practice.loops"), type: "number", min: 1, max: 99, value: String(c.loopsPerStep) },
    { id: "precount", label: t("practice.precount"), type: "number", min: 0, max: 8, value: String(c.precountBars) },
    { id: "pause", label: t("practice.pause"), type: "number", min: 0, max: 60, value: String(c.pauseSeconds) },
  ], v => {
    const n = (x: string, d: number) => (Number.isFinite(+x) && x.trim() !== "" ? +x : d), step = n(v.step, 10);
    const cfg = { start: n(v.start, 60) / 100, max: n(v.max, 100) / 100, ...(v.unit === "bpm" ? { stepBpm: step } : { stepPct: step }), loopsPerStep: n(v.loops, 2), precountBars: n(v.precount, 0), pauseSeconds: n(v.pause, 0) };
    saveConfig(cfg);
    const a = st.anchor?.bar ?? st.cur.bar, loop: [number, number] = player.loop ?? [Math.min(a, st.cur.bar), Math.max(a, st.cur.bar)];
    player.stop();
    startPractice(cfg, loop, baseBpm(loop[0]));
    player.humanize = S.humanizeAmount();
    transport.begin({ from: { bar: loop[0], tick: 0 }, to: null });
    void player.play(loop[0], 0, { until: null }).then(() => S.refresh());
  }, t("practice.go"));
}
add("File",
  { id: "new", label: "Nuovo…", key: "Ctrl+n", run: () => void newScoreDialog(), words: "preset modello" },
  { id: "saveTemplate", label: "Salva come preset…", run: () => void saveTemplateDialog(), words: "modello template partitura vuota" },
  { id: "openLibrary", label: "Libreria…", run: () => void openLibrary(), words: "catalogo brani progetti cartelle duplicati copie elimina" },
  { id: "open", label: "Apri…", key: "Ctrl+o", run: () => void openChooser(), words: "guitar pro gp gpx gp5" },
  { id: "save", label: "Salva", key: "Ctrl+s", run: () => void saveDocument("save"), words: "scrivi file score" },
  { id: "saveAs", label: "Salva con nome…", key: "Ctrl+Shift+s", run: () => void saveDocument("saveAs"), words: "nuovo file score" },
  { id: "saveCopy", label: "Salva una copia…", run: () => void saveDocument("saveCopy"), words: "duplica file senza cambiare il documento aperto" },
  { id: "pdf", label: "Esporta PDF…", off: () => st.mode === "performance", run: () => openPrintPreview(), words: "stampa pagine carta anteprima" },
  { id: "printPreview", label: "Anteprima di stampa…", off: () => st.mode === "performance", run: () => openPrintPreview(), words: "stampa pagine carta foglio impaginazione pdf" },
  { id: "midi", label: "Esporta MIDI…", desc: "Un file MIDI di tipo 1: una traccia dei tempi e una per ogni traccia, con ritornelli e finali scritti per intero. Le perdite sostanziali si confermano prima di scrivere", words: "midi mid esporta file smf tracce", run: () => midiDialog() },
  { id: "tempoMap", label: "Esporta mappa dei tempi…", desc: "Un file MIDI con i soli tempi, metri, tonalità e segnaposto del brano srotolato, senza note", words: "midi mid tempo metro tonalità segnaposto mappa direttore", run: () => void runExport("tempoMap", exportSource(), { excludedExperiments: ex.exp.groups.filter(g => g.active !== "original").length }, exportDeps()) },
  { id: "closeTab", label: "Chiudi scheda", key: "Ctrl+w", run: () => requestClose(openTabs().active), words: "composizione documento chiudi" },
  { id: "nextTab", label: "Scheda successiva", key: "Ctrl+PageDown", run: () => stepTab(1), off: () => openTabs().tabs.length < 2, words: "composizione documento cambia" },
  { id: "prevTab", label: "Scheda precedente", key: "Ctrl+PageUp", run: () => stepTab(-1), off: () => openTabs().tabs.length < 2, words: "composizione documento cambia" },
);
add("Esperimenti",
  { id: "exp-new", label: "Nuovo esperimento o alternativa", key: "Ctrl+Alt+n", run: X.newExperiment, words: "alternativa variante prova versione gruppo ambito" },
  { id: "exp-next", label: "Alternativa successiva", key: "Ctrl+Alt+PageDown", run: () => X.stepExperiment(1), off: () => !X.groupHere()?.alternatives.length, words: "esperimento prossima cambia originale" },
  { id: "exp-prev", label: "Alternativa precedente", key: "Ctrl+Alt+PageUp", run: () => X.stepExperiment(-1), off: () => !X.groupHere()?.alternatives.length, words: "esperimento precedente cambia originale" },
  { id: "exp-open", label: "Apri il selettore delle alternative", key: "Ctrl+Alt+x", run: openSelector, off: () => !X.groupHere(), words: "esperimento quadratino elenco alternative" },
  { id: "exp-select", label: "Scegli alternativa…", run: X.chooseExperiment, off: () => !X.groupHere(), words: "esperimento attiva originale" },
  { id: "exp-rename", label: "Rinomina alternativa…", run: X.renameActive, off: () => X.groupHere()?.active === "original" || !X.groupHere(), words: "esperimento nome" },
  { id: "exp-delete", label: "Elimina alternativa", run: X.deleteActive, off: () => X.groupHere()?.active === "original" || !X.groupHere(), words: "esperimento togli" },
  { id: "exp-extend", label: "Estendi l'ambito alla selezione", run: X.extendScope, off: () => !X.groupHere() || !st.anchor, words: "esperimento allarga" },
  { id: "exp-apply", label: "Applica senza consolidare", run: X.applyExperiment, off: () => X.groupHere()?.active !== "original" || !X.groupHere()?.alternatives.length, words: "esperimento riattiva alternativa confronto" },
  { id: "exp-consolidate", label: "Consolida l'alternativa attiva", run: X.consolidateActive, off: () => !X.groupHere() || X.groupHere()!.active === "original", words: "esperimento promuovi originale chiudi gruppo" },
  { id: "exp-originals", label: "Tutti gli Originali", run: () => void X.allOriginals(), off: () => player.playing || !ex.exp.groups.some(g => g.active !== "original"), words: "esperimento torna originale tutte" },
);
const structure = () => structureCommands(prefs.allowIndependent, st.song);
const backToShared = () => S.edit(t("structure.returnTitle"), () => { delete st.song.structure; });
add("Traccia",
  { id: "enableIndependent", label: "Attiva la struttura indipendente", desc: "Le tracce potranno avere misure e battute proprie. Non stacca nulla da sola", words: "gruppi battute misure indipendenti struttura", off: () => !structure().canEnable, run: () => { S.edit(t("structure.enabled"), () => { st.song.structure = "independent"; }); st.hint = t("structure.enabled"); } },
  { id: "detachTrack", label: "Stacca la traccia dal gruppo", desc: "La traccia attiva avrà battute proprie", words: "gruppo indipendente staccare battute misure", off: () => !structure().canDetach, run: () => { st.hint = t("structure.detachSoon"); S.refresh(); } },
  { id: "returnToShared", label: "Torna alla struttura condivisa", desc: "Mostra prima che cosa cambierebbe: niente si perde", words: "gruppi indipendenti condivisa unire", off: () => !structure().canReturn, run: () => {
    const plan = returnPlan(st.song.groups ?? []);
    if (plan.immediate) backToShared();
    else confirmDialog(t("structure.returnTitle"), plan.preview.join("; "), t("structure.returnOk"), backToShared);
  } },
  { id: "newTrack", label: "Aggiungi traccia…", run: () => trackDialog(null) },
  { id: "trackSettings", label: "Strumento e corde…", key: "Ctrl+Shift+t", run: () => trackDialog(st.cur.track), words: "impostazioni traccia accordatura numero corde strumento" },
  { id: "delTrack", label: "Elimina traccia", off: () => st.song.tracks.length < 2, run: () => S.edit("Elimina traccia", () => { st.song.tracks.splice(st.cur.track, 1); st.cur.beat = 0; st.anchor = null; }) },
  { id: "trackUp", label: "Sposta traccia su", off: () => !st.cur.track, run: () => moveTrackTo(-1) },
  { id: "trackDown", label: "Sposta traccia giù", off: () => st.cur.track >= st.song.tracks.length - 1, run: () => moveTrackTo(1) },
  { id: "dupTrack", label: "Duplica traccia", run: S.duplicateTrack },
  { id: "muteTrack", label: "Muto", run: () => mixFlag("mute"), on: () => S.track().mute },
  { id: "soloTrack", label: "Solo", run: () => mixFlag("solo"), on: () => !!S.track().solo },
  { id: "showTrack", label: "Mostra nella partitura completa", run: () => mixFlag("visible"), on: () => S.track().visible },
  { id: "prevTrack", label: "Traccia precedente", key: "Ctrl+ArrowUp", run: () => S.moveTrack(-1) },
  { id: "nextTrack", label: "Traccia successiva", key: "Ctrl+ArrowDown", run: () => S.moveTrack(1) },
);
function mixFlag(k: "mute" | "solo" | "visible") { S.setTrackFlag(st.cur.track, k, !S.track()[k]); player.mix(); }
function moveTrackTo(d: number) { moveTrack(st.cur.track, st.cur.track + d); }
/** Porta la traccia `from` al posto `to`. Il cursore resta sulla stessa traccia di prima. */
export function moveTrack(from: number, to: number) {
  if (from === to || to < 0 || to >= st.song.tracks.length) return;
  S.edit("Sposta traccia", () => {
    const [t] = st.song.tracks.splice(from, 1);
    st.song.tracks.splice(to, 0, t);
    st.cur.track = reindexTrack(st.cur.track, from, to);
  });
}
const pref = (fn: () => void) => () => { fn(); S.savePrefs(); S.refresh(true); };
const showAs = (id: string, label: string, v: "both" | "staff" | "tab") => ({ id, label, run: pref(() => { Object.assign(prefs, setShow(prefs, S.track().id, v, supportsOf(S.track()))); }), on: () => display.of(S.track()) === v, off: () => !supportsOf(S.track()).includes(v) });
const panel = (id: "roll", label: string, key: string, words: string) => ({ id: `panel-${id}`, label, key, words, run: pref(() => (prefs.panel = prefs.panel === id ? "none" : id)), on: () => prefs.panel === id });
/** Manico e tastiera non stanno più agganciati in basso: aprono la guida fluttuante con quella vista, e la chiudono se è già quella. */
const guideAs = (id: "fretboard" | "keyboard", cid: string, label: string, key: string, words: string) => ({
  id: cid, label, key, words,
  run: pref(() => { const g = prefs.guide; prefs.guide = g.open && g.view === id ? { ...g, open: false } : { ...g, open: true, view: id }; }),
  on: () => prefs.guide.open && prefs.guide.view === id,
});
/** La guida armonica: aperta e chiusa a piacere, mai un obbligo. Ogni gesto del mouse ha il suo comando da tastiera e dalla tavolozza. */
const guideOpenFirst = () => { if (!prefs.guide.open) prefs.guide = { ...prefs.guide, open: true }; };
add("Guida armonica",
  { id: "guideToggle", label: "Guida armonica", key: "Ctrl+Alt+g", words: "scala accordo manico tastiera pannello fluttuante armonia", run: pref(() => (prefs.guide = { ...prefs.guide, open: !prefs.guide.open })), on: () => prefs.guide.open },
  { id: "guideView", label: "Guida: manico o tastiera", key: "Ctrl+Alt+v", words: "vista cordiera pianoforte alterna", run: pref(() => { guideOpenFirst(); prefs.guide = { ...prefs.guide, view: prefs.guide.view === "fretboard" ? "keyboard" : "fretboard" }; }), off: () => !prefs.guide.open },
  { id: "guideChord", label: "Guida: segna l'accordo", key: "Ctrl+Alt+c", words: "sovrapposizione accordo note", run: pref(() => { guideOpenFirst(); prefs.guide = { ...prefs.guide, chord: !prefs.guide.chord }; }), on: () => prefs.guide.chord },
  { id: "guideInsert", label: "Guida: scrivi le note", key: "Ctrl+Alt+i", words: "inserisci modo scrittura", run: pref(() => { guideOpenFirst(); prefs.guide = { ...prefs.guide, mode: "insert" }; }), on: () => prefs.guide.open && prefs.guide.mode === "insert" },
  { id: "guideAudition", label: "Guida: ascolta senza scrivere", key: "Ctrl+Alt+a", words: "ascolto prova suono modo", run: pref(() => { guideOpenFirst(); prefs.guide = { ...prefs.guide, mode: "audition" }; }), on: () => prefs.guide.open && prefs.guide.mode === "audition" },
  { id: "guideRelease", label: "Guida: rilascia le note in ascolto", key: "Ctrl+Alt+r", words: "silenzio ferma tace ascolto", run: () => guideHooks.release() },
  { id: "guideMove", label: "Guida: sposta il pannello", words: "muovi posizione frecce maniglia", run: () => guideHooks.focus("move") },
  { id: "guideResize", label: "Guida: ridimensiona il pannello", words: "misura dimensione frecce maniglia", run: () => guideHooks.focus("resize") },
  { id: "guideWhole", label: "Analizza tutta la composizione", words: "guida revisione tonalità scale proposte intero brano armonia", run: () => guideHooks.whole() },
  { id: "guideNext", label: "Guida: proposta seguente", key: "Ctrl+Alt+.", words: "avanti cambio tonale proposta", run: () => guideHooks.step(1) },
  { id: "guidePrev", label: "Guida: proposta precedente", key: "Ctrl+Alt+,", words: "indietro cambio tonale proposta", run: () => guideHooks.step(-1) },
);
add("Visualizza",
  { id: "viewTrack", label: "Traccia attiva", run: pref(() => (prefs.view = "track")), on: () => prefs.view === "track" },
  { id: "viewScore", label: "Partitura completa", key: "F3", run: pref(() => (prefs.view = prefs.view === "score" ? "track" : "score")), on: () => prefs.view === "score" },
  showAs("showBoth", "Notazione e tablatura", "both"), showAs("showStaff", "Solo notazione", "staff"), showAs("showTab", "Solo tablatura", "tab"),
  panel("roll", "Piano roll", "F4", "midi griglia"), guideAs("fretboard", "panel-instrument", "Manico o batteria", "F6", "strumento cordiera tastiera chitarra pad"), guideAs("keyboard", "panel-keyboard", "Tastiera di pianoforte", "Shift+F6", "piano tasti"),
  { id: "sidebar", label: "Pannello laterale", key: "F7", run: pref(() => (prefs.sidebarOpen = !prefs.sidebarOpen)), on: () => prefs.sidebarOpen },
  { id: "overview", label: "Pannello tracce", key: "F8", run: pref(() => (prefs.overviewOpen = !prefs.overviewOpen)), on: () => prefs.overviewOpen },
  { id: "customize", label: "Modifica strumenti", run: toggleCustomize, on: customizing, words: "personalizza preferiti nascondi sposta pulsanti barra" },
  { id: "profSide", label: "Profilo laterale", run: pref(() => { Object.assign(prefs, applyProfile(prefs, "sidebar")); }), on: () => prefs.profile === "sidebar" },
  { id: "profTop", label: "Profilo orizzontale", run: pref(() => { Object.assign(prefs, applyProfile(prefs, "horizontal")); }), on: () => prefs.profile === "horizontal" },
  { id: "themeAuto", label: "Tema del sistema", run: pref(() => (prefs.theme = "auto")), on: () => prefs.theme === "auto" },
  { id: "themeLight", label: "Tema chiaro", run: pref(() => (prefs.theme = "light")), on: () => prefs.theme === "light" },
  { id: "themeDark", label: "Tema scuro", run: pref(() => (prefs.theme = "dark")), on: () => prefs.theme === "dark" },
  { id: "zoomIn", label: "Aumenta zoom", key: "Ctrl++", run: pref(() => (prefs.zoom = Math.min(200, prefs.zoom + 10))) },
  { id: "zoomOut", label: "Riduci zoom", key: "Ctrl+-", run: pref(() => (prefs.zoom = Math.max(50, prefs.zoom - 10))) },
  { id: "zoomReset", label: "Zoom 100%", key: "Ctrl+0", run: pref(() => (prefs.zoom = 100)) },
);
const tickAt = () => S.voice().slice(0, st.cur.beat).reduce((a, b) => a + (80640 / b.d) * (b.dots === 1 ? 1.5 : b.dots === 2 ? 1.75 : 1) * (b.tup ? b.tup[1] / b.tup[0] : 1), 0);

/** Parte come dice il trasporto: dalla selezione se c'è, dal punto di partenza altrimenti. Non sposta il cursore né mette tracce in solo. */
function launch(mode: "continue" | "selectionOnly", pass?: number) {
  const sx = st.anchor ? S.typedSelection() : null;
  const l = resolveLaunch(sx ? { start: sx.from, end: sx.to } : null, transport.playCursor(cursorKey(st.cur), { bar: st.cur.bar, tick: tickAt() }), mode);
  transport.begin(l);
  player.precount = S.precountOf(st.song.title);
  player.humanize = S.humanizeAmount();
  void player.play(l.from.bar, l.from.tick, { until: l.to, ...(pass === undefined ? {} : { pass }) }).then(() => S.refresh());
}
const flag = (k: "metronome") => () => { player[k] = !player[k]; S.refresh(); };
const beatAtTick = (bar: number, tick: number) => beatAt(st.song.tracks[st.cur.track]?.bars[bar]?.[st.cur.voice] ?? [], tick);
/** Cambia la scala dell'interfaccia; se la finestra non la accetta resta com'era e lo dice. */
const uiScaleTo = (v: number) => {
  const next = clampScale(v);
  void applyUiScale(next).then(r => { if (r.ok) { prefs.uiScale = next; S.savePrefs(); } else st.hint = r.error; S.refresh(true); });
};
add("Visualizza",
  { id: "viewPerformance", label: "Multitraccia di esecuzione", desc: "Ritornelli e finali espansi nell'ordine in cui suonano. Si guarda soltanto, non si modifica", words: "esecuzione espansa ritornelli giri passaggi sola lettura", on: () => st.mode === "performance", run: () => { st.mode = st.mode === "performance" ? "written" : "performance"; st.perfCell = null; st.hint = ""; S.refresh(true); } },
  { id: "editAtWritten", label: "Modifica nella posizione scritta", desc: "Torna alla vista scritta, alla battuta della cella scelta, e dice il giro", words: "esecuzione scritta battuta giro ritornello", off: () => st.mode !== "performance" || st.perfCell === null, run: () => {
    const r = editAtWritten(performanceRows(st.song)[st.perfCell!]);
    st.mode = "written"; st.perfCell = null; st.anchor = null; Object.assign(st.cur, r.cursor);
    S.clamp(); S.follow();
    st.hint = t("perf.written").replace("{bar}", String(r.bar + 1)).replace("{pass}", String(r.pass));
    S.refresh(true);
  } },
  { id: "uiScaleUp", label: "Interfaccia più grande", desc: "Ingrandisce pulsanti e testi, non la partitura", words: "scala dimensione interfaccia", off: () => prefs.uiScale >= 2, run: () => uiScaleTo(prefs.uiScale + 0.1) },
  { id: "uiScaleDown", label: "Interfaccia più piccola", desc: "Rimpicciolisce pulsanti e testi, non la partitura", words: "scala dimensione interfaccia", off: () => prefs.uiScale <= 0.8, run: () => uiScaleTo(prefs.uiScale - 0.1) },
  { id: "uiScaleReset", label: "Interfaccia a dimensione normale", words: "scala dimensione interfaccia", off: () => prefs.uiScale === 1, run: () => uiScaleTo(1) },
  { id: "scoreDark", label: "Partitura scura", desc: "Carta scura e inchiostro chiaro; di partenza la partitura resta chiara anche con l'interfaccia scura", words: "tema notte nera sfondo", on: () => prefs.scoreDark, run: pref(() => (prefs.scoreDark = !prefs.scoreDark)) },
  { id: "sideLeft", label: "Pannello laterale a sinistra", desc: "Sposta il pannello laterale dal lato destro a quello sinistro", words: "barra laterale lato destra sinistra", on: () => prefs.side === "left", run: pref(() => (prefs.side = prefs.side === "left" ? "right" : "left")) },
);
const SYSTEM_SIZES = [0, 2, 3, 4, 6, 8];
add("Visualizza", ...SYSTEM_SIZES.map(n => ({
  id: n ? `perSystem${n}` : "perSystemAuto", label: n ? `Battute per sistema: ${n}` : "Battute per sistema: automatico",
  desc: n ? `Mette sempre ${n} battute in ogni sistema, finché non torni all'automatico` : "Le battute vanno a capo da sole, secondo la larghezza",
  words: "sistema riga a capo battute impaginazione fisso", on: () => st.perSystem === n, run: () => { st.perSystem = n; S.refresh(true); },
})));
add("Visualizza",
  { id: "showProperties", label: "Mostra proprietà della selezione", desc: "Apre la scheda della barra laterale che riguarda il punto in cui sei", words: "pannello laterale scheda tempo commento errore traccia", run: () => {
      prefs.tab = propertiesTab(nearby(st.song, st.cur, st.file?.issues ?? []));
      prefs.tabHidden = prefs.tabHidden.filter(id => id !== prefs.tab);
      prefs.sidebarOpen = true; S.savePrefs(); S.refresh();
    } },
)
add("Suono",
  { id: "play", label: "Riproduci / Ferma", text: "▶", key: " ", run: () => { if (player.playing) player.stop(); else if (player.paused) void player.resume().then(() => S.refresh()); else launch("continue"); }, on: () => player.playing },
  { id: "playSelection", label: "Riproduci solo la selezione", desc: "Suona l'intervallo selezionato e si ferma alla sua fine", words: "selezione intervallo solo battute", key: "Shift+ ", run: () => { if (player.playing) player.stop(); else if (player.paused) void player.resume().then(() => S.refresh()); else launch("selectionOnly"); }, on: () => player.playing },
  { id: "panic", label: "Silenzio immediato", desc: "Ferma tutto e spegne ogni nota rimasta accesa", words: "panico note bloccate stuck", key: "Ctrl+Shift+Escape", run: () => { player.panic(); S.refresh(); } },
  { id: "pause", label: "Pausa / Riprendi", desc: "Ferma la musica dove si trova; riprendere riparte da lì", words: "sospendi continua", off: () => !player.playing && !player.paused, on: () => !!player.paused,
    run: () => { if (player.playing) player.pause(); else void player.resume().then(() => S.refresh()); } },
  { id: "cursorToPlayback", label: "Porta il cursore dove suona la musica", desc: "Sposta il cursore sul punto che stai ascoltando", off: () => !st.play, words: "posizione riproduzione segui cursore", run: () => {
      const next = afterStop(st.cur, st.play, true, beatAtTick);
      if (next === st.cur) return;
      Object.assign(st.cur, next); st.anchor = null; S.follow(); S.refresh(true);
    } },
  { id: "playPass", label: "Riproduci da una passata…", desc: "Parte dalla battuta del cursore alla passata scelta di un ritornello", words: "ripetizione ritornello volta giro passata", run: () => form(t("pass.title"), [{ id: "n", label: t("pass.number"), type: "number", min: 1, max: 99, value: String(player.passNow?.pass ?? 1) }], v => launch("continue", +v.n)) },
  { id: "playStart", label: "Riproduci dall'inizio", key: "Ctrl+ ", run: () => { transport.begin({ from: { bar: 0, tick: 0 }, to: null }); player.precount = S.precountOf(st.song.title); player.humanize = S.humanizeAmount(); void player.play(0, 0, { until: null }).then(() => S.refresh()); } },
  { id: "toStart", label: "Vai all'inizio", text: "⏮", key: "Ctrl+Home", run: () => S.moveBar(-1e6) },
  { id: "prevBar", label: "Battuta precedente", text: "◀", key: "Ctrl+ArrowLeft", run: () => S.moveBar(-1) },
  { id: "nextBar", label: "Battuta successiva", text: "▶", key: "Ctrl+ArrowRight", run: () => S.moveBar(1) },
  { id: "toEnd", label: "Vai alla fine", text: "⏭", key: "Ctrl+End", run: () => S.moveBar(1e6) },
  { id: "loop", label: "Ripeti in loop la selezione", text: "⟳", key: "F9", on: () => !!player.loop, run: () => {
      if (player.loop) player.loop = null;
      else { const a = st.anchor?.bar ?? 0, z = st.anchor ? st.cur.bar : st.song.bars.length - 1; player.loop = [Math.min(a, z), Math.max(a, z)]; }
      S.refresh();
    } },
  { id: "loopSection", label: "Ripeti in loop la sezione", on: () => String(player.loop) === String(S.sectionAt()), run: () => { const r = S.sectionAt(); player.loop = String(player.loop) === String(r) ? null : r; S.refresh(); } },
  { id: "loopBar", label: "Ripeti in loop la battuta", on: () => String(player.loop) === `${st.cur.bar},${st.cur.bar}`, run: () => { const b = st.cur.bar; player.loop = String(player.loop) === `${b},${b}` ? null : [b, b]; S.refresh(); } },
  { id: "practice", label: "Studio…", desc: "Ripete le battute scelte e alza la velocità dopo un numero di giri completi; non giudica come suoni. Resta su questa macchina", words: "studio esercizio allenamento loop velocità graduale tempo ripetizioni", run: practiceDialog },
  { id: "practicePause", label: "Studio: pausa / riprendi", desc: "Ferma la musica e il conteggio dei giri; riprendere continua dal punto", words: "studio sospendi continua", off: () => !practiceNow(), on: () => practiceNow()?.paused === true, run: togglePracticePause },
  { id: "practicePrevious", label: "Studio: livello precedente", desc: "Torna alla velocità di prima, subito", words: "studio indietro più lento", off: () => !practiceNow(), run: previousLevel },
  { id: "practiceStop", label: "Studio: termina", desc: "Ferma lo studio e rimette la velocità di prima", words: "studio fine esci", off: () => !practiceNow(), run: () => { player.stop(); endPractice(); S.refresh(); } },
  { id: "metro", label: "Metronomo", text: "△", key: "F10", run: flag("metronome"), on: () => player.metronome },
  { id: "countIn", label: "Conteggio iniziale…", text: "1234", desc: "Quante battute di conteggio prima di partire; zero lo spegne. Vale per questo brano e non entra nel file", words: "precount battute click metronomo", run: () => form(t("countin.title"), [{ id: "n", label: t("countin.bars"), type: "number", min: 0, max: S.MAX_PRECOUNT, value: String(S.precountOf(st.song.title)) }], v => { S.setPrecount(st.song.title, +v.n); S.refresh(); }), on: () => S.precountOf(st.song.title) > 0 },
  { id: "humanize", label: "Umanizzazione…", desc: "Piccoli scarti ripetibili su attacchi e forza, da 0 a 100 per cento; vale in riproduzione su questa macchina e non entra nel file", words: "umanizza naturale scarti swing precisione", run: () => form(t("humanize.title"), [{ id: "n", label: t("form.percent"), type: "number", min: 0, max: 100, value: String(S.humanizeAmount()) }], v => { S.setHumanize(+v.n); S.refresh(); }), on: () => S.humanizeAmount() > 0 },
  { id: "clickLevel", label: "Volume del metronomo…", desc: "Il livello del metronomo e del conteggio, a parte dalle tracce", words: "click livello volume", run: () => form(t("click.title"), [{ id: "n", label: t("form.percent"), type: "number", min: 0, max: 100, value: String(Math.round(player.clickGain * 100)) }], v => { player.clickGain = Math.max(0, Math.min(100, +v.n || 0)) / 100; S.refresh(); }) },
);
add("Aiuto",
  { id: "settings", label: "Impostazioni…", key: "Ctrl+,", run: () => document.dispatchEvent(new CustomEvent("open-settings")), words: "tema lingua preferenze opzioni pulsanti" },
  { id: "search", label: "Cerca un comando…", key: "Ctrl+k", run: openSearch },
  { id: "shortcuts", label: "Scorciatoie da tastiera", key: "F1", run: showShortcuts },
);

export const keyLabel = (k?: string) => k?.replace("ArrowUp", "↑").replace("ArrowDown", "↓").replace("ArrowLeft", "←").replace("ArrowRight", "→")
  .replace("Shift", "Maiusc").replace("Delete", "Canc").replace("Insert", "Ins").replace(/ $/, "Spazio").replace(/(^|\+)([a-z])$/, (_, a: string, c: string) => a + c.toUpperCase()) ?? "";
export const tip = (c: Command) => c.label.replace("…", "") + (c.key ? ` (${keyLabel(c.key)})` : "") + (c.soon ? ` — ${c.soon}` : "");
