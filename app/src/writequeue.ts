// Una scrittura sul file alla volta: il salvataggio della musica e la scrittura della cronologia riscrivono lo stesso file e
// ognuna parte dall'impronta lasciata dall'altra. Un lavoro che fallisce non ferma quelli dietro di lui.
let tail: Promise<unknown> = Promise.resolve();

/** Esegue `job` quando quelli già chiesti hanno finito, e rende ciò che rende lui. Chi lo chiama dentro un lavoro in coda aspetterebbe se stesso: non va fatto. */
export function exclusive<T>(job: () => Promise<T>): Promise<T> {
  const run = tail.then(job, job);
  tail = run.catch(() => {});
  return run;
}
