// Modalità studio: un anello di battute che si rifà più veloce dopo un certo numero di giri completi.
// Non giudica come si suona: avanza solo contando i giri. Resta su questa macchina, mai nel brano.
import { t } from "./i18n";
import { fill } from "./perfplan";

export interface PracticeConfig {
  /** Velocità iniziale e massima, come moltiplicatori del tempo (0,6 = sessanta per cento). */
  start: number;
  max: number;
  /** Il passo in punti percentuali del tempo di base, oppure in battiti al minuto: se ci sono entrambi vale il secondo. */
  stepPct?: number;
  stepBpm?: number;
  /** Quanti giri completi servono prima di ogni passo. */
  loopsPerStep: number;
  /** Battute di conteggio all'inizio dello studio, e secondi di pausa tra un giro e l'altro. */
  precountBars: number;
  pauseSeconds: number;
}

/** I limiti del cursore della velocità. */
export const MIN_SPEED = 0.25, MAX_SPEED = 1.5;
const DEFAULT_STEP = 0.1, MAX_PRECOUNT = 8, MAX_PAUSE = 60;
const num = (x: unknown, fallback: number) => (typeof x === "number" && Number.isFinite(x) ? x : fallback);
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
/** Sei decimali bastano a un moltiplicatore e tolgono la deriva dei passi ripetuti. */
const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

export class Practice {
  readonly config: PracticeConfig;
  private readonly step: number;
  /** Il livello: velocità = min(massimo, partenza + livello × passo). */
  private level = 0;
  private counted = 0;
  private stopped = false;
  private finished = false;

  constructor(cfg: PracticeConfig, baseBpm: number) {
    const max = clamp(num(cfg.max, 1), MIN_SPEED, MAX_SPEED), start = clamp(num(cfg.start, 0.5), MIN_SPEED, max);
    const bpm = num(cfg.stepBpm, 0), pct = num(cfg.stepPct, 0);
    this.step = bpm > 0 && baseBpm > 0 ? bpm / baseBpm : pct > 0 ? pct / 100 : DEFAULT_STEP;
    this.config = {
      start, max, ...(cfg.stepPct !== undefined ? { stepPct: cfg.stepPct } : {}), ...(cfg.stepBpm !== undefined ? { stepBpm: cfg.stepBpm } : {}),
      loopsPerStep: Math.max(1, Math.floor(num(cfg.loopsPerStep, 1))),
      precountBars: clamp(Math.floor(num(cfg.precountBars, 0)), 0, MAX_PRECOUNT), pauseSeconds: clamp(num(cfg.pauseSeconds, 0), 0, MAX_PAUSE),
    };
  }

  private at(level: number) { return Math.min(this.config.max, round6(this.config.start + level * this.step)); }
  /** La velocità del giro che sta per suonare. */
  get speed() { return this.at(this.level); }
  get max() { return this.config.max; }
  get done() { return this.finished; }
  get paused() { return this.stopped; }
  /** Giri ancora da fare a questa velocità prima del passo successivo. */
  get loopsLeft() { return this.config.loopsPerStep - this.counted; }

  /** Un giro intero è finito. Dà la velocità del giro dopo e se il massimo è stato suonato per tutti i giri richiesti. */
  onLoopComplete(): { speed: number; done: boolean } {
    if (this.stopped) return { speed: this.speed, done: this.finished };
    if (++this.counted < this.config.loopsPerStep) return { speed: this.speed, done: this.finished };
    if (this.speed >= this.config.max) this.finished = true;
    else { this.level++; this.counted = 0; }
    return { speed: this.speed, done: this.finished };
  }

  /** Torna al livello di prima: i giri contati per questo livello si dimenticano. Non scende sotto la partenza. */
  previous(): number {
    if (this.level > 0) { this.level--; this.finished = false; }
    this.counted = 0;
    return this.speed;
  }
  /** In pausa un giro che finisce non conta: i giri già contati restano. */
  pause() { this.stopped = true; }
  resume() { this.stopped = false; }
  reset() { this.level = 0; this.counted = 0; this.stopped = false; this.finished = false; }
}

/** Lo stato a parole, per la riga di stato: non dipende dal colore. */
export function describePractice(p: Practice): string {
  const speed = Math.round(p.speed * 100);
  if (p.done) return fill(t("practice.state.done"), { speed });
  const loops = p.loopsLeft === 1 ? t("practice.loops.one") : fill(t("practice.loops.other"), { n: p.loopsLeft });
  return fill(t(p.paused ? "practice.state.paused" : "practice.state.run"), { speed, loops });
}
