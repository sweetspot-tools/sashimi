// Fiducia in un pacchetto (Spec 005, "Attribution and trust"): tre livelli, mostrati prima dell'applicazione.
// 1. identità verificata da un remoto; 2. pacchetto firmato da un'identità locale che si conosce; 3. autore soltanto dichiarato.
// La validità della firma contro il contenuto la controlla `crates/changes` quando legge il pacchetto: qui si decide solo chi l'ha firmata.
// Le chiavi private non passano di qui: restano nell'archivio sicuro del sistema operativo e non entrano in nessun file di progetto.
import type { ScorecPackage } from "./package";
import { T, fmt } from "./strings";

export type Trust = "remote-verified" | "signed-known" | "declared";
/** Una persona che chi legge ha scelto di conoscere, con le chiavi pubbliche (esadecimale) con cui firma. */
export interface KnownIdentity { name: string; keys: string[] }

export function trustOf(pkg: ScorecPackage, known: KnownIdentity[], remoteIdentity?: string): { level: Trust; label: string; signer?: string } {
  const author = pkg.author, who = author.email ?? author.name;
  // the remote vouches for who delivered the package: if that is the author the package claims, the claim is verified
  if (remoteIdentity !== undefined && remoteIdentity === who) return { level: "remote-verified", label: fmt(T.trustRemote, { name: author.name }) };
  const signed = pkg.signature && known.find(k => k.keys.includes(pkg.signature!.key));
  if (signed) return { level: "signed-known", label: fmt(T.trustKnown, { name: signed.name }), signer: signed.name };
  if (pkg.signature) return { level: "declared", label: fmt(T.trustUnknownSigner, { name: author.name }) };
  return { level: "declared", label: fmt(T.trustDeclared, { name: author.name }) };
}
