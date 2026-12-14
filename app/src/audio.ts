import { Note, Q, Song, Track, barTicks, beatTicks } from "./model";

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

export class Player {
  ctx: AudioContext | null = null;
  playing = false;
  speed = 1;
  metronome = false;
  countIn = false;
  loop: [number, number] | null = null;
  onPosition: (bar: number, tick: number, seconds: number) => void = () => {};
  onStop: () => void = () => {};
  private cache = new Map<string, AudioBuffer>();
  private buses: { input: GainNode; gain: GainNode; pan: StereoPannerNode }[] = [];
  private live = new Set<AudioScheduledSourceNode>();
  private seq: Occurrence[] = [];
  private next = 0;
  private t0 = 0;
  private sched: { bar: number; at: number; dur: number; ticks: number; start: number }[] = [];
  private timer = 0;
  private master: GainNode | null = null;
  private range: [number, number] = [0, 0];

  constructor(private song: () => Song) {}

  private async init() {
    this.ctx ??= new AudioContext();
    await this.ctx.resume();
    if (!this.master) {
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.55;
      this.master.connect(this.ctx.createDynamicsCompressor()).connect(this.ctx.destination);
    }
  }

  private bus(i: number, tr: Track) {
    const c = this.ctx!;
    if (!this.buses[i]) {
      const input = c.createGain(), gain = c.createGain(), pan = c.createStereoPanner();
      input.connect(gain).connect(pan).connect(this.master!);
      this.buses[i] = { input, gain, pan };
    }
    this.mix();
    void tr;
    return this.buses[i].input;
  }

  mix() {
    const tr = this.song().tracks, solo = tr.some(t => t.solo);
    this.buses.forEach((b, i) => {
      const t = tr[i];
      b.gain.gain.value = !t || t.mute || (solo && !t.solo) ? 0 : (t.volume / 80) ** 1.6;
      b.pan.pan.value = t ? t.pan / 100 : 0;
    });
  }

  /** Corda pizzicata (Karplus-Strong). */
  private pluck(midi: number, kind: string, muted: boolean): AudioBuffer {
    const key = `${kind}:${midi}:${muted}`, hit = this.cache.get(key);
    if (hit) return hit;
    const c = this.ctx!, sr = c.sampleRate, f = 440 * 2 ** ((midi - 69) / 12), len = Math.floor(sr * (muted ? 0.4 : 3));
    const buf = c.createBuffer(1, len, sr), out = buf.getChannelData(0);
    if (kind === "keys") {
      // somma di armoniche con decadimento più rapido in alto
      for (let i = 0; i < len; i++) {
        const t = i / sr; let v = 0;
        for (let h = 1; h <= 6 && f * h < sr / 2; h++) v += (Math.sin(2 * Math.PI * f * h * t) * Math.exp(-t * (1.1 + h * 0.9))) / h ** 1.5;
        out[i] = v * 0.4 * Math.min(1, t / 0.004) * Math.min(1, (len - i) / (sr * 0.05));
      }
      this.cache.set(key, buf);
      return buf;
    }
    const period = sr / f, N = Math.floor(period - 0.5), frac = period - 0.5 - N, line = new Float32Array(N + 1);
    let lp = 0;
    const soft = kind === "bass" ? 0.25 : 0.55;
    for (let i = 0; i <= N; i++) { lp += soft * (Math.random() * 2 - 1 - lp); line[i] = lp; }
    const decay = muted ? 0.93 : kind === "bass" ? 0.997 : 0.9965;
    let p = 0, prev = 0;
    for (let i = 0; i < len; i++) {
      const q = (p + 1) % (N + 1), cur = line[p] * (1 - frac) + line[q] * frac;
      out[i] = line[p];
      line[p] = decay * 0.5 * (cur + prev);
      prev = cur;
      p = q;
    }
    const drive = kind === "electric" ? 5 : kind === "bass" ? 2 : 1.2, fade = Math.floor(sr * 0.05);
    for (let i = 0; i < len; i++) out[i] = Math.tanh(out[i] * drive) * 0.42 * Math.min(1, (len - i) / fade);
    this.cache.set(key, buf);
    return buf;
  }

  private drum(n: number): AudioBuffer {
    const key = `d${n}`, hit = this.cache.get(key);
    if (hit) return hit;
    const c = this.ctx!, sr = c.sampleRate;
    const cym = [49, 57, 51, 53].includes(n), hat = [42, 44, 46].includes(n), snare = [37, 38, 40].includes(n);
    const secs = cym ? 1.3 : hat ? (n === 46 ? 0.4 : 0.07) : snare ? 0.22 : 0.35;
    const buf = c.createBuffer(1, sr * secs, sr), o = buf.getChannelData(0);
    let hp = 0, ph = 0;
    const f0 = n <= 36 ? 52 : 75 + (n - 40) * 12;
    for (let i = 0; i < o.length; i++) {
      const t = i / sr, noise = Math.random() * 2 - 1, high = noise - hp;
      hp = noise;
      if (cym || hat) o[i] = high * Math.exp((-t * 5) / secs) * (cym ? 0.16 : 0.22);
      else {
        ph += (2 * Math.PI * f0 * (1 + 2.2 * Math.exp(-t * 45))) / sr;
        o[i] = snare ? noise * Math.exp(-t * 22) * 0.45 + Math.sin(ph * 2) * Math.exp(-t * 28) * 0.35 : Math.sin(ph) * Math.exp(-t * 11) * 0.95;
      }
    }
    this.cache.set(key, buf);
    return buf;
  }

  private fire(buf: AudioBuffer, at: number, gain: number, dest: AudioNode, stop?: number, tweak?: (s: AudioBufferSourceNode) => void) {
    const c = this.ctx!, s = c.createBufferSource(), g = c.createGain();
    s.buffer = buf;
    g.gain.setValueAtTime(gain, at);
    if (stop) { g.gain.setValueAtTime(gain, Math.max(at, stop - 0.02)); g.gain.linearRampToValueAtTime(0, stop + 0.04); }
    tweak?.(s);
    s.connect(g).connect(dest);
    s.start(at);
    if (stop) s.stop(stop + 0.06);
    this.live.add(s);
    s.onended = () => this.live.delete(s);
  }

  private click(at: number, strong: boolean) {
    const c = this.ctx!, o = c.createOscillator(), g = c.createGain();
    o.frequency.value = strong ? 1600 : 1050;
    g.gain.setValueAtTime(0.35, at);
    g.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
    o.connect(g).connect(this.master!);
    o.start(at); o.stop(at + 0.06);
    this.live.add(o);
    o.onended = () => this.live.delete(o);
  }

  private scheduleBar(o: Occurrence, at: number, fromTick: number) {
    const song = this.song(), spt = o.spq / this.speed / Q, cap = barTicks(song.bars[o.bar]), base = at - fromTick * spt;
    song.tracks.forEach((tr, ti) => {
      const dest = this.bus(ti, tr);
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
              if (tr.kind === "drums") return this.fire(this.drum(n.f), on, g * 1.3, dest);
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
              const muted = !!n.palmMute || !!n.dead;
              this.fire(this.pluck(midi, tr.kind, muted), on + strum, n.dead ? g * 0.6 : g, dest, n.dead ? on + 0.06 : end, s => {
                const dt = s.detune;
                if (!dt) return;
                if (n.bend) { dt.setValueAtTime(0, on); dt.linearRampToValueAtTime(n.bend * 50, on + Math.min(0.25, (end - on) * 0.4)); }
                const nx = voice[bi + 1]?.notes.find(q => q.s === n.s);
                if ((n.slide === "shift" || n.slide === "legato") && nx) { dt.setValueAtTime(0, on + (end - on) * 0.6); dt.linearRampToValueAtTime((nx.f - n.f) * 100, end); }
                if (n.vibrato) {
                  const c = this.ctx!, lfo = c.createOscillator(), a = c.createGain();
                  lfo.frequency.value = 5.5; a.gain.setValueAtTime(0, on); a.gain.linearRampToValueAtTime(n.vibrato === "wide" ? 45 : 20, on + 0.3);
                  lfo.connect(a).connect(dt); lfo.start(on); lfo.stop(end + 0.1);
                  this.live.add(lfo); lfo.onended = () => this.live.delete(lfo);
                }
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

  async preview(tr: Track, index: number, notes: { s: number; f: number }[]) {
    if (this.playing) return;
    await this.init();
    const at = this.ctx!.currentTime + 0.01, dest = this.bus(index, tr);
    for (const n of notes)
      tr.kind === "drums" ? this.fire(this.drum(n.f), at, 0.6, dest) : this.fire(this.pluck(tr.strings[n.s] + tr.capo + n.f, tr.kind, false), at, 0.45, dest, at + 0.5);
  }

  async play(bar: number, tick: number) {
    await this.init();
    this.halt();
    const song = this.song();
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
    this.t0 = this.ctx!.currentTime + 0.08;
    if (this.countIn) {
      const [n, d] = song.bars[bar].ts, step = ((4 / d) * this.seq[this.next].spq) / this.speed;
      for (let i = 0; i < n; i++) this.click(this.t0 + i * step, i === 0);
      this.t0 += n * step;
    }
    this.playing = true;
    let from = tick;
    const pump = () => {
      const now = this.ctx!.currentTime;
      while (this.t0 < now + 0.4) {
        if (this.next > this.range[1]) {
          if (this.loop) this.next = this.range[0];
          else break;
        }
        this.t0 += this.scheduleBar(this.seq[this.next++], this.t0, from);
        from = 0;
      }
      while (this.sched.length > 1 && this.sched[1].at <= now) this.sched.shift();
      const s = this.sched[0];
      if (s && now >= s.at) {
        if (now > s.at + s.dur + 0.1) return this.stop();
        this.onPosition(s.bar, Math.min(s.ticks - 1, ((now - s.at) / s.dur) * s.ticks), s.start + (now - s.at) * this.speed);
      }
    };
    pump();
    this.timer = window.setInterval(pump, 25);
  }

  private halt() {
    clearInterval(this.timer);
    this.live.forEach(s => { try { s.stop(); } catch { /* già fermo */ } });
    this.live.clear();
    this.sched = [];
    this.playing = false;
  }
  stop() { this.halt(); this.onStop(); }
}
