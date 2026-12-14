import { invoke, isTauri } from "@tauri-apps/api/core";
import { DRUM_KIT, Note, Q, Song, Track, barTicks, beatTicks } from "./model";

export interface Occurrence { bar: number; start: number; dur: number; spq: number }

/** Espande ritornelli e finali in una sequenza lineare di battute con tempi assoluti. */
export function performance_(song: Song): Occurrence[] {
  const order: number[] = [];
  let start = 0, pass = 1;
  for (let i = 0; i < song.bars.length && order.length < 5000; ) {
    const b = song.bars[i];
    if (b.repeatStart && i !== start) { start = i; pass = 1; }
    if (b.ending && !b.ending.includes(pass)) { i++; continue; }
    order.push(i);
    if (b.repeatEnd && pass < b.repeatEnd) { pass++; i = start; continue; }
    if (b.repeatEnd && !song.bars[i + 1]?.ending) { start = i + 1; pass = 1; }
    i++;
  }
  let t = 0;
  return order.map(bar => {
    let bpm = 120;
    for (let j = bar; j >= 0; j--) if (song.bars[j].tempo) { bpm = song.bars[j].tempo!; break; }
    const spq = 60 / bpm, dur = (barTicks(song.bars[bar]) / Q) * spq, o = { bar, start: t, dur, spq };
    t += dur;
    return o;
  });
}

/** Semitoni sopra la nota tastata: i naturali seguono i nodi della corda, gli altri l'ottava. */
const harmonicShift = (n: Note) => (!n.harmonic ? 0 : n.harmonic !== "natural" ? 12 : (({ 3: 31, 4: 28, 5: 24, 7: 19, 9: 28, 12: 12, 16: 28, 19: 19, 24: 24 } as Record<number, number>)[n.f] ?? n.f + 12) - n.f);

const DYN: Record<string, number> = { ppp: 0.25, pp: 0.35, p: 0.5, mp: 0.65, mf: 0.8, f: 1, ff: 1.2, fff: 1.35 };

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
  countIn = false;
  loop: [number, number] | null = null;
  onPosition: (bar: number, tick: number, seconds: number) => void = () => {};
  onStop: () => void = () => {};
  onError: (message: string) => void = () => {};
  private queue: Sound[] = [];
  private seq: Occurrence[] = [];
  private next = 0;
  private t0 = 0;
  private sched: { bar: number; at: number; dur: number; ticks: number; start: number }[] = [];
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
  private fail(e: unknown) { this.ready = ""; this.onError(String(e)); }

  mix() {
    const tr = this.song().tracks, solo = tr.some(t => t.solo);
    const gains = tr.map((t): [number, number] => {
      const g = t.mute || (solo && !t.solo) ? 0 : (t.volume / 80) ** 1.6, a = ((t.pan / 100 + 1) * Math.PI) / 4;
      return [g * Math.cos(a), g * Math.sin(a)];
    });
    const key = String(gains);
    if (key !== this.gains) { this.gains = key; engine.mix(gains); }
  }

  private click(at: number, strong: boolean) { this.queue.push({ kind: "click", midi: strong ? 1 : 0, muted: false, at, len: null, gain: 1, track: null, bends: [], vibrato: 0 }); }

  private scheduleBar(o: Occurrence, at: number, fromTick: number) {
    const song = this.song(), spt = o.spq / this.speed / Q, cap = barTicks(song.bars[o.bar]), base = at - fromTick * spt;
    song.tracks.forEach((tr, ti) => {
      let vel = 0.8;
      for (let m = o.bar; m >= 0; m--) {
        const d = [...(tr.bars[m]?.[0] ?? [])].reverse().find(b => b.dyn && m < o.bar);
        if (d) { vel = DYN[d.dyn!]; break; }
      }
      for (const voice of tr.bars[o.bar] ?? []) {
        let t = 0;
        voice.forEach((b, bi) => {
          const d = beatTicks(b);
          if (b.dyn) vel = DYN[b.dyn];
          if (t >= fromTick && t < cap) {
            const on = base + t * spt;
            b.notes.forEach((n, k) => {
              const g = vel * (n.accent ? 1.25 : 1) * (n.ghost ? 0.5 : 1) * 0.6;
              if (tr.kind === "drums") return void this.queue.push({ ...voiceOf(tr, n.f), at: on, len: null, gain: g * 1.3, track: ti, bends: [], vibrato: 0 });
              if (n.tie) return;
              let ring = Math.min(d, cap - t);
              for (let j = bi + 1, e = t + d; j < voice.length; j++) {
                if (!voice[j].notes.some(q => q.s === n.s && q.tie)) break;
                ring += beatTicks(voice[j]); e += beatTicks(voice[j]);
              }
              if (n.letRing) ring = Math.max(ring, Math.min(cap - t, Q * 2));
              if (n.staccato) ring /= 2;
              const midi = tr.strings[n.s] + tr.capo + n.f + harmonicShift(n), end = on + ring * spt;
              const strum = b.notes.length > 1 ? (b.stroke === "up" ? k : b.notes.length - 1 - k) * 0.006 : 0;
              const len = end - on, bends: [number, number][] = [];
              if (n.bend) bends.push([0, 0], [Math.min(0.25, len * 0.4), n.bend * 50]);
              const nx = voice[bi + 1]?.notes.find(q => q.s === n.s), from = n.bend ? n.bend * 50 : 0;
              if ((n.slide === "shift" || n.slide === "legato") && nx) bends.push([len * 0.6, from], [len, (nx.f - n.f) * 100]);
              this.queue.push({
                ...voiceOf(tr, midi, !!n.palmMute || !!n.dead), at: on + strum, len: n.dead ? 0.06 : len, gain: n.dead ? g * 0.6 : g, track: ti,
                bends, vibrato: n.vibrato ? (n.vibrato === "wide" ? 45 : 20) : 0,
              });
            });
          }
          t += d;
        });
      }
    });
    if (this.metronome) {
      const step = (Q * 4) / song.bars[o.bar].ts[1];
      for (let t = 0; t < cap; t += step) if (t >= fromTick) this.click(base + t * spt, t === 0);
    }
    const rest = (cap - fromTick) * spt;
    this.sched.push({ bar: o.bar, at: base, dur: cap * spt, ticks: cap, start: o.start });
    return rest;
  }

  preview(tr: Track, index: number, notes: { s: number; f: number }[]) {
    if (this.playing) return;
    const drums = tr.kind === "drums";
    engine.play(notes.map(n => ({ ...voiceOf(tr, drums ? n.f : tr.strings[n.s] + tr.capo + n.f), at: null, len: drums ? null : 0.5, gain: drums ? 0.6 : 0.45, track: index, bends: [], vibrato: 0 }))).catch(e => this.fail(e));
  }

  private get now() { return performance.now() / 1000 - this.zero; }
  /** Manda al motore le note in coda e riallinea l'orologio della pagina al suo. */
  private async flush() {
    const a = performance.now(), c = await engine.play(this.queue.splice(0)), b = performance.now();
    return { zero: (a + b) / 2000 - c.time, trip: b - a, delay: c.delay };
  }

  async play(bar: number, tick: number) {
    this.halt();
    const run = ++this.run, song = this.song();
    this.seq = performance_(song);
    this.range = [0, this.seq.length - 1];
    if (this.loop) {
      const a = this.seq.findIndex(o => o.bar === this.loop![0]);
      let z = a;
      while (z + 1 < this.seq.length && this.seq[z].bar !== this.loop[1]) z++;
      if (a >= 0) this.range = [a, z];
      if (bar < this.loop[0] || bar > this.loop[1]) { bar = this.loop[0]; tick = 0; }
    }
    this.next = Math.max(this.range[0], this.seq.findIndex((o, i) => i >= this.range[0] && o.bar === bar));
    if (tick >= barTicks(song.bars[bar])) tick = 0;
    this.playing = true;
    let from = tick;
    const ahead = () => {
      // a finestra nascosta i timer rallentano: si programma più in anticipo
      while (this.t0 < this.now + (document.hidden ? 3 : 0.4)) {
        if (this.next > this.range[1]) {
          if (this.loop) this.next = this.range[0];
          else break;
        }
        this.t0 += this.scheduleBar(this.seq[this.next++], this.t0, from);
        from = 0;
      }
    };
    try {
      this.mix();
      // prima i suoni, poi il via: così l'attacco è puntuale anche con tante tracce
      const first = this.next, rest = this.sched.length;
      this.zero = performance.now() / 1000; this.t0 = 0;
      ahead();
      const voices = new Map(this.queue.map(({ kind, midi, muted }) => [`${kind}${midi}${muted}`, { kind, midi, muted }]));
      if (this.countIn || this.metronome) for (const midi of [0, 1]) voices.set(`click${midi}`, { kind: "click", midi, muted: false });
      this.queue = []; this.sched.length = rest; this.next = first; from = tick;
      await engine.wake([...voices.values()]);
      const c = await this.flush();
      if (run !== this.run) return;
      this.zero = c.zero;
      this.t0 = this.now + c.delay + 0.015 + c.trip / 1000;
    } catch (e) { if (run === this.run) { this.halt(); this.fail(e); this.onStop(); } return; }
    if (this.countIn) {
      const [n, d] = song.bars[bar].ts, step = ((4 / d) * this.seq[this.next].spq) / this.speed;
      for (let i = 0; i < n; i++) this.click(this.t0 + i * step, i === 0);
      this.t0 += n * step;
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
      const now = this.now;
      while (this.sched.length > 1 && this.sched[1].at <= now) this.sched.shift();
      const s = this.sched[0];
      if (s && now >= s.at) {
        if (now > s.at + s.dur + 0.1) return this.stop();
        this.onPosition(s.bar, Math.min(s.ticks - 1, ((now - s.at) / s.dur) * s.ticks), s.start + (now - s.at) * this.speed);
      }
    };
    pump();
    this.timer = window.setInterval(pump, 16);
  }

  private halt() {
    clearInterval(this.timer);
    if (this.playing) engine.halt();
    this.queue = []; this.sched = [];
    this.run++;
    this.playing = false;
  }
  stop() { this.halt(); this.onStop(); }
}
