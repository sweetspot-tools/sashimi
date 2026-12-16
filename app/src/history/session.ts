// La cronologia di un documento aperto: le revisioni di questa sessione di lavoro, le proposte ricevute, l'identità della composizione.
// Per ora vive in memoria e si perde con il documento (la memoria su disco è il Task 16); il prototipo regge senza.
import type { Song } from "../model";
import { Thread } from "./comments";
import type { Id } from "./ids";
import { ScorecPackage, buildPackage, fingerprint } from "./package";
import { Proposal, applyAccepted, openProposal } from "./proposals";
import { Author, Revision, RevisionLog } from "./revisions";
import { T } from "./strings";

export class Session {
  readonly log = new RevisionLog();
  proposals: Proposal[] = [];
  /** L'identità della composizione: quella del primo pacchetto accettato, o l'impronta della prima versione quando si invia. */
  identity?: string;
  private startedAt?: number;

  /** Si apre un documento: la prima volta il suo stato è la prima versione. Da qui si conta la durata della sessione. */
  begin(song: Song, author: Author, at: number): void {
    if (!this.log.list().length) this.log.commit(song, "auto", author, at);
    this.startedAt = at;
  }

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
  send(comments: Thread[], author: Author): { pkg: ScorecPackage } | { error: string } {
    const all = this.log.list().reverse(), first = all[0];
    if (!first || all.length < 2) return { error: T.nothingToSend };
    this.identity ??= fingerprint(first.song);
    return { pkg: buildPackage(first.song, all.slice(1), comments, author, this.identity) };
  }

  /** Apre un pacchetto ricevuto sul brano di adesso e lo mette tra le proposte. */
  receive(pkg: ScorecPackage, local: Song): ReturnType<typeof openProposal> | { refused: string } {
    if (this.proposals.some(p => sameRevisions(p.pkg, pkg))) return { refused: T.alreadyOpen };
    if (this.identity === undefined) {
      // nessun file porta ancora un'identità: il primo pacchetto di una composizione con lo stesso titolo e autore la dà
      if (pkg.context.song.title !== local.title || pkg.context.song.artist !== local.artist) return { refused: OTHER };
    }
    const o = openProposal(pkg, local, this.identity ?? pkg.identity);
    if ("refused" in o) return o;
    this.identity ??= pkg.identity;
    this.proposals.push(o.proposal);
    return o;
  }

  /** Applica ciò che si è accettato: una sola revisione, dopo quella di sicurezza. Chi chiama controlla il permesso. */
  apply(p: Proposal, local: Song, author: Author, at: number): ReturnType<typeof applyAccepted> {
    return applyAccepted(p, local, this.log, author, at);
  }

  find(id: Id): Proposal | undefined { return this.proposals.find(p => p.id === id); }
}

const OTHER = "This package belongs to another composition";
const sameRevisions = (a: ScorecPackage, b: ScorecPackage) => a.identity === b.identity && a.revisions.map(r => r.id).join("|") === b.revisions.map(r => r.id).join("|");

let current = new Session();
/** La cronologia del documento aperto. */
export const docHistory = (): Session => current;
/** Un altro documento: si riparte da una cronologia vuota. */
export const resetHistory = (): Session => (current = new Session());
