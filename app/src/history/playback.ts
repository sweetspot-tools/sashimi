// Ascoltare il confronto (Spec 005, "Compare"): prima, dopo, oppure a turno. `playbackPlan` (compare.ts) dice quali battute di quale brano;
// qui ogni tratto diventa un brano piccolo che il lettore suona da solo, uno dopo l'altro. Il lettore è passato da fuori: la prova usa uno finto.
import type { Song } from "../model";

/** Ciò che serve del `Player` di audio.ts: il resto non entra nel confronto. */
export interface PlayerLike {
  play(bar: number, tick: number): unknown;
  stop(): void;
  onStop: () => void;
  onError: (message: string) => void;
}

/**
 * Le battute da `from` a `to` come brano a sé. Il tempo in vigore a `from` passa alla prima battuta, perché il tratto suoni com'è nel brano;
 * ritornelli e finali non si portano, il tratto si ascolta una volta.
 */
export function slice(song: Song, [from, to]: [number, number]): Song {
  let tempo: number | undefined;
  for (let i = from; i >= 0 && tempo === undefined; i--) tempo = song.bars[i]?.tempo;
  const bars = song.bars.slice(from, to + 1).map((b, i) => {
    const { repeatStart: _s, repeatEnd: _e, ending: _g, ...rest } = b;
    return i === 0 && tempo !== undefined ? { ...rest, tempo } : rest;
  });
  return { ...song, bars, tracks: song.tracks.map(t => ({ ...t, bars: t.bars.slice(from, to + 1) })) };
}

/** Suona i tratti del piano in ordine; `done` si chiama una volta, alla fine o quando si ferma. */
export function playComparison(plan: { song: Song; bars: [number, number] }[], make: (song: () => Song) => PlayerLike, done: () => void = () => {}): { stop(): void } {
  let current: PlayerLike | null = null, over = false;
  const finish = () => { if (over) return; over = true; done(); };
  const start = (i: number) => {
    if (i >= plan.length) return finish();
    const piece = slice(plan[i].song, plan[i].bars), p = make(() => piece);
    current = p;
    p.onStop = () => { if (!over && current === p) start(i + 1); };
    p.onError = () => { over = true; done(); };
    void Promise.resolve(p.play(0, 0)).catch(() => { over = true; done(); });
  };
  start(0);
  return { stop() { const p = current; finish(); p?.stop(); } };
}
