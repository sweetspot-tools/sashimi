// Le tracce del piano come eventi MIDI, una per traccia. Le tecniche si approssimano con una tabella dichiarata:
// ciò che il MIDI non sa dire si segnala nel rapporto, ciò che serve a una nota sola va su un canale in prestito,
// mai su un canale che altre note condividono.
import { t } from "./i18n";
import { type Beat, type Note, type Song, type Track, beatTicks } from "./model";
import type { Allocation, ChannelSlot } from "./midialloc";
import { PPQ, type PlanDiagnostic, type PlayPlan, fill, toPpq } from "./perfplan";
import type { MidiEvent } from "./smf";

/** Programma General MIDI (da 0) per voce del catalogo strumenti e, in mancanza, per tipo di traccia. */
export const GM_PROGRAM: Record<string, number> = {
  electric: 27, acoustic: 25, classical: 24, ukulele: 24, mandolin: 25, banjo: 105, bass: 33, keys: 0, drums: 0,
};

// La tabella delle approssimazioni: i numeri sono scelte dichiarate, non misure.
/** Il piano usa una scala di forza (mezzoforte 0,8); il MIDI vuole 1..127. */
const VEL_SCALE = 90;
const STACCATO = 0.5, PALM_MUTE = 0.5, DEAD_TICKS = PPQ / 8, DEAD_VEL = 0.6, PERC_TICKS = PPQ / 8;
const CENTER = 8192, BEND_MAX = 16383, RANGE_CENTS = 200;
const BEND_RISE = 0.4, BEND_RISE_MAX = PPQ / 2, BEND_STEPS = 4, GLIDE_START = 0.6, GLIDE_STEPS = 6;
const VIBRATO_CC = { wide: 64, slight: 32 };
const EXPR_FULL = 127, EXPR_LOW = 90, HAIRPIN_STEP = PPQ / 4;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const rank = (e: MidiEvent) => (e.type === "off" ? 0 : e.type === "on" ? 2 : 1);
const centsToBend = (cents: number) => clamp(CENTER + Math.round((cents / RANGE_CENTS) * CENTER), 0, BEND_MAX);

const TECHNIQUES = ["trill", "tapHarmonic", "tremolo", "grace", "hand", "slideEdge", "bendRange", "slideRange"] as const;
type Technique = (typeof TECHNIQUES)[number];

type Ramp = { a: number; b: number; fa: number; fb: number; up: boolean };
const rampValue = (r: Ramp, at: number) => {
  const f = clamp((at - r.fa) / (r.fb - r.fa), 0, 1), v = r.up ? EXPR_LOW + (EXPR_FULL - EXPR_LOW) * f : EXPR_FULL - (EXPR_FULL - EXPR_LOW) * f;
  return Math.round(v);
};

/** Le rampe di espressione dei segni di crescendo e diminuendo: una per serie di movimenti con lo stesso segno. */
function ramps(plan: PlayPlan, tr: Track, lead: number): Ramp[] {
  const out: Ramp[] = [];
  for (const o of plan.occurrences) {
    const cut = o.cut ?? 0, abs = (x: number) => toPpq(o.start + x - cut) + lead;
    for (const voice of tr.bars[o.bar] ?? []) {
      let at = 0, run: { kind: NonNullable<Beat["hairpin"]>; from: number; to: number } | null = null;
      const close = () => {
        if (!run) return;
        const a = Math.max(run.from, cut), b = Math.min(run.to, cut + o.len);
        if (b > a) out.push({ a: abs(a), b: abs(b), fa: abs(run.from), fb: abs(run.to), up: run.kind === "cresc" });
        run = null;
      };
      for (const beat of voice) {
        const d = beatTicks(beat);
        if (!beat.hairpin) close();
        else if (run && run.kind === beat.hairpin) run.to = at + d;
        else { close(); run = { kind: beat.hairpin, from: at, to: at + d }; }
        at += d;
      }
      close();
    }
  }
  return out;
}

function renderTrack(plan: PlayPlan, tr: Track, ti: number, alloc: Allocation, lead: number, end: number, counts: Map<Technique, number>): MidiEvent[] {
  const home: ChannelSlot = alloc.primary[ti], shared = alloc.primary.some((o, j) => j !== ti && o.port === home.port && o.ch === home.ch), drums = tr.kind === "drums", items: MidiEvent[] = [];
  const add = (e: MidiEvent) => items.push({ ...e, at: Math.min(e.at, end) } as MidiEvent);
  const count = (k: Technique, n = 1) => counts.set(k, (counts.get(k) ?? 0) + n);
  const volume = clamp(Math.round((tr.volume * 127) / 100), 0, 127), pan = clamp(Math.round(64 + (tr.pan * 63) / 100), 1, 127);
  const setup = (ch: number, at: number, withProgram: boolean) => {
    if (withProgram) add({ at, type: "program", ch, value: GM_PROGRAM[tr.instrument ?? ""] ?? GM_PROGRAM[tr.kind] ?? 0 });
    add({ at, type: "cc", ch, cc: 7, value: volume });
    add({ at, type: "cc", ch, cc: 10, value: pan });
  };
  if (home.port > 0) add({ at: 0, type: "port", value: home.port });
  add({ at: 0, type: "trackName", text: tr.name });
  setup(home.ch, 0, !drums);

  const curves = drums ? [] : ramps(plan, tr, lead);
  const exprAt = (at: number) => { const r = curves.find(c => c.a <= at && at < c.b); return r ? rampValue(r, at) : EXPR_FULL; };
  for (const r of curves) {
    const ticks = new Set([r.a, r.b]);
    for (let x = r.fa + HAIRPIN_STEP; x < r.fb; x += HAIRPIN_STEP) if (x > r.a && x < r.b) ticks.add(x);
    for (const at of [...ticks].sort((x, y) => x - y)) add({ at, type: "cc", ch: home.ch, cc: 11, value: rampValue(r, at) });
    if (rampValue(r, r.b) !== EXPR_FULL) add({ at: r.b, type: "cc", ch: home.ch, cc: 11, value: EXPR_FULL });
  }

  const spans = plan.notes.filter(n => n.track === ti).map(n => {
    const beat = tr.bars[n.src.bar]?.[n.src.voice]?.[n.src.beat], note: Note | undefined = beat?.notes.find(q => q.s === n.src.s);
    const next = tr.bars[n.src.bar]?.[n.src.voice]?.[n.src.beat + 1]?.notes.find(q => q.s === n.src.s);
    const on = toPpq(n.at) + lead;
    let len = Math.max(1, toPpq(n.len)), vel = n.vel;
    if (n.perc) len = Math.min(len, PERC_TICKS);
    else if (note?.dead) { len = Math.min(len, DEAD_TICKS); vel *= DEAD_VEL; }
    else if (note?.staccato || note?.palmMute) len = Math.max(1, Math.round(len * (note.staccato ? STACCATO : PALM_MUTE)));
    return { n, beat, note, next, on, off: Math.min(end, on + len), vel };
  }).filter(s => s.on < end).sort((a, b) => a.on - b.on);
  // la stessa nota ribattuta: se un attacco umanizzato arriva prima del rilascio sulla griglia, la precedente finisce lì, o il nuovo attacco verrebbe spento subito
  const nextOn = new Map<number, number>();
  for (let i = spans.length - 1; i >= 0; i--) {
    const s = spans[i], again = nextOn.get(s.n.midi);
    if (again !== undefined && again > s.on && again < s.off) s.off = again;
    nextOn.set(s.n.midi, s.on);
  }

  spans.forEach((s, i) => {
    const { n, beat, note, next, on, off } = s;
    if (note?.trill) count("trill");
    if (note?.harmonic === "tap") count("tapHarmonic");
    if (beat?.tremolo) count("tremolo");
    if (beat?.grace !== undefined) count("grace");
    if (beat?.hand) count("hand");
    if (note?.slide === "in" || note?.slide === "out") count("slideEdge");
    const bend = note?.bend ? note.bend * 50 : 0, glide = !bend && (note?.slide === "shift" || note?.slide === "legato") && next ? (next.f - note.f) * 100 : 0, vib = note?.vibrato;
    if (Math.abs(bend) > RANGE_CENTS) count("bendRange");
    if (Math.abs(glide) > RANGE_CENTS) count("slideRange");
    const expressive = !!bend || !!glide || !!vib;
    let slot = home, borrowed = false, used = expressive;
    // su un canale che altre tracce condividono ogni curvatura piegherebbe anche le loro note: serve sempre un canale in prestito
    if (expressive && !drums && (shared || spans.some((o, j) => j !== i && o.on < off && on < o.off))) {
      const b = alloc.borrow(ti, on, off + 1);
      if (b) { slot = b; borrowed = true; } else used = false;
    }
    if (borrowed) { setup(slot.ch, on, true); add({ at: on, type: "cc", ch: slot.ch, cc: 11, value: exprAt(on) }); }
    const key = clamp(n.midi, 0, 127), ch = slot.ch;
    if (used && bend) {
      const D = Math.min(BEND_RISE_MAX, Math.round((off - on) * BEND_RISE));
      for (let k = 0; k <= BEND_STEPS; k++) add({ at: on + Math.round((D * k) / BEND_STEPS), type: "bend", ch, value: centsToBend((bend * k) / BEND_STEPS) });
    }
    if (used && glide) {
      const g0 = on + Math.round((off - on) * GLIDE_START);
      for (let k = 0; k <= GLIDE_STEPS; k++) add({ at: g0 + Math.round(((off - g0) * k) / GLIDE_STEPS), type: "bend", ch, value: centsToBend((glide * k) / GLIDE_STEPS) });
    }
    if (used && vib) add({ at: on, type: "cc", ch, cc: 1, value: VIBRATO_CC[vib] });
    add({ at: on, type: "on", ch, key, vel: clamp(Math.round(s.vel * VEL_SCALE), 1, 127) });
    add({ at: off, type: "off", ch, key });
    if (used && (bend || glide)) add({ at: off, type: "bend", ch, value: CENTER });
    if (used && vib) add({ at: off, type: "cc", ch, cc: 1, value: 0 });
  });
  return items.map((e, seq) => ({ e, seq })).sort((a, b) => a.e.at - b.e.at || rank(a.e) - rank(b.e) || a.seq - b.seq).map(x => x.e);
}

/**
 * Una traccia MIDI per traccia del brano, nello stesso ordine, senza la traccia del direttore. Le posizioni sono quelle del
 * piano più il levare iniziale; ogni nota si spegne entro la fine del file.
 */
export function renderTracks(plan: PlayPlan, song: Song, alloc: Allocation): { tracks: MidiEvent[][]; diagnostics: PlanDiagnostic[] } {
  const lead = toPpq(plan.leadTicks), end = toPpq(plan.leadTicks + plan.durationTicks), diagnostics: PlanDiagnostic[] = [];
  const tracks = song.tracks.map((tr, ti) => {
    const counts = new Map<Technique, number>(), events = renderTrack(plan, tr, ti, alloc, lead, end, counts);
    for (const k of TECHNIQUES) {
      const n = counts.get(k);
      if (n) diagnostics.push({ code: "technique.approximated", scope: `track ${ti + 1}`, material: true, text: fill(t(`midi.approx.${k}`), { track: ti + 1, count: n }) });
    }
    return events;
  });
  return { tracks, diagnostics };
}
