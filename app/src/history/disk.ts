// Il file è cambiato fuori da Sashimi mentre era aperto (plan 003, finestra "Il file è cambiato"): confrontare e unire.
// Confrontare apre il confronto tra il lavoro aperto e il file. Unire trasforma ciò che è cambiato sul disco, rispetto a quando
// il file fu aperto, in una proposta da rivedere tra le modifiche ricevute: niente si sovrascrive senza una decisione.
import type { Song } from "../model";
import { RevisionLog } from "./revisions";
import { ScorecPackage, buildPackage, fingerprint } from "./package";
import { diffSongs } from "./diff";
import type { Session } from "./session";
import { T } from "./strings";

/** Le modifiche del file sul disco rispetto a `base`, lo stato in cui fu aperto, come un pacchetto di un autore che si chiama come l'origine. */
export function diskProposal(base: Song, disk: Song, at: number, identity?: string): ScorecPackage {
  if (!diffSongs(base, disk).length) throw new Error("The file on disk is the same as the one that was opened");
  const log = new RevisionLog(), author = { name: T.fromDisk };
  log.commit(base, "auto", author, at);
  const r = log.commit(disk, "auto", author, at)!;
  return buildPackage(base, [r], [], author, identity ?? fingerprint(base));
}

/** Mette la proposta del disco tra quelle ricevute del documento. Il file sul disco è questo stesso documento: l'identità è quella del file, o quella della sessione. */
export function receiveDisk(s: Session, base: Song, disk: Song, local: Song, at: number, container?: string | null) {
  let pkg: ScorecPackage;
  try { pkg = diskProposal(base, disk, at, container ?? s.identity); } catch { return { refused: T.nothingToSend }; }
  if (!container) s.identity ??= pkg.identity;
  return s.receive(pkg, local, container);
}
