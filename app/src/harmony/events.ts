// Gli eventi che l'analisi armonica legge: una nota scritta per volta, all'altezza che suona, senza ripetizioni espanse.
// Mute, solo, volume e strumento non entrano mai qui (Spec 010, contesto tonale globale).
import { Bar, Q, Song, barTicks, beatTicks, soundingMidi } from "../model";

export interface HEvent {
  /** Altezza che suona, dopo trasposizione, accordatura e capotasto. */
  midi: number;
  pc: number;
  /** Battuta scritta in cui la nota comincia. */
  bar: number;
  /** Tick dall'inizio della battuta. */
  start: number;
  /** Durata in tick, legature comprese: una legatura può portarla oltre la stanghetta. */
  dur: number;
  track: number;
  voice: number;
  /** 1 sul primo tempo, 0.5 sugli altri movimenti, 0.25 fuori dal movimento. */
  weight: number;
  /** La nota più bassa tra quelle che cominciano nello stesso istante. */
  bass: boolean;
  /** Copia di `Bar.ending`: una nota scritta solo in certe volte resta riconoscibile. */
  ending?: number[];
}

export interface CollectOpts {
  /** Battute da..a, estremi inclusi. */
  bars?: [number, number];
  /** Selezione esplicita: restringe. Assente: tutte le tracce a suono intonato. */
  tracks?: number[];
}

/** Il movimento della battuta: il suo denominatore, o tre ottavi nei metri composti (6/8, 9/8, 12/8). */
function pulse(bar: Bar): number {
  const unit = (Q * 4) / bar.ts[1];
  return bar.ts[1] === 8 && bar.ts[0] > 3 && bar.ts[0] % 3 === 0 ? unit * 3 : unit;
}

const weightAt = (t: number, bar: Bar) => (t === 0 ? 1 : t % pulse(bar) === 0 ? 0.5 : 0.25);

type Open = HEvent & { abs: number; end: number }; // `end`: dove finisce il contenuto della voce, perché una legatura prosegue anche da una battuta corta

/**
 * Una nota scritta per volta; i ritornelli non si espandono, così ciò che si ripete conta una volta sola. Una nota legata alla
 * precedente (stessa voce e corda, attacco dove l'altra finisce) la allunga, anche oltre la stanghetta. Le note che cominciano oltre
 * la fine di una battuta sovraccarica non contano come eseguite; una battuta in levare tiene il suo contenuto contro la fine della griglia.
 * Con un intervallo di battute, una legatura il cui capo sta fuori dall'intervallo vale come nota a sé.
 */
export function collectEvents(song: Song, opts: CollectOpts = {}): HEvent[] {
  const from = Math.max(0, opts.bars?.[0] ?? 0), to = Math.min(song.bars.length - 1, opts.bars?.[1] ?? song.bars.length - 1);
  const starts: number[] = [];
  let acc = 0;
  for (const b of song.bars) { starts.push(acc); acc += barTicks(b); }
  const out: Open[] = [];
  song.tracks.forEach((track, ti) => {
    if (track.kind === "drums" || (opts.tracks && !opts.tracks.includes(ti))) return;
    const open = new Map<string, Open>(); // voce:corda -> l'ultimo evento, che una legatura può allungare
    for (let bi = from; bi <= to; bi++) {
      const bar = song.bars[bi], total = barTicks(bar);
      (track.bars[bi] ?? []).forEach((voice, vi) => {
        const content = Math.round(voice.reduce((a, b) => a + beatTicks(b), 0));
        const shift = bar.pickup ? Math.max(0, total - content) : 0; // la griglia comincia prima del contenuto
        const limit = bar.pickup ? content : total;
        const voiceEnd = starts[bi] + Math.min(content, total);
        let t = 0;
        for (const beat of voice) {
          const at = Math.round(t);
          t += beatTicks(beat);
          if (at >= limit) continue;
          const dur = Math.min(Math.round(t) - at, limit - at);
          for (const n of beat.notes) {
            if (n.dead) continue;
            const key = `${vi}:${n.s}`, abs = starts[bi] + at, head = n.tie ? open.get(key) : undefined;
            if (head && (head.abs + head.dur === abs || (at === 0 && head.bar < bi && head.abs + head.dur === head.end))) { head.dur += dur; continue; }
            const midi = soundingMidi(track, n);
            const e: Open = { midi, pc: ((midi % 12) + 12) % 12, bar: bi, start: at, dur, track: ti, voice: vi, weight: weightAt(at + shift, bar), bass: false, abs, end: voiceEnd };
            if (bar.ending) e.ending = [...bar.ending];
            out.push(e);
            open.set(key, e);
          }
        }
      });
    }
  });
  out.sort((a, b) => a.abs - b.abs || a.track - b.track || a.voice - b.voice || a.midi - b.midi);
  const lowest = new Map<number, number>();
  for (const e of out) lowest.set(e.abs, Math.min(lowest.get(e.abs) ?? Infinity, e.midi));
  return out.map(({ abs, end, ...e }) => ({ ...e, bass: e.midi === lowest.get(abs) }));
}
