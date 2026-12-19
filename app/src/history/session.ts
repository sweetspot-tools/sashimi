// La cronologia di un documento aperto: le revisioni di questa sessione di lavoro, le proposte ricevute, l'identità della composizione.
// Vive in memoria durante il lavoro. Un documento "con cronologia" la porta nel suo file a ogni salvataggio (`persist.ts`); gli altri la perdono alla chiusura.
import type { Song } from "../model";
import { Thread } from "./comments";
import type { Id } from "./ids";
import { ScorecPackage, buildPackage, fingerprint } from "./package";
import { Proposal, applyAccepted, openProposal } from "./proposals";
import { Author, Revision, RevisionLog, StoredRevision } from "./revisions";
import { T } from "./strings";

export class Session {
  readonly log = new RevisionLog();
  proposals: Proposal[] = [];
  /**
   * L'identità della composizione finché il file non ne ha una: quella del primo pacchetto accettato, o l'impronta della prima versione quando si invia.
   * Un file salvato ha la sua (`SourceProfile.identity`, scritta dal contenitore): chi chiama la passa e vale quella.
   */
  identity?: string;
  /** Il file porta la cronologia: lo è se l'aveva quando si è aperto, o se l'utente l'ha attivata. Mai da sé, e per ora non si toglie. */
  versioned = false;
  private startedAt?: number;

  /**
   * Si apre un documento: la prima volta il suo stato è la prima versione. Da qui si conta la durata della sessione.
   * `stored` sono le revisioni lette dal file (anche nessuna, se il file è con cronologia ma vuoto): si rimettono com'erano e il documento è con cronologia.
   */
  begin(song: Song, author: Author, at: number, stored?: StoredRevision[]): void {
    if (stored) { this.log.restore(stored); this.versioned = true; }
    if (!this.log.list().length) this.log.commit(song, "auto", author, at);
    this.startedAt = at;
  }

  /** L'utente chiede di tenere la cronologia nel file: da ora ogni salvataggio la scrive. */
  enableVersioning(): void { this.versioned = true; }

  /** Si chiude bene: se il brano è cambiato nasce una revisione automatica con la durata. Una sessione ne fa al più una. */
  close(song: Song, author: Author, at: number): Revision | null {
    const from = this.startedAt;
    if (from === undefined) return null;
    this.startedAt = undefined;
    return this.log.commit(song, "auto", author, at, at - from);
  }

  /** Un punto fermo senza chiudere: lo stato di adesso diventa una revisione automatica, e il tempo della sessione riparte da qui. */
  checkpoint(song: Song, author: Author, at: number): Revision | null {
    const r = this.log.commit(song, "auto", author, at, at - (this.startedAt ?? at));
    if (r) this.startedAt = at;
    return r;
  }

  /** Una pietra miliare con nome sullo stato di adesso. */
  name(song: Song, title: string, author: Author, at: number, opts: { description?: string; important?: boolean } = {}): Revision {
    const r = this.log.commit(song, "named", author, at)!;
    this.log.rename(r.id, title, opts.description);
    if (opts.important) this.log.markImportant(r.id, true);
    return this.log.list().find(x => x.id === r.id)!;
  }

  /** Tutto ciò che è stato fatto dopo la prima versione, come un solo pacchetto. */
  send(comments: Thread[], author: Author, container?: string | null): { pkg: ScorecPackage } | { error: string } {
    const all = this.log.list().reverse(), first = all[0];
    if (!first || all.length < 2) return { error: T.nothingToSend };
    if (!container) this.identity ??= fingerprint(first.song);
    return { pkg: buildPackage(first.song, all.slice(1), comments, author, container ?? this.identity) };
  }

  /**
   * Apre un pacchetto ricevuto sul brano di adesso e lo mette tra le proposte. Con l'identità del file (`container`) un pacchetto è dello stesso brano
   * solo se la porta, o se è quella che la sessione aveva adottato prima che il file ne avesse una; senza, si va per titolo e autore la prima volta.
   */
  receive(pkg: ScorecPackage, local: Song, container?: string | null): ReturnType<typeof openProposal> | { refused: string } {
    if (this.proposals.some(p => sameRevisions(p.pkg, pkg))) return { refused: T.alreadyOpen };
    if (container) { if (pkg.identity !== container && pkg.identity !== this.identity) return { refused: T.otherComposition }; }
    else if (this.identity === undefined && (pkg.context.song.title !== local.title || pkg.context.song.artist !== local.artist)) return { refused: T.otherComposition };
    const o = openProposal(pkg, local, container ? pkg.identity : this.identity ?? pkg.identity);
    if ("refused" in o) return o;
    if (!container) this.identity ??= pkg.identity;
    this.proposals.push(o.proposal);
    return o;
  }

  /** Applica ciò che si è accettato: una sola revisione, dopo quella di sicurezza. Chi chiama controlla il permesso. */
  apply(p: Proposal, local: Song, author: Author, at: number): ReturnType<typeof applyAccepted> {
    return applyAccepted(p, local, this.log, author, at);
  }

  find(id: Id): Proposal | undefined { return this.proposals.find(p => p.id === id); }
}

const sameRevisions = (a: ScorecPackage, b: ScorecPackage) => a.identity === b.identity && a.revisions.map(r => r.id).join("|") === b.revisions.map(r => r.id).join("|");

let current = new Session();
/** La cronologia del documento aperto. */
export const docHistory = (): Session => current;
/** Un altro documento: si riparte da una cronologia vuota. */
export const resetHistory = (): Session => (current = new Session());
/** Mette al posto della cronologia di adesso quella di un documento tenuto da parte. */
export const putHistory = (s: Session): void => { current = s; };
