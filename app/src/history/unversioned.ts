// Composizioni senza versioni (Spec 005, "Unversioned compositions"). Commenti e revisione di pacchetti `.scorec` funzionano anche senza una
// cronologia che duri: il confronto usa le impronte del contenuto, l'applicazione scrive prima un recupero protetto e resta annullabile nella
// sessione (lo fa chi chiama con `adopt`), e la discussione conserva una piccola verifica che nessuna pulizia toglie. Si può solo offrire il
// versionamento, mai attivarlo da soli. Nel prototipo nessun brano ha ancora una cronologia che duri (Task 16): ogni composizione è senza versioni.
import { newId } from "../model";
import type { OpaqueBlock } from "../opaque";
import type { Song } from "../model";
import { serializeScore } from "../score";
import { AuditEntry } from "./comments";
import type { ApplyResult } from "./apply";
import { ScorecPackage, fingerprint } from "./package";
import { Proposal, blockedReason, resultOf } from "./proposals";

/** Dove si scrivono i dati di recupero prima che il brano cambi. `protect` rende l'identità del recupero, o lancia se non ha potuto scrivere. */
export interface RecoveryStore { protect(song: Song, reason: string): string }

/**
 * Confronto per identità e impronta, senza revisioni: la stessa impronta della base del pacchetto è la stessa base; altrimenti, se brano e
 * pacchetto condividono una battuta o una traccia sono la stessa composizione andata avanti; se non condividono nulla non c'entrano.
 */
export function compareByFingerprint(local: Song, pkg: ScorecPackage): "same-base" | "diverged" | "unrelated" {
  if (fingerprint(local) === pkg.context.fingerprint) return "same-base";
  const bars = new Set(local.bars.map(b => b.id).filter(Boolean)), tracks = new Set(local.tracks.map(t => t.id).filter(Boolean));
  const shares = pkg.context.song.bars.some(b => b.id && bars.has(b.id)) || pkg.context.song.tracks.some(t => t.id && tracks.has(t.id));
  return shares ? "diverged" : "unrelated";
}

/**
 * Che cosa darebbero i gruppi accettati, dopo aver scritto il recupero protetto del brano di adesso. Se il recupero non si scrive non si applica
 * nulla; se non c'è nulla da applicare, o l'applicazione non regge, non si scrive nemmeno il recupero. Non cambia il brano né la proposta:
 * il documento lo cambia chi chiama, come una modifica annullabile, e dopo registra l'applicazione.
 */
export function applyUnversioned(p: Proposal, local: Song, recovery: RecoveryStore): ApplyResult {
  const why = blockedReason(p, local);
  if (why) return { ok: false, reason: "stale", change: "", detail: why };
  const r = resultOf(p, local);
  if (!r.ok) return r;
  try { recovery.protect(local, "Applying proposed changes"); }
  catch (e) { return { ok: false, reason: "stale", change: "", detail: `The recovery data could not be written, so nothing was applied: ${e instanceof Error ? e.message : String(e)}` }; }
  return r;
}

/** I recuperi della sessione: una copia in memoria che nessuna modifica successiva raggiunge, e la scrittura su disco di chi la offre. */
export class SessionRecovery implements RecoveryStore {
  private kept: { id: string; at: number; reason: string; song: Song }[] = [];
  /** `disk` scrive il recupero fuori dalla memoria, come può; un suo errore non toglie la copia. */
  constructor(private disk?: (text: string, opaque: OpaqueBlock[]) => void, private clock: () => number = Date.now) {}
  protect(song: Song, reason: string): string {
    const id = newId();
    this.kept.push({ id, at: this.clock(), reason, song: structuredClone(song) });
    try { this.disk?.(serializeScore(song), song.opaque ?? []); } catch (e) { console.warn("recupero protetto non scritto su disco", e); }
    return id;
  }
  list(): { id: string; at: number; reason: string; song: Song }[] { return this.kept; }
  clear(): void { this.kept = []; }
  /** I recuperi di un documento tenuto da parte, e il loro rimpiazzo quando si riprende. */
  take(): { id: string; at: number; reason: string; song: Song }[] { return this.kept; }
  put(kept: { id: string; at: number; reason: string; song: Song }[]): void { this.kept = kept; }
}

/** Tutte le voci di verifica della discussione, dalla più vecchia; a pari momento resta l'ordine in cui sono state scritte (l'ordinamento è stabile). Una copia. */
export function discussionAudit(song: Song): AuditEntry[] {
  return (song.comments?.threads ?? []).flatMap(t => t.audit).sort((x, y) => x.at - y.at).map(e => structuredClone(e)); // the sort is stable
}

/**
 * Toglie l'intera discussione, verifica compresa. È distruttiva e la verifica non si recupera: chi chiama spiega la perdita prima di chiedere
 * la conferma esplicita. Rende un brano nuovo; la musica resta com'era.
 */
export function purgeDiscussion(song: Song, confirmation: { understandsAuditLoss: true }): Song {
  if (confirmation?.understandsAuditLoss !== true) throw new Error("Purging a discussion needs the explicit confirmation that its audit is lost");
  if (!song.comments) return song;
  const { comments: _c, ...rest } = song;
  return rest;
}

/** Si può offrire di attivare il versionamento; non lo si attiva mai da qui. Lo si offre finché il file non porta già la sua cronologia. */
export const offersVersioning = (_song: Song, versioned = false): boolean => !versioned;
