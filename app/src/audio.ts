import { invoke, isTauri } from "@tauri-apps/api/core";
import { type BarOccurrence, tickSeconds, toOccurrences } from "./core/playback";
import { safeAnchor, sameShape, targetIndex, waitingReason, type Anchor, type BarIds } from "./experiments/anchor";
import type { OutputState } from "./status";
import type { Pos } from "./transport";
import { DRUM_KIT, Q, Song, Track, barTicks, beatTicks } from "./model";
import { humanize as humanizePlan } from "./humanize";
import { type Accent, clicksForBar, precountBars, precountTicks } from "./metronome";
import { type Destination, LEAD_S, secondsToAudible } from "./latency";
import { DYN, type PlayPlan, boundPlan, compilePlay, harmonicShift, occLen, pickOccurrence, secondsAt, stateAt } from "./perfplan";

/** Quante battute al massimo un legato attraversa: oltre non è musica ma un file ostile. */
const MAX_TIE_BARS = 16;
export type Occurrence = BarOccurrence;

/** Come suonerebbe il brano con l'alternativa scelta, e in quali battute (del brano che suona) sta l'ambito dell'esperimento. */
export interface SwitchPlan { target: Song; scope: { fromBar: number; toBar: number } }
interface Pending { groupId: string; altId: string; anchor: Anchor; scope: SwitchPlan["scope"]; ids: BarIds }

/** Espande ritornelli e finali in una sequenza lineare di battute con tempi assoluti. */
export const performance_ = (song: Song): Occurrence[] => toOccurrences(song);

interface Voice { kind: string; midi: number; muted: boolean }
/** Una nota da suonare: tempi in secondi sull'orologio del motore; `at` nullo vuol dire subito. */
interface Sound extends Voice { at: number | null; len: number | null; gain: number; track: number | null; bends: [number, number][]; vibrato: number }
interface Clock { time: number; delay: number }

// Sintesi e miscelazione stanno nel motore nativo: il disegno della pagina non può ritardare il suono.
// Fuori dall'app (prove nel browser) resta solo l'orologio, senza suono.
const native = isTauri();
const engine = {
  wake: (voices: Voice[]) => (native ? invoke<void>("audio_wake", { voices }) : Promise.resolve()),
  sleep: () => { if (native) void invoke("audio_sleep"); },
  play: (sounds: Sound[]): Promise<Clock> => (native ? invoke<Clock>("audio_play", { sounds }) : Promise.resolve({ time: performance.now() / 1000, delay: 0 })),
  mix: (gains: [number, number][]) => { if (native) void invoke("audio_mix", { gains }); },
  halt: () => { if (native) void invoke("audio_halt"); },
};
const voiceOf = (tr: Track, midi: number, muted = false): Voice => ({ kind: tr.kind, midi: Math.max(0, Math.min(127, midi)), muted: tr.kind !== "drums" && muted });

export class Player {
  playing = false;
  speed = 1;
  metronome = false;
  /** Quante battute di conteggio prima di partire: zero, una o più. Non entra nel brano. */
  precount = 0;
  /** Quanta umanizzazione si sente, da 0 a 100: scarti piccoli e ripetibili sugli attacchi e sulla forza. */
  humanize = 0;
  private human: { plan: PlayPlan; pct: number; shifts: Map<string, { dt: number; ratio: number }> } | null = null;
  /** Il livello del metronomo e del conteggio, indipendente dalle tracce: da 0 a 1. */
  clickGain = 1;
  loop: [number, number] | null = null;
  /**
   * Chiamata quando l'ultima battuta del loop è stata messa in programma e si ricomincia dalla prima. Dà i secondi di silenzio da
   * lasciare prima del giro dopo; un cambio di `speed` qui vale dal giro dopo.
   */
  /** Le uscite in uso e la loro latenza: il cursore aspetta la più lenta. Vuoto vuol dire nessuna correzione. */
  destinations: Destination[] = [];
  onLoop: () => number = () => 0;
  onPosition: (bar: number, tick: number, seconds: number) => void = () => {};
  onStop: () => void = () => {};
  onError: (message: string) => void = () => {};
  /** Chiamata quando si mette in pausa: la posizione resta in `paused`, e `resume()` riparte da lì. */
  onPause: () => void = () => {};
  /** Chiamata quando cambia lo stato delle uscite (`output`). */
  onOutput: () => void = () => {};
  /** Dove la musica si è fermata per una pausa; nullo se non è in pausa. */
  paused: { bar: number; tick: number } | null = null;
  /** Lo stato delle uscite. Il MIDI e la linea del tempo esterna non esistono ancora: restano `none` e `off`. */
  output: OutputState = { audio: "ready", midi: "none", external: "off" };
  private at: { bar: number; tick: number } | null = null;
  /** Il cambio di alternativa in attesa del suo punto sicuro, e perché aspetta. */
  queued: { groupId: string; altId: string; reason: string } | null = null;
  /** Chiamata quando il lettore arriva al punto del cambio: chi la riceve attiva l'alternativa e `song()` ne restituisce la vista. */
  onSwitch: (groupId: string, altId: string) => boolean | void = () => {};
  /** Il brano di destinazione e l'ambito per un cambio. Senza, il cambio vale per tutto il brano e non ne cambia la struttura. */
  plan: (groupId: string, altId: string) => SwitchPlan | null = () => null;
  private pending: Pending | null = null;
  /** Le identità delle battute del brano da cui viene `seq`: gli indici di `seq` si leggono su di loro, anche se il brano è stato modificato dopo. */
  private seqIds: string[] = [];
  private queue: Sound[] = [];
  private seq: Occurrence[] = [];
  /** Il piano da cui nasce `seq`: serve alle dinamiche in vigore a inizio battuta e a ciò che suona a metà. */
  private compiled: PlayPlan | null = null;
  /** L'occorrenza che suona ora e l'ultima annunciata a `onPass`; l'occorrenza in cui la pausa ha fermato la riproduzione. */
  private curOcc = -1;
  private lastOcc = -1;
  private pausedOcc: number | null = null;
  /** Dove finisce la riproduzione in corso, se non è alla fine del brano; con la pausa si conserva. */
  private until: Pos | null = null;
  private pausedUntil: Pos | null = null;
  /** La passata in corso e quante sono, mentre suona o in pausa dentro un ritornello. */
  get passNow(): { pass: number; of: number } | null {
    const q = this.compiled?.occurrences[this.curOcc];
    return q?.of ? { pass: q.pass, of: q.of } : null;
  }
  /** Chiamata quando comincia una battuta di un ritornello: la passata in corso e quante sono. Per le battute che suonano una volta `of` è 1. */
  onPass: (pass: number, of: number) => void = () => {};
  private next = 0;
  private t0 = 0;
  private sched: { bar: number; at: number; dur: number; ticks: number; start: number; occ: number }[] = [];
  private timer = 0;
  private range: [number, number] = [0, 0];
  private run = 0; // distingue una riproduzione dalla successiva
  private zero = 0; // ora della pagina in cui l'orologio del motore segnava zero
  private gains = "";
  private ready = "";

  constructor(private song: () => Song) {}

  /** Apre l'uscita e prepara i suoni della traccia attiva, perché la prima nota non aspetti. */
  wake(tr: Track) {
    const key = `${tr.kind}|${tr.strings}|${tr.capo}`;
    if (key === this.ready) return;
    this.ready = key;
    const midi = new Set<number>();
    if (tr.kind === "drums") for (const [n] of DRUM_KIT) midi.add(n);
    else if (tr.kind === "keys") for (let i = 36; i < 97; i++) midi.add(i);
    else for (const s of tr.strings) for (let f = 0; f <= 24; f++) midi.add(s + tr.capo + f);
    this.mix();
    engine.wake([...midi].map(m => voiceOf(tr, m))).catch(e => this.fail(e));
  }
  /** Lascia l'uscita audio agli altri programmi. */
  sleep() { if (!this.playing) { this.ready = ""; engine.sleep(); } }
  private setAudio(audio: OutputState["audio"]) { if (this.output.audio !== audio) { this.output = { ...this.output, audio }; this.onOutput(); } }
  private fail(e: unknown) { this.ready = ""; this.setAudio("error"); this.onError(String(e)); }

  mix() {
    const tr = this.song().tracks, solo = tr.some(t => t.solo);
    const gains = tr.map((t): [number, number] => {
      const g = t.mute || (solo && !t.solo) ? 0 : (t.volume / 80) ** 1.6, a = ((t.pan / 100 + 1) * Math.PI) / 4;
      return [g * Math.cos(a), g * Math.sin(a)];
    });
    const key = String(gains);
    if (key !== this.gains) { this.gains = key; engine.mix(gains); }
  }

  /** Lo scarto di ogni nota del piano umanizzato, per occorrenza, traccia, voce, movimento e corda. */
  private humanShifts(plan: PlayPlan) {
    if (this.human?.plan === plan && this.human.pct === this.humanize) return this.human.shifts;
    const h = humanizePlan(plan, this.humanize), shifts = new Map<string, { dt: number; ratio: number }>();
    plan.notes.forEach((n, i) => shifts.set(`${n.occ}:${n.track}:${n.src.voice}:${n.src.beat}:${n.src.s}`, { dt: h.notes[i].at - n.at, ratio: n.vel > 0 ? h.notes[i].vel / n.vel : 1 }));
    this.human = { plan, pct: this.humanize, shifts };
    return shifts;
  }

  private reseq(song: Song) { this.seq = performance_(song); this.compiled = null; }

  /** Una nota già in corso al punto di partenza suona di nuovo subito, per la durata che le resta. */
  private reattack(song: Song, launch: PlayPlan, r: PlayPlan["notes"][number], at: number) {
    const tr = song.tracks[r.track], n = tr?.bars[r.src.bar]?.[r.src.voice]?.[r.src.beat]?.notes.find(q => q.s === r.src.s);
    if (!tr || !n || n.dead) return;
    this.queue.push({
      ...voiceOf(tr, r.midi, !!n.palmMute), at, len: secondsAt(launch, r.len) / this.speed, gain: r.vel * 0.6, track: r.track,
      bends: n.bend ? [[0, n.bend * 50]] : [], vibrato: n.vibrato ? (n.vibrato === "wide" ? 45 : 20) : 0,
    });
  }

  /** Forte e medio usano il suono accentato, il medio più piano; il debole usa il suono semplice. */
  private click(at: number, accent: Accent) {
    this.queue.push({ kind: "click", midi: accent === "weak" ? 0 : 1, muted: false, at, len: null, gain: this.clickGain * (accent === "medium" ? 0.6 : 1), track: null, bends: [], vibrato: 0 });
  }

  /** `launch` è il tratto che comincia dove parte la riproduzione: le note già in corso lì si riattaccano per ciò che resta. */
  private scheduleBar(o: Occurrence, at: number, fromTick: number, launch: PlayPlan | null = null, endTicks?: number) {
    const song = this.song(), spt = o.spq / this.speed / Q, cap = occLen(song, o.bar), lim = endTicks === undefined ? cap : Math.min(cap, endTicks);
    // dentro una rampa il tempo cambia lungo la battuta: oltre la sua fine un legato continua al tempo d'arrivo
    const sec = (x: number) => (o.bpmEnd === undefined ? x * spt : x <= cap ? tickSeconds(o, x) / this.speed : tickSeconds(o, cap) / this.speed + (x - cap) * (60 / o.bpmEnd / this.speed / Q));
    const base = at - sec(fromTick);
    for (const r of launch?.notes ?? []) if (r.reattack) this.reattack(song, launch!, r, at);
    song.tracks.forEach((tr, ti) => {
      const oi = this.seq.indexOf(o), plan = (this.compiled ??= compilePlay(song));
      let vel = (oi >= 0 && plan.occurrences[oi] ? stateAt(plan, plan.occurrences[oi].start).dyn[ti] : undefined) ?? 0.8;
      (tr.bars[o.bar] ?? []).forEach((voice, vi) => {
        let t = 0;
        voice.forEach((b, bi) => {
          const d = beatTicks(b);
          if (b.dyn) vel = DYN[b.dyn];
          if (t >= fromTick && t < lim) {
            const on = base + sec(t);
            b.notes.forEach((n, k) => {
              const h = this.humanize > 0 && oi >= 0 ? this.humanShifts(plan).get(`${oi}:${ti}:${vi}:${bi}:${n.s}`) : undefined;
              const g = vel * (n.accent ? 1.25 : 1) * (n.ghost ? 0.5 : 1) * 0.6 * (h?.ratio ?? 1);
              if (tr.kind === "drums") return void this.queue.push({ ...voiceOf(tr, n.f), at: on, len: null, gain: g * 1.3, track: ti, bends: [], vibrato: 0 });
              if (n.tie) return;
              let ring = Math.min(d, cap - t), j = bi + 1;
              for (; j < voice.length; j++) {
                if (!voice[j].notes.some(q => q.s === n.s && q.tie)) break;
                ring += beatTicks(voice[j]);
              }
              // un legato che passa la stanghetta continua nella battuta che suona dopo, che con i ritornelli non è la successiva sulla carta
              for (let at = this.seq.indexOf(o), k = at + 1, hops = 0; j >= voice.length && at >= 0 && k < this.seq.length && hops < MAX_TIE_BARS; k++, hops++) {
                const next = tr.bars[this.seq[k].bar]?.[vi] ?? [];
                let m = 0;
                while (m < next.length && next[m].notes.some(q => q.s === n.s && q.tie)) ring += beatTicks(next[m++]);
                if (m < next.length) break;
              }
              if (n.letRing) ring = Math.max(ring, Math.min(lim - t, Q * 2));
              if (endTicks !== undefined) ring = Math.min(ring, endTicks - t);
              if (n.staccato) ring /= 2;
              const midi = tr.strings[n.s] + tr.capo + n.f + harmonicShift(n), end = base + sec(t + ring);
              // l'attacco si sposta, il rilascio resta sulla griglia; mai prima del punto di partenza, mai oltre la fine della nota
              const early = h ? base + sec(Math.max(fromTick, Math.min(t + h.dt, t + Math.max(0, ring - 1)))) : on;
              const strum = b.notes.length > 1 ? (b.stroke === "up" ? k : b.notes.length - 1 - k) * 0.006 : 0;
              const len = end - early, bends: [number, number][] = [];
              if (n.bend) bends.push([0, 0], [Math.min(0.25, len * 0.4), n.bend * 50]);
              const nx = voice[bi + 1]?.notes.find(q => q.s === n.s), from = n.bend ? n.bend * 50 : 0;
              if ((n.slide === "shift" || n.slide === "legato") && nx) bends.push([len * 0.6, from], [len, (nx.f - n.f) * 100]);
              this.queue.push({
                ...voiceOf(tr, midi, !!n.palmMute || !!n.dead), at: early + strum, len: n.dead ? 0.06 : len, gain: n.dead ? g * 0.6 : g, track: ti,
                bends, vibrato: n.vibrato ? (n.vibrato === "wide" ? 45 : 20) : 0,
              });
            });
          }
          t += d;
        });
      });
    });
    if (this.metronome) {
      const lead = song.bars[o.bar].pickup && cap < barTicks(song.bars[o.bar]) ? barTicks(song.bars[o.bar]) - cap : 0;
      for (const c of clicksForBar(song.bars[o.bar].ts, lim, lead)) if (c.at >= fromTick) this.click(base + sec(c.at), c.accent);
    }
    const rest = sec(lim) - sec(fromTick);
    this.sched.push({ bar: o.bar, at: base, dur: sec(lim), ticks: lim, start: o.start, occ: this.seq.indexOf(o) });
    return rest;
  }

  preview(tr: Track, index: number, notes: { s: number; f: number }[]) {
    if (this.playing) return;
    const drums = tr.kind === "drums";
    engine.play(notes.map(n => ({ ...voiceOf(tr, drums ? n.f : tr.strings[n.s] + tr.capo + n.f), at: null, len: drums ? null : 0.5, gain: drums ? 0.6 : 0.45, track: index, bends: [], vibrato: 0 }))).catch(e => this.fail(e));
  }

  /**
   * Ascolto dal pannello: suona brevemente le altezze scelte, subito, senza toccare cursore, brano, cronologia né trasporto.
   * Con la riproduzione in corso non fa nulla. Se il motore rifiuta, `onAuditionFail` svuota l'insieme di chi ascolta.
   */
  audition(tr: Track, index: number, midis: number[]) {
    if (this.playing || !midis.length) return;
    engine.play(midis.map(m => ({ ...voiceOf(tr, m), at: null, len: 0.5, gain: 0.45, track: index, bends: [], vibrato: 0 }))).catch(e => { this.fail(e); this.onAuditionFail(); });
  }
  /** Tace subito le voci dell'ascolto. Con la riproduzione in corso non tocca il motore: le sue voci non sono dell'ascolto. */
  release() {
    if (!this.playing) engine.halt();
  }
  /** Chiamata dal panico e da un guasto di `audition`: chi ascolta svuota il suo insieme. */
  onRelease: () => void = () => {};
  onAuditionFail: () => void = () => {};

  private get now() { return performance.now() / 1000 - this.zero; }
  /** Manda al motore le note in coda e riallinea l'orologio della pagina al suo. */
  private async flush() {
    const a = performance.now(), c = await engine.play(this.queue.splice(0)), b = performance.now();
    return { zero: (a + b) / 2000 - c.time, trip: b - a, delay: c.delay };
  }

  /** L'intervallo di occorrenze che suona: tutto il brano, o il ciclo scelto. */
  private rangeOf(seq: Occurrence[]): [number, number] {
    if (!this.loop) return [0, seq.length - 1];
    const a = seq.findIndex(o => o.bar === this.loop![0]);
    if (a < 0) return [0, seq.length - 1];
    let z = a;
    while (z + 1 < seq.length && seq[z].bar !== this.loop[1]) z++;
    return [a, z];
  }

  /**
   * Cambia l'alternativa attiva. Da fermi è subito e lo fa chi chiama. Durante la riproduzione il cambio aspetta il prossimo punto sicuro
   * (vedi `safeAnchor`) e `onSwitch` lo applica quando il lettore ci arriva. Un nuovo cambio sostituisce quello in coda.
   */
  queueSwitch(groupId: string, altId: string): "immediate" | "queued" {
    if (!this.playing) { this.pending = null; this.queued = null; return "immediate"; }
    this.arm(groupId, altId);
    return "queued";
  }
  private arm(groupId: string, altId: string) {
    const song = this.song(), plan = this.plan(groupId, altId) ?? { target: song, scope: { fromBar: 0, toBar: song.bars.length - 1 } };
    const target = performance_(plan.target), name = (s: Song) => s.bars.map((b, i) => b.id ?? `#${i}`);
    const ids: BarIds = { current: this.seqIds, target: name(plan.target) };
    const structural = !sameShape(this.seq, target, ids);
    // `next` è la prima occorrenza non ancora mandata al motore: le precedenti non si possono più cambiare
    // in un ciclo il punto si cerca dentro il ciclo; se non c'è più nulla davanti, al giro dopo: `ahead` torna all'inizio del ciclo
    const end = this.loop ? this.range[1] + 1 : this.seq.length, here = this.seq.slice(0, end), there = target.slice(0, end);
    let anchor = safeAnchor(here, there, plan.scope, this.next, structural, ids);
    if (this.loop && anchor.kind === "stop") anchor = safeAnchor(here, there, plan.scope, this.range[0], structural, ids);
    this.pending = { groupId, altId, anchor, scope: plan.scope, ids };
    this.queued = { groupId, altId, reason: waitingReason(anchor, structural) };
  }
  /** Il lettore è arrivato al punto del cambio: l'alternativa si attiva, il programma restante si ricalcola dal brano nuovo e prosegue dall'occorrenza corrispondente. */
  private cross() {
    const p = this.pending!, old = this.seq;
    this.pending = null; this.queued = null;
    if (this.onSwitch(p.groupId, p.altId) === false) return; // rifiutato: il brano non è cambiato, si prosegue com'era
    const now = this.song();
    this.reseq(now);
    this.seqIds = now.bars.map((b, i) => b.id ?? `#${i}`);
    this.range = this.rangeOf(this.seq);
    const at = targetIndex(old, this.seq, p.scope, p.anchor, p.ids);
    this.next = at >= 0 ? at : this.next;
  }

  /** `pass` sceglie la passata di un ritornello da cui partire, `occ` l'occorrenza esatta (una pausa ripresa), `until` il punto in cui fermarsi (un anello vince). Se la riproduzione era in corso, vince l'occorrenza più vicina a quella che suonava. */
  async play(bar: number, tick: number, opts: { pass?: number; occ?: number; until?: Pos | null } = {}) {
    const carry = this.pending && { groupId: this.pending.groupId, altId: this.pending.altId };
    const around = this.playing && this.curOcc >= 0 ? this.curOcc : undefined;
    this.halt();
    this.curOcc = this.lastOcc = -1;
    const run = ++this.run, song = this.song();
    this.reseq(song);
    this.seqIds = song.bars.map((b, i) => b.id ?? `#${i}`);
    this.range = this.rangeOf(this.seq);
    if (this.loop && (bar < this.loop[0] || bar > this.loop[1])) { bar = this.loop[0]; tick = 0; }
    const plan = (this.compiled ??= compilePlay(song)), exact = opts.occ !== undefined && plan.occurrences[opts.occ]?.bar === bar;
    let pick = exact ? opts.occ! : pickOccurrence(plan, bar, { pass: opts.pass, fromOcc: around });
    if (pick < 0 && opts.pass !== undefined) pick = pickOccurrence(plan, bar, { fromOcc: around });
    if (pick < this.range[0]) pick = this.seq.findIndex((o, i) => i >= this.range[0] && o.bar === bar);
    this.next = Math.max(this.range[0], pick);
    // fino a dove: l'occorrenza e il tick in cui finisce l'intervallo, e il punto assoluto sulla linea del tempo
    this.until = opts.until ?? null;
    let endAbs: number | null = null;
    if (this.until && !this.loop) {
      const u = this.until, k = plan.occurrences.findIndex((o, i) => i >= this.next && o.bar === u.bar);
      const stop = k < 0 ? null : u.tick <= 0 ? (k - 1 >= this.next ? plan.occurrences[k - 1].start + plan.occurrences[k - 1].len : null) : plan.occurrences[k].start + Math.min(u.tick, plan.occurrences[k].len);
      if (stop !== null) {
        endAbs = stop;
        this.range = [this.range[0], Math.min(this.range[1], plan.occurrences.findIndex(o => o.start + o.len >= stop))];
      }
    }
    if (tick >= occLen(song, bar)) tick = 0;
    this.playing = true;
    this.paused = null;
    this.at = { bar, tick };
    this.setAudio("starting");
    let from = tick;
    const at0 = plan.occurrences[this.next];
    const start = at0 ? boundPlan(plan, at0.start + tick, endAbs ?? plan.durationTicks) : null;
    let launch = start;
    const ahead = () => {
      // a finestra nascosta i timer rallentano: si programma più in anticipo
      while (this.t0 < this.now + (document.hidden ? 3 : 0.4)) {
        if (this.next > this.range[1]) {
          if (!this.loop) break;
          this.next = this.range[0];
          const gap = this.onLoop(), first = this.seq[this.range[0]];
          // chi toglie il loop dal gancio vuole finire qui: non si ricomincia, la musica già in programma suona fino in fondo
          if (!this.loop) { this.next = this.range[1] + 1; break; }
          if (Number.isFinite(gap) && gap > 0) {
            // la pausa è una voce del calendario, ferma all'inizio del loop: senza, l'orologio la prenderebbe per un ritardo e fermerebbe tutto
            this.sched.push({ bar: first.bar, at: this.t0, dur: gap, ticks: 1, start: first.start, occ: this.range[0] });
            this.t0 += gap;
          }
        }
        if (this.pending && this.pending.anchor.kind !== "stop" && this.next === this.pending.anchor.index) this.cross();
        const idx = this.next++;
        this.t0 += this.scheduleBar(this.seq[idx], this.t0, from, launch, endAbs === null ? undefined : endAbs - plan.occurrences[idx].start);
        from = 0; launch = null;
      }
    };
    try {
      this.mix();
      // prima i suoni, poi il via: così l'attacco è puntuale anche con tante tracce
      const first = this.next, rest = this.sched.length;
      this.zero = performance.now() / 1000; this.t0 = 0;
      ahead();
      const voices = new Map(this.queue.map(({ kind, midi, muted }) => [`${kind}${midi}${muted}`, { kind, midi, muted }]));
      if (this.precount > 0 || this.metronome) for (const midi of [0, 1]) voices.set(`click${midi}`, { kind: "click", midi, muted: false });
      this.queue = []; this.sched.length = rest; this.next = first; from = tick; launch = start;
      if (carry) this.arm(carry.groupId, carry.altId); // un cambio in coda sopravvive a una ripartenza: il punto si ricalcola dalla nuova posizione
      await engine.wake([...voices.values()]);
      const c = await this.flush();
      if (run !== this.run) return;
      this.setAudio("ready");
      this.zero = c.zero;
      this.t0 = this.now + c.delay + LEAD_S + c.trip / 1000;
    } catch (e) { if (run === this.run) { this.halt(); this.fail(e); this.onStop(); } return; }
    if (this.precount > 0) {
      const spt = this.seq[this.next].spq / this.speed / Q;
      for (const c of precountBars(song, this.precount, bar)) this.click(this.t0 + c.at * spt, c.accent);
      this.t0 += precountTicks(song, this.precount, bar) * spt;
    }
    let best = 1e9, sent = 0;
    const pump = () => {
      ahead();
      // l'orologio si ricontrolla una volta al secondo, o quando ci sono note da mandare
      if (this.queue.length || performance.now() - sent > 1000) {
        sent = performance.now();
        this.flush().then(c => {
          if (run !== this.run || c.trip > best * 2 + 2) { best *= 1.2; return; }
          best = Math.min(best, c.trip); this.zero = c.zero;
        }, e => { if (run === this.run) { this.stop(); this.fail(e); } });
      }
      const now = this.now - secondsToAudible(this.destinations); // il cursore segue quello che si sente: l'uscita più lenta decide
      while (this.sched.length > 1 && this.sched[1].at <= now) this.sched.shift();
      const s = this.sched[0];
      if (s && now >= s.at) {
        if (now > s.at + s.dur + 0.1) return this.stop();
        const tick = Math.min(s.ticks - 1, ((now - s.at) / s.dur) * s.ticks);
        this.at = { bar: s.bar, tick: Math.floor(tick) };
        this.curOcc = s.occ;
        if (s.occ !== this.lastOcc) { this.lastOcc = s.occ; const q = this.compiled?.occurrences[s.occ]; if (q) this.onPass(q.pass, q.of ?? 1); }
        this.onPosition(s.bar, tick, s.start + (now - s.at) * this.speed);
      }
    };
    pump();
    this.timer = window.setInterval(pump, 16);
  }

  private halt() {
    clearInterval(this.timer);
    if (this.playing) engine.halt();
    this.queue = []; this.sched = [];
    this.pending = null; this.queued = null;
    this.run++;
    this.playing = false;
  }
  /** Ferma il suono ma tiene la posizione: il prossimo `resume()` riparte da lì. */
  pause() {
    if (!this.playing) return;
    const left = this.pending, at = this.at && { ...this.at };
    const occ = this.curOcc;
    this.halt();
    if (left) this.onSwitch(left.groupId, left.altId);
    this.paused = at; this.pausedOcc = occ >= 0 ? occ : null; this.pausedUntil = this.until;
    this.onPause();
  }
  async resume() {
    if (!this.paused) return;
    await this.play(this.paused.bar, this.paused.tick, { occ: this.pausedOcc ?? undefined, until: this.pausedUntil });
  }
  /** Silenzia tutto subito, anche quando non suona nulla: tace le voci rimaste accese e ferma la riproduzione. */
  panic() {
    engine.halt();
    this.stop();
    this.onRelease();
  }
  stop() {
    const left = this.pending;
    this.halt();
    this.paused = null; this.curOcc = -1;
    if (left) this.onSwitch(left.groupId, left.altId); // fermo, il cambio in coda è immediato: la Spec lo fa aspettare al più fino all'arresto
    this.onStop();
  }
}
