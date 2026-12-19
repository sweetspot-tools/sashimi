// La modalità studio sul lettore: un anello di battute che accelera da solo. Lo stato sta in questa sessione e le scelte su questa macchina.
import { player } from "./player";
import { Practice, type PracticeConfig, describePractice } from "./practice";

const KEY = "sashimi.practice";
export const DEFAULT_CONFIG: PracticeConfig = { start: 0.6, max: 1, stepPct: 10, loopsPerStep: 2, precountBars: 0, pauseSeconds: 0 };

/** Le ultime scelte fatte nel pannello: solo i numeri, mai i risultati. Un valore rotto torna a quello di partenza. */
export function loadConfig(): PracticeConfig {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<PracticeConfig> | null;
    if (!raw) return { ...DEFAULT_CONFIG };
    const n = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) ? x : d);
    return {
      start: n(raw.start, DEFAULT_CONFIG.start), max: n(raw.max, DEFAULT_CONFIG.max), loopsPerStep: n(raw.loopsPerStep, DEFAULT_CONFIG.loopsPerStep),
      precountBars: n(raw.precountBars, DEFAULT_CONFIG.precountBars), pauseSeconds: n(raw.pauseSeconds, DEFAULT_CONFIG.pauseSeconds),
      ...(typeof raw.stepBpm === "number" && Number.isFinite(raw.stepBpm) ? { stepBpm: raw.stepBpm } : typeof raw.stepPct === "number" && Number.isFinite(raw.stepPct) ? { stepPct: raw.stepPct } : { stepPct: DEFAULT_CONFIG.stepPct }),
    };
  } catch { return { ...DEFAULT_CONFIG }; }
}
export function saveConfig(cfg: PracticeConfig) {
  try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch { /* spazio finito o archivio chiuso: la scelta resta solo per questa volta */ }
}

/** Chi disegna: la velocità cambia da sola, e il testo di stato va rifatto. */
export const hooks = { speed: (_speed: number) => {}, change: () => {} };

let active: { p: Practice; speed: number; precount: number } | null = null;
export const practiceNow = (): Practice | null => active?.p ?? null;
export const practiceStatus = () => (active ? describePractice(active.p) : "");

function leave() {
  if (!active) return;
  const { speed, precount } = active;
  active = null;
  player.onLoop = () => 0;
  player.speed = speed; player.precount = precount;
  hooks.speed(speed); hooks.change();
}

/** Comincia a studiare il tratto `loop` (battute, estremi compresi). Chi ha già uno studio in corso lo lascia prima. */
export function startPractice(cfg: PracticeConfig, loop: [number, number], baseBpm: number): Practice {
  if (active) leave();
  const p = new Practice(cfg, baseBpm);
  active = { p, speed: player.speed, precount: player.precount };
  player.loop = [loop[0], loop[1]];
  player.speed = p.speed; player.precount = p.config.precountBars;
  player.onLoop = () => {
    const r = p.onLoopComplete();
    if (r.done) { player.loop = null; return 0; }
    player.speed = r.speed; hooks.speed(r.speed); hooks.change();
    return p.config.pauseSeconds;
  };
  hooks.speed(p.speed); hooks.change();
  return p;
}

/** Il livello di prima, subito: vale dal giro che si programma dopo. */
export function previousLevel() {
  if (!active) return;
  const speed = active.p.previous();
  player.speed = speed; hooks.speed(speed); hooks.change();
}

/** Pausa e ripresa: la musica si ferma dove è, i giri già contati restano. */
export function togglePracticePause(): void {
  if (!active) return;
  if (active.p.paused) { active.p.resume(); void player.resume().then(() => hooks.change()); }
  else { active.p.pause(); player.pause(); }
  hooks.change();
}

/** Lo studio finisce: la velocità e il conteggio di prima tornano, il loop resta com'è. */
export function endPractice() { leave(); }

/** Il lettore si è fermato: se non è una pausa, lo studio è finito (a fine corsa o perché l'utente ha fermato). */
export function afterStop() {
  if (!player.paused) leave();
}
