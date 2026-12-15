import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));

import { Player, performance_ } from "./audio";
import { bt, songOf } from "./fixtures";
import { Song } from "./model";
import { ensureIds } from "./experiments/ids";

/** 12 battute a 120 bpm, due secondi l'una; il ritornello 4..7 suona due volte. */
const make = (): Song => {
  const s = songOf([Array.from({ length: 12 }, () => [[bt(4, "1/0"), bt(4), bt(4), bt(4)]])]);
  ensureIds(s); s.bars[4].repeatStart = true; s.bars[7].repeatEnd = 2; return s;
};
/** il brano con una battuta nuova dopo la battuta 5, dentro il ritornello */
function inserted(s: Song): Song {
  const t = structuredClone(s), b = structuredClone(s.bars[5]);
  b.id = "x-new"; delete b.repeatStart; delete b.repeatEnd;
  t.bars.splice(6, 0, b); t.tracks[0].bars.splice(6, 0, structuredClone(s.tracks[0].bars[5]));
  return t;
}
const scope = { fromBar: 4, toBar: 7 };

let song: Song, p: Player, switched: { g: string; a: string; next: number }[], bars: number[];
const internals = () => p as unknown as { next: number; scheduleBar: (o: { bar: number; start: number }, at: number, from: number) => number };
/** avanza il tempo a piccoli passi, come farebbe il timer della pagina */
const run = async (seconds: number) => { for (let t = 0; t < seconds; t += 0.05) await vi.advanceTimersByTimeAsync(50); };
const start = async (from = 0) => { void p.play(from, 0); await vi.advanceTimersByTimeAsync(5); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("document", { hidden: false });
  song = make(); switched = []; bars = [];
  p = new Player(() => song);
  const real = internals().scheduleBar.bind(p);
  internals().scheduleBar = (o, at, from) => { if (at > 0) bars.push(o.bar); return real(o, at, from); }; // la prima prova a vuoto, prima del via, è a 0
  p.onSwitch = (g, a) => { switched.push({ g, a, next: internals().next }); };
});
afterEach(() => { p.stop(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("queued switching", () => {
  it("a stopped player switches immediately and queues nothing", () => {
    expect(p.queueSwitch("g", "a")).toBe("immediate");
    expect(p.queued).toBeNull();
    expect(switched).toEqual([]); // il chiamante applica da sé il cambio immediato
  });

  it("while playing the switch is queued with its reason and applied at the anchor occurrence", async () => {
    const target = inserted(song);
    p.plan = () => ({ target, scope });
    p.onSwitch = (g, a) => { switched.push({ g, a, next: internals().next }); song = target; }; // il chiamante cambia l'alternativa quando il lettore lo chiede
    await start();
    await run(10.5); // si sta suonando la battuta 5, la 6 non è ancora in programma
    expect(internals().next).toBe(6);
    expect(p.queueSwitch("g", "a")).toBe("queued");
    expect(p.queued).toMatchObject({ groupId: "g", altId: "a" });
    expect(p.queued!.reason).toMatch(/ingresso/i);
    await run(2); // la prima passata del ritornello finisce: nessun cambio
    expect(switched).toEqual([]);
    expect(p.queued).not.toBeNull();
    await run(4); // la seconda passata comincia alle 16 s
    expect(switched).toHaveLength(1);
    expect(switched[0]).toMatchObject({ g: "g", a: "a", next: 8 }); // l'occorrenza 8, non la battuta 4 della prima passata
    expect(p.queued).toBeNull();
  });

  it("a second queueSwitch replaces the first, and nothing changes before the anchor", async () => {
    await start();
    await run(1);
    p.queueSwitch("g", "a");
    p.queueSwitch("g", "b");
    expect(p.queued).toMatchObject({ groupId: "g", altId: "b" });
    expect(switched).toEqual([]);
    await run(3);
    expect(switched.map(s => s.a)).toEqual(["b"]);
  });

  it("playback never restarts: scheduled occurrences continue one after the other across a switch", async () => {
    await start();
    await run(3);
    p.queueSwitch("g", "a");
    await run(14);
    expect(switched).toHaveLength(1);
    const expected = performance_(song).map(o => o.bar);
    expect(bars).toEqual(expected.slice(0, bars.length));
    expect(bars.length).toBeGreaterThan(6);
  });

  it("a structural switch resumes at the same pass of the target without a gap or a repeat", async () => {
    const target = inserted(song), seq = performance_(target);
    p.plan = () => ({ target, scope });
    p.onSwitch = (g, a) => { switched.push({ g, a, next: internals().next }); song = target; };
    await start();
    await run(10.5);
    p.queueSwitch("g", "a");
    await run(8); // oltre l'ingresso alle 16 s
    // fino all'occorrenza 7 il vecchio brano, poi la seconda passata del nuovo, che parte dalla sua occorrenza 9
    expect(bars.slice(0, 8)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(bars[8]).toBe(seq[9].bar);
    expect(bars[9]).toBe(seq[10].bar);
  });

  it("stop applies a queued switch (the spec waits at most until playback stops) and clears the queue", async () => {
    await start();
    await run(1);
    p.queueSwitch("g", "a");
    p.stop();
    expect(p.queued).toBeNull();
    expect(switched.map(s => s.a)).toEqual(["a"]);
    await run(5);
    expect(switched).toHaveLength(1);
  });

  it("restarting playback does not lose the queued switch", async () => {
    await start();
    await run(1);
    p.queueSwitch("g", "a");
    void p.play(2, 0); await vi.advanceTimersByTimeAsync(5);
    await run(3);
    expect(switched.map(s => s.a)).toEqual(["a"]);
    expect(p.queued).toBeNull();
  });

  it("a queued switch fires while a one-bar loop is playing", async () => {
    p.loop = [3, 3];
    await start(3);
    await run(3);
    p.queueSwitch("g", "a");
    await run(6);
    expect(switched.map(x => x.a)).toEqual(["a"]);
    expect(p.queued).toBeNull();
  });

  it("a queued switch fires inside a longer loop, armed during its last bar", async () => {
    p.loop = [3, 5];
    await start(3);
    await run(4.5); // si suona la terza battuta del ciclo, le altre due sono già in programma
    p.queueSwitch("g", "a");
    await run(8);
    expect(switched.map(x => x.a)).toEqual(["a"]);
  });

  it("a refused switch does not move the player: the old sequence goes on", async () => {
    const target = structuredClone(song), nb = structuredClone(song.bars[1]); // una battuta in più davanti all'ambito: i numeri del brano di destinazione scalano
    nb.id = "x-front"; target.bars.splice(1, 0, nb); target.tracks[0].bars.splice(1, 0, structuredClone(song.tracks[0].bars[1]));
    p.plan = () => ({ target, scope });
    p.onSwitch = (g, a) => { switched.push({ g, a, next: internals().next }); return false; }; // la combinazione non è più compatibile
    await start();
    await run(10.5);
    p.queueSwitch("g", "a");
    await run(10);
    expect(switched).toHaveLength(1);
    expect(bars).toEqual(performance_(song).map(o => o.bar).slice(0, bars.length));
  });

  it("anchors read the song the sequence came from, not one edited since", async () => {
    await start();
    await run(1);
    const edited = structuredClone(song); // una battuta nuova in testa, durante la riproduzione
    const b = structuredClone(edited.bars[0]); b.id = "x-head"; edited.bars.unshift(b); edited.tracks[0].bars.unshift(structuredClone(edited.tracks[0].bars[0]));
    song = edited;
    p.queueSwitch("g", "a"); // il brano di destinazione è quello modificato: non coincide con la sequenza che suona
    expect(p.queued!.reason).not.toBe("");
  });
});

describe("ties across a barline", () => {
  type Tail = { seq: unknown[]; queue: { len: number | null; at: number; track: number | null }[] };
  const inner = () => p as unknown as Tail & { scheduleBar: (o: unknown, at: number, from: number) => number };
  /** 4/4, 120 bpm: un movimento di un quarto dura mezzo secondo. La battuta 0 chiude con un re, la 1 apre con `tails` movimenti legati. */
  const tied = (tails: number, ending?: Partial<{ repeatEnd: number; repeatStart: boolean }>): Song => {
    const t = (tie: boolean) => bt(4, "1/5").notes.map(n => ({ ...n, ...(tie ? { tie: true } : {}) }));
    const bar0 = [bt(4, "1/0"), bt(4), bt(4), bt(4, "1/5")];
    const bar1 = [0, 1, 2, 3].map(i => (i < tails ? { ...bt(4), notes: t(true) } : bt(4)));
    const s = songOf([[[bar0], [bar1], [[bt(4, "1/0"), bt(4), bt(4), bt(4)]]]]); ensureIds(s);
    if (ending?.repeatEnd) s.bars[1].repeatEnd = ending.repeatEnd;
    return s;
  };
  const lens = (s: Song, bar: number): number[] => {
    song = s; p = new Player(() => song);
    const q = inner(); q.seq = performance_(s).slice();
    const o = (q.seq as { bar: number }[]).findIndex(x => x.bar === bar);
    q.queue.length = 0;
    q.scheduleBar(q.seq[o], 10, 0);
    return q.queue.filter(x => x.len !== null).map(x => Math.round((x.len as number) * 1000) / 1000);
  };
  it("the note rings through the tied beats at the start of the next bar", () => {
    expect(lens(tied(2), 0)).toEqual([0.5, 1.5]); // il quarto da solo, poi il re che dura 3 quarti
  });
  it("without a tie the note keeps its own length", () => expect(lens(tied(0), 0)).toEqual([0.5, 0.5]));
  it("the tied continuation itself is not struck again", () => expect(lens(tied(2), 1)).toEqual([]));
  it("a tie out of the last bar of a repeat continues into the bar that plays next, not the one that follows on paper", () => {
    const s = tied(2); s.bars[0].repeatStart = true; s.bars[1].repeatEnd = 2;
    s.tracks[0].bars[1][0][3].notes = [{ s: 0, f: 5 }]; // la battuta 1 chiude con un re che si lega a ciò che segue
    s.tracks[0].bars[0][0][0].notes = [{ s: 0, f: 5, tie: true }];
    expect(lens(s, 1).at(-1)).toBe(1); // la battuta 1 suona due volte: dopo la prima c'è la battuta 0 con il legato in apertura
  });
});
