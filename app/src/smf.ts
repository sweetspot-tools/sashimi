// Scrittura e lettura di file MIDI standard di tipo 1, e campionamento delle rampe di tempo.
// Un file è fatto di tracce di eventi con tempo assoluto in tick; la traccia 0 è quella del direttore (tempo, metro,
// tonalità, segnaposto). Il formato dei file è fissato, il campionamento delle rampe ha un errore dichiarato.
import { PPQ, type PlayPlan, type TempoSeg, secondsAt, toPpq } from "./perfplan";
import { Q } from "./model";

export type MidiEvent = { at: number } & (
  | { type: "tempo"; usPerQuarter: number } | { type: "meter"; num: number; den: number } | { type: "key"; sf: number }
  | { type: "marker"; text: string } | { type: "trackName"; text: string } | { type: "port"; value: number } | { type: "program"; ch: number; value: number }
  | { type: "cc"; ch: number; cc: number; value: number } | { type: "bend"; ch: number; value: number }
  | { type: "on"; ch: number; key: number; vel: number } | { type: "off"; ch: number; key: number } | { type: "end" });

/** L'errore massimo, in secondi, tra una rampa campionata e la rampa continua, per ogni rampa. */
export const MAX_RAMP_ERROR = 0.002;

const range = (what: string, v: number, lo: number, hi: number) => {
  if (!Number.isInteger(v) || v < lo || v > hi) throw new RangeError(`${what} ${v} is outside ${lo}..${hi}`);
  return v;
};
const MAX_TICK = 0x0fffffff;

function vlq(n: number): number[] {
  const out = [n & 0x7f];
  for (n = Math.floor(n / 128); n > 0; n = Math.floor(n / 128)) out.unshift((n & 0x7f) | 0x80);
  return out;
}
const utf8 = (text: string) => Array.from(new TextEncoder().encode(text));
const meta = (type: number, data: number[]) => [0xff, type, ...vlq(data.length), ...data];

/** Prima gli spegnimenti, poi tutto il resto, per ultimi gli accensioni: una nota che riparte sullo stesso tick non si taglia, e programma e controlli precedono la nota. */
const rank = (e: MidiEvent) => (e.type === "off" ? 0 : e.type === "on" ? 2 : e.type === "end" ? 3 : 1);

function bytesOf(e: MidiEvent): number[] {
  switch (e.type) {
    case "tempo": { const v = range("tempo", e.usPerQuarter, 1, 0xffffff); return meta(0x51, [v >> 16, (v >> 8) & 0xff, v & 0xff]); }
    case "meter": {
      range("meter numerator", e.num, 1, 255);
      const p = Math.log2(e.den);
      return meta(0x58, [e.num, range("meter denominator", p, 0, 7), 24, 8]);
    }
    case "key": return meta(0x59, [range("key", e.sf, -7, 7) & 0xff, 0]);
    case "port": return meta(0x21, [range("port", e.value, 0, 127)]);
    case "marker": return meta(0x06, utf8(e.text));
    case "trackName": return meta(0x03, utf8(e.text));
    case "program": return [0xc0 | range("channel", e.ch, 0, 15), range("program", e.value, 0, 127)];
    case "cc": return [0xb0 | range("channel", e.ch, 0, 15), range("controller", e.cc, 0, 127), range("value", e.value, 0, 127)];
    case "bend": return [0xe0 | range("channel", e.ch, 0, 15), range("bend", e.value, 0, 16383) & 0x7f, e.value >> 7];
    case "on": return [0x90 | range("channel", e.ch, 0, 15), range("key", e.key, 0, 127), range("velocity", e.vel, 1, 127)];
    case "off": return [0x80 | range("channel", e.ch, 0, 15), range("key", e.key, 0, 127), 64];
    case "end": return meta(0x2f, []);
  }
}

function chunk(tag: string, body: number[]): number[] {
  const n = body.length;
  return [...tag].map(c => c.charCodeAt(0)).concat([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff], body);
}

function track(events: MidiEvent[]): number[] {
  for (const e of events) range("time", e.at, 0, MAX_TICK);
  const body = events.filter(e => e.type !== "end");
  const last = Math.max(0, ...events.map(e => e.at));
  const sorted = [...body, { at: last, type: "end" } as MidiEvent]
    .map((e, i) => ({ e, i }))
    .sort((a, b) => a.e.at - b.e.at || rank(a.e) - rank(b.e) || a.i - b.i)
    .map(x => x.e);
  const out: number[] = [];
  let now = 0;
  for (const e of sorted) { out.push(...vlq(e.at - now), ...bytesOf(e)); now = e.at; }
  return chunk("MTrk", out);
}

/** Il file di tipo 1: la traccia 0 è quella del direttore. Ogni traccia chiude con un solo `end`, all'ultimo evento. */
export function encodeSmf(tracks: MidiEvent[][], ppq: number = PPQ): Uint8Array {
  range("resolution", ppq, 1, 0x7fff);
  range("track count", tracks.length, 0, 0xffff);
  const head = chunk("MThd", [0, 1, (tracks.length >> 8) & 0xff, tracks.length & 0xff, ppq >> 8, ppq & 0xff]);
  return Uint8Array.from([...head, ...tracks.flatMap(track)]);
}

/** Legge un file scritto da `encodeSmf` o da altri: serve ai test e a chi controlla un file. Salta ciò che non modella. */
export function parseSmf(bytes: Uint8Array): { format: number; ppq: number; tracks: MidiEvent[][] } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), tag = (at: number) => String.fromCharCode(...bytes.slice(at, at + 4));
  if (bytes.length < 14 || tag(0) !== "MThd" || view.getUint32(4) < 6) throw new Error("not a standard midi file");
  const format = view.getUint16(8), count = view.getUint16(10), ppq = view.getUint16(12), tracks: MidiEvent[][] = [];
  let pos = 8 + view.getUint32(4);
  for (let t = 0; t < count; t++) {
    if (tag(pos) !== "MTrk") throw new Error("track chunk expected");
    const stop = pos + 8 + view.getUint32(pos + 4), events: MidiEvent[] = [];
    let p = pos + 8, at = 0, status = 0;
    const readVlq = () => { let v = 0, b: number; do { b = bytes[p++]; v = v * 128 + (b & 0x7f); } while (b & 0x80); return v; };
    while (p < stop) {
      at += readVlq();
      if (bytes[p] & 0x80) status = bytes[p++];
      if (status === 0xff) {
        const type = bytes[p++], n = readVlq(), data = bytes.slice(p, p + n);
        p += n;
        if (type === 0x51) events.push({ at, type: "tempo", usPerQuarter: (data[0] << 16) | (data[1] << 8) | data[2] });
        else if (type === 0x58) events.push({ at, type: "meter", num: data[0], den: 2 ** data[1] });
        else if (type === 0x59) events.push({ at, type: "key", sf: (data[0] << 24) >> 24 });
        else if (type === 0x21) events.push({ at, type: "port", value: data[0] });
        else if (type === 0x06) events.push({ at, type: "marker", text: new TextDecoder().decode(data) });
        else if (type === 0x03) events.push({ at, type: "trackName", text: new TextDecoder().decode(data) });
        else if (type === 0x2f) events.push({ at, type: "end" });
      } else if (status === 0xf0 || status === 0xf7) { const n = readVlq(); p += n; }
      else {
        const kind = status & 0xf0, ch = status & 0x0f;
        if (kind === 0xc0 || kind === 0xd0) { const v = bytes[p++]; if (kind === 0xc0) events.push({ at, type: "program", ch, value: v }); continue; }
        const a = bytes[p++], b = bytes[p++];
        if (kind === 0x90 && b > 0) events.push({ at, type: "on", ch, key: a, vel: b });
        else if (kind === 0x80 || kind === 0x90) events.push({ at, type: "off", ch, key: a });
        else if (kind === 0xb0) events.push({ at, type: "cc", ch, cc: a, value: b });
        else if (kind === 0xe0) events.push({ at, type: "bend", ch, value: (b << 7) | a });
      }
    }
    tracks.push(events);
    pos = stop;
  }
  return { format, ppq, tracks };
}

const usOf = (bpm: number) => Math.round(60e6 / bpm);
/** Il microsecondo per semiminima che dà lo stesso tempo di una rampa lineare in posizione tra due tempi: ln(b/a) / (b - a). */
const meanUs = (a: number, b: number) => (a === b ? usOf(a) : Math.round((60e6 * Math.log(b / a)) / (b - a)));

/** Gli eventi di tempo di un tratto in una scala fissa (tick MIDI), con il tempo di ogni scalino. */
function steps(seg: TempoSeg, n: number): { at: number; usPerQuarter: number }[] {
  const base = toPpq(seg.at), len = toPpq(seg.len), end = seg.rampTo!, out: { at: number; usPerQuarter: number }[] = [];
  const bpmAt = (p: number) => seg.bpm + ((end - seg.bpm) * p) / len;
  const pos = Array.from({ length: n + 1 }, (_, k) => Math.round((k * len) / n)).filter((p, k, all) => !k || p > all[k - 1]);
  pos.forEach((p, k) => {
    const last = k === pos.length - 1;
    out.push({ at: base + p, usPerQuarter: k === 0 ? usOf(seg.bpm) : last ? usOf(end) : meanUs(bpmAt(p), bpmAt(pos[k + 1])) });
  });
  return out;
}

/** Il massimo scarto, in secondi, tra i punti scritti e la rampa continua: misurato anche tra un punto e il successivo. */
export function maxTimingError(seg: TempoSeg, pts: { at: number; usPerQuarter: number }[]): number {
  const plan = { tempo: [seg] }, base = pts[0].at, per = Q / PPQ;
  let cum = 0, worst = 0;
  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k], b = pts[k + 1], span = b.at - a.at, rate = a.usPerQuarter / 1e6 / PPQ;
    for (let j = 1; j <= 16; j++) {
      const p = (span * j) / 16;
      worst = Math.max(worst, Math.abs(cum + p * rate - secondsAt(plan, seg.at + (a.at - base + p) * per)));
    }
    cum += span * rate;
  }
  return worst;
}

/**
 * Una rampa lineare come eventi di tempo a scalini: il primo e l'ultimo sono esatti (tempo di partenza e di arrivo),
 * gli altri portano il tempo che dà lo stesso tempo di quel tratto. I punti si infittiscono finché lo scarto dalla rampa
 * continua sta sotto `maxErrorSeconds`, al più un evento per tick.
 */
export function sampleRamp(seg: TempoSeg, maxErrorSeconds: number): { at: number; usPerQuarter: number }[] {
  if (seg.rampTo === undefined || seg.rampTo === seg.bpm || toPpq(seg.len) < 2) return [{ at: toPpq(seg.at), usPerQuarter: usOf(seg.bpm) }];
  const cap = toPpq(seg.len);
  for (let n = 1; n < cap; n = Math.max(n + 1, Math.ceil(n * 1.25))) {
    const pts = steps(seg, n);
    if (maxTimingError(seg, pts) <= maxErrorSeconds) return pts;
  }
  return steps(seg, cap);
}

/**
 * Gli eventi di tempo del piano su tutta la linea srotolata, spostati del levare iniziale. Ogni passata di una battuta
 * ripetuta ricomincia dal suo tempo scritto: l'evento della passata dopo sostituisce l'arrivo della prima sullo stesso tick.
 * Il primo tempo vale dall'inizio del file, anche sopra il silenzio del levare. Un valore uguale al precedente non si ripete.
 */
export function tempoMapEvents(plan: Pick<PlayPlan, "tempo" | "leadTicks">): Extract<MidiEvent, { type: "tempo" }>[] {
  const shift = toPpq(plan.leadTicks), raw: { at: number; usPerQuarter: number }[] = [];
  for (const seg of plan.tempo) for (const p of sampleRamp(seg, MAX_RAMP_ERROR)) raw.push({ at: p.at + shift, usPerQuarter: p.usPerQuarter });
  if (shift && raw.length) raw.unshift({ at: 0, usPerQuarter: raw[0].usPerQuarter });
  const out: Extract<MidiEvent, { type: "tempo" }>[] = [];
  for (const p of raw) {
    if (out.length && out[out.length - 1].at === p.at) out.pop();
    if (out.length && out[out.length - 1].usPerQuarter === p.usPerQuarter) continue;
    out.push({ at: p.at, type: "tempo", usPerQuarter: p.usPerQuarter });
  }
  return out;
}
