// Corpus di riferimento per la classifica delle scale. Si scrive prima delle soglie: le soglie in thresholds.ts si tarano su questi casi,
// non il contrario (Spec 010, vincoli di pianificazione). Ogni caso dice cosa deve vincere e quali alternative devono restare in lista.
import { Q, Song, emptySong, newTrack, setRepeat } from "../model";
import { HEvent, collectEvents } from "./events";

export interface CorpusCase { name: string; events: HEvent[]; expect: { top: [tonic: number, id: string] | null; alternatives?: [number, string][] } }

/** Un evento a mano: `at` e `len` in quarti dall'inizio del brano; il peso segue la posizione come in `collectEvents`. */
export function ev(midi: number, at: number, len = 1, extra: Partial<HEvent> = {}): HEvent {
  const start = Math.round((at % 4) * Q);
  return { midi, pc: ((midi % 12) + 12) % 12, bar: Math.floor(at / 4), start, dur: Math.round(len * Q), track: 0, voice: 0, weight: start === 0 ? 1 : start % Q === 0 ? 0.5 : 0.25, bass: false, ...extra };
}

/** Un accordo: gli eventi cominciano insieme, il più basso è il basso. */
export function chord(midis: number[], at: number, len = 4, extra: Partial<HEvent> = {}): HEvent[] {
  const low = Math.min(...midis);
  return midis.map(m => ev(m, at, len, { ...extra, bass: m === low }));
}

/** Una linea: le altezze una dopo l'altra, un quarto ciascuna, dal quarto `at`. */
export function line(midis: number[], at = 0, len = 1, extra: Partial<HEvent> = {}): HEvent[] {
  return midis.map((m, i) => ev(m, at + i * len, len, extra));
}

const C = 60, D = 62, E = 64, F = 65, G = 67, A = 69, B = 71;

function songEvents(build: (s: Song) => void): HEvent[] {
  const s = emptySong();
  build(s);
  return collectEvents(s);
}

const note = (s: number, f: number, d: 1 | 2 | 4 | 8 = 4) => ({ d, notes: [{ s, f }] });

const cMajorScale = [...line([C, D, E, F, G, A, B, C + 12], 0), ...chord([48, 52, 55], 8, 4), ...chord([53, 57, 60], 12, 4), ...chord([43, 47, 50], 16, 4), ...chord([48, 52, 55], 20, 4)];

export const CORPUS: CorpusCase[] = [
  { name: "c-major-plain", events: cMajorScale, expect: { top: [0, "major"], alternatives: [[9, "minor-natural"]] } },
  { name: "c-major-vs-a-minor", events: [...chord([45, 48, 52], 0), ...chord([41, 45, 48], 4), ...chord([48, 52, 55], 8), ...chord([43, 47, 50], 12), ...chord([45, 48, 52], 16), ...chord([41, 45, 48], 20), ...chord([43, 47, 50], 24), ...chord([48, 52, 55], 28)], expect: { top: [0, "major"], alternatives: [[9, "minor-natural"]] } },
  { name: "a-minor-natural", events: [...line([A, B, C + 12, D + 12, E + 12, F + 12, G + 12, A + 12], 0), ...chord([45, 48, 52], 8), ...chord([41, 45, 48], 12), ...chord([40, 43, 47], 16), ...chord([45, 48, 52], 20)], expect: { top: [9, "minor-natural"], alternatives: [[0, "major"]] } },
  { name: "d-dorian", events: [...chord([38, 45, 50], 0, 8), ...line([D, E, F, G, A, B, C + 12, D + 12], 0), ...chord([38, 45, 50], 8, 4), ...chord([43, 50, 55], 12, 4), ...chord([38, 45, 50], 16, 8)], expect: { top: [2, "dorian"], alternatives: [[0, "major"]] } },
  { name: "a-minor-pentatonic", events: [...line([45, 48, 50, 52, 55, 52, 50, 48], 0, 1), ...line([45, 48, 50, 52, 55, 52, 50, 45], 8, 1), ...chord([45], 16, 4)], expect: { top: [9, "pentatonic-minor"], alternatives: [[0, "pentatonic-major"]] } },
  { name: "a-blues-flat-five", events: [...line([45, 48, 50, 51, 52, 55, 52, 51, 50, 48], 0, 1), ...line([45, 48, 50, 51, 52, 55, 52, 50, 48, 45], 10, 1)], expect: { top: [9, "blues-minor"] } },
  { name: "chromatic-passing-inside-c-major", events: [...cMajorScale, ...line([61, 63, 66, 68, 70], 0.5, 0.25).map((e, i) => ({ ...e, start: Math.round((i * 4 + 0.5) % 4 * Q) % (4 * Q), bar: i, weight: 0.25 }))], expect: { top: [0, "major"] } },
  { name: "incomplete-chords", events: [...chord([48, 52], 0), ...chord([53, 57], 4), ...chord([43, 47], 8), ...chord([48, 52], 12)], expect: { top: [0, "major"], alternatives: [[9, "minor-natural"]] } },
  { name: "inversions", events: [...chord([52, 55, 60], 0), ...chord([57, 60, 65], 4), ...chord([59, 62, 67], 8), ...chord([48, 52, 55], 12)], expect: { top: [0, "major"] } },
  {
    name: "transposing-part-and-concert-part",
    events: songEvents(s => {
      s.tracks[0].bars[0] = [[note(0, 0, 4), note(0, 2, 4), note(0, 3, 4), note(0, 5, 4)]]; // E F# G A
      s.tracks[0].bars[1] = [[note(1, 0, 4), note(1, 2, 4), note(1, 3, 4), note(1, 5, 4)]];
      const horn = newTrack("electric", "Sax", 8, "#000");
      horn.transpose = -2;
      horn.bars[0] = [[note(0, 2, 4), note(0, 4, 4), note(0, 5, 4), note(0, 7, 4)]];
      horn.bars[1] = [[note(1, 2, 4), note(1, 4, 4), note(1, 5, 4), note(1, 7, 4)]];
      s.tracks.push(horn);
    }),
    expect: { top: [4, "dorian"], alternatives: [[2, "major"]] },
  },
  {
    name: "guitar-drop-d",
    events: songEvents(s => {
      const g = s.tracks[0];
      g.strings = [64, 59, 55, 50, 45, 38];
      g.bars[0] = [[note(5, 0, 4), note(5, 2, 4), note(5, 4, 4), note(5, 5, 4)]]; // D E F# G
      g.bars[1] = [[note(4, 0, 4), note(4, 2, 4), note(4, 4, 4), note(4, 5, 4)]]; // A B C# D
      g.bars[2] = [[{ d: 1, notes: [{ s: 5, f: 0 }, { s: 4, f: 0 }, { s: 3, f: 0 }] }]];
    }),
    expect: { top: [2, "major"], alternatives: [[11, "minor-natural"]] },
  },
  {
    name: "ending-only-f-sharp",
    events: [
      ...line([C, E, G, E], 0), ...line([D, F, A, F], 4), ...line([E, G, B, G], 8), ...line([C, E, G, C + 12], 12),
      ...line([F, A, C + 12, A], 16, 1, { ending: [1] }),
      ...line([F + 1, A, D + 12, A], 20, 1, { ending: [2] }),
      ...chord([48, 52, 55], 24, 4),
    ],
    expect: { top: [0, "major"] },
  },
  {
    name: "c-major-repeat-x4",
    events: songEvents(s => {
      s.tracks[0].bars[0] = [[note(0, 0, 4), note(0, 1, 4), note(0, 3, 4), note(0, 5, 4)]]; // E F G A
      s.tracks[0].bars[1] = [[note(1, 0, 4), note(1, 1, 4), note(1, 3, 4), note(1, 5, 4)]]; // B C D F... on the B string
      s.tracks[0].bars[2] = [[note(2, 0, 4), note(2, 2, 4), note(2, 4, 4), note(2, 5, 4)]];
      setRepeat(s.bars, 0, 2, 4);
    }),
    expect: { top: [0, "major"] },
  },
  { name: "single-note", events: [ev(60, 0, 4)], expect: { top: null } },
  { name: "two-note-vamp", events: [...line([C, G, C, G, C, G, C, G], 0)], expect: { top: null } },
  { name: "chromatic-cluster", events: line([60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71], 0), expect: { top: null } },
  { name: "empty", events: [], expect: { top: null } },
];

/** Un caso per nome: falla il test se il nome non esiste, invece di dare un risultato vuoto che passerebbe per caso. */
export function corpus(name: string): HEvent[] {
  const c = CORPUS.find(x => x.name === name);
  if (!c) throw new Error(`no corpus case ${name}`);
  return c.events;
}
