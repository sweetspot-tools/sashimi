// Proposte ricevute e revisione parziale (Spec 005, "Incoming proposals").
// Una proposta è un pacchetto aperto per essere deciso: le modifiche si decidono a gruppi (`groupChanges`, quindi le occorrenze di una sezione
// collegata stanno insieme), le accettate si applicano insieme in una sola revisione, le altre restano con la proposta. L'applicazione è
// atomica (`applyChanges`) e viene dopo un'anteprima; se il brano locale non era già la testa, prima si registra come revisione di sicurezza.
// Questo modulo non decide chi può farlo: lo chiede a `authorize` (`integrate-proposal`) chi lo chiama.
import type { Song } from "../model";
import { newId } from "../model";
import { blocks, frozenViolation } from "../sections";
import { ApplyResult, applyChanges } from "./apply";
import { checkThreads } from "./comments";
import { ChangeGroup, groupChanges } from "./diff";
import type { Id } from "./ids";
import { RevisionRef, ScorecPackage, declared, fingerprint } from "./package";
import type { Author, Revision, RevisionLog } from "./revisions";

export type Decision = "accepted" | "rejected" | "undecided";
export interface Proposal {
  id: Id;
  pkg: ScorecPackage;
  /** Per gruppo di modifiche, con la chiave di `groupsOf`. */
  decisions: Map<string, Decision>;
  notes: Map<string, string>;
  closed: boolean;
  /** Chi ha chiuso la proposta senza aver deciso tutto. */
  closedBy?: Author;
  /** Risposte arrivate a una proposta che si è inviata. */
  replies: ScorecPackage[];
  /** I gruppi già applicati al brano. */
  applied: Set<string>;
  /** I gruppi che sul brano locale non si possono applicare, con il motivo: si possono solo rifiutare. */
  stale: Map<string, string>;
  /** L'anteprima vista: brano locale e gruppi accettati di allora. Cambia uno dei due e non vale più. */
  previewed?: string;
  /** La revisione nata dall'ultima applicazione. */
  result?: RevisionRef;
}

/** `applyChanges`, and a section the song has frozen is not changed either: unfreezing is a decision of the person who reviews. */
function applyGuarded(local: Song, changes: ChangeGroup["changes"]): ApplyResult {
  const r = applyChanges(local, changes);
  if (!r.ok) return r;
  const frozen = frozenViolation(local, r.song);
  if (!frozen) return r;
  // the change to blame is the first one that lands in the section that would change
  const at = blocks(r.song).find(b => b.from === frozen.from), inside = new Set(r.song.bars.slice(at?.from ?? frozen.from, (at?.to ?? frozen.from) + 1).map(b => b.id));
  const culprit = changes.find(c => (c.barId !== undefined && inside.has(c.barId)) || inside.has(c.target)) ?? changes[0];
  return { ok: false, reason: "incoherent", change: culprit?.id ?? "", detail: `The section ${frozen.name ? `«${frozen.name}»` : "at bar " + (frozen.from + 1)} is frozen: unfreeze it to accept changes to it` };
}

const groups = new WeakMap<ScorecPackage, ChangeGroup[]>();
/** I gruppi di modifiche della proposta, nello stesso ordine e con le stesse chiavi ogni volta. */
export function groupsOf(p: Proposal): ChangeGroup[] {
  let g = groups.get(p.pkg);
  if (!g) { g = groupChanges(p.pkg.changes); groups.set(p.pkg, g); }
  return g;
}

/** Quanti gruppi che non stanno si cercano uno a uno; oltre, tutto ciò che resta si segna come non riportabile. */
const MAX_SEARCH = 200;

/**
 * Apre un pacchetto ricevuto sul brano locale. Un'altra composizione si rifiuta; una base diversa dalla propria apre il confronto
 * semantico, e ciò che non si lascia riportare sul brano (cancellato, già cambiato) è `unmappable` e si può solo rifiutare.
 */
export function openProposal(pkg: ScorecPackage, local: Song, identity: string): { proposal: Proposal; mode: "direct" | "diverged"; unmappable: string[] } | { refused: string } {
  if (pkg.identity !== identity) return { refused: "This package belongs to another composition" };
  const bad = checkThreads({ threads: pkg.comments });
  if (bad) return { refused: `The comments in the package are not valid: ${bad}` };
  const p: Proposal = { id: newId(), pkg, decisions: new Map(), notes: new Map(), closed: false, replies: [], applied: new Set(), stale: new Map() };
  const all = groupsOf(p);
  for (const g of all) p.decisions.set(g.key, "undecided");
  // the changes that cannot be mapped are found one group at a time, starting from the one the refusal names
  let rest = all, searched = 0;
  while (rest.length) {
    const r = applyGuarded(local, rest.flatMap(g => g.changes));
    if (r.ok) break;
    // each round applies everything that is left: a package that does not fit at all must not keep the window busy for minutes
    if (searched++ >= MAX_SEARCH) { for (const g of rest) p.stale.set(g.key, "Too many changes in this package do not fit this song to look at them one by one."); break; }
    const culprit = rest.find(g => g.changes.some(c => c.id === r.change)) ?? rest[0];
    p.stale.set(culprit.key, r.detail);
    rest = rest.filter(g => g !== culprit);
  }
  // a package of comments only has nothing to decide
  p.closed = all.length === 0;
  return { proposal: p, mode: fingerprint(local) === pkg.context.fingerprint ? "direct" : "diverged", unmappable: [...p.stale.keys()] };
}

/** Decide per gruppo. Finché nulla è applicato si può cambiare idea, anche dopo l'ultima scelta: la proposta si chiude solo a mano. Una proposta chiusa non si decide più; ciò che è già nel brano non si disfa; un gruppo non riportabile si rifiuta soltanto. */
export function decide(p: Proposal, ids: string[], d: Decision, note?: string): void {
  if (p.closed) throw new Error("The proposal is closed");
  const unknown = ids.find(id => !p.decisions.has(id));
  if (unknown !== undefined) throw new Error(`Unknown group ${unknown}`);
  for (const id of ids) {
    if (d === "accepted" && p.stale.has(id)) throw new Error(`The group cannot be applied to this song, it is stale: ${p.stale.get(id)}`);
    if (p.applied.has(id) && d !== "accepted") throw new Error(`The group ${id} is already in the song`);
  }
  for (const id of ids) {
    p.decisions.set(id, d);
    if (note !== undefined) { if (note) p.notes.set(id, note); else p.notes.delete(id); }
  }
}

/** Si chiude la proposta anche con modifiche non decise: restano non applicate. */
export function closeProposal(p: Proposal, by: Author): void {
  p.closed = true;
  p.closedBy = declared(by);
}

const toApply = (p: Proposal): ChangeGroup[] => groupsOf(p).filter(g => p.decisions.get(g.key) === "accepted" && !p.applied.has(g.key));
const previewKey = (p: Proposal, local: Song) => `${fingerprint(local)}|${toApply(p).map(g => g.key).sort().join(",")}`;

/** Vero se l'anteprima vista è quella di ciò che si applicherebbe adesso: stesso brano, stessi gruppi accettati, e c'è qualcosa da applicare. */
export const isPreviewed = (p: Proposal, local: Song): boolean => toApply(p).length > 0 && p.previewed === previewKey(p, local);

/** Che cosa darebbe l'applicazione dei gruppi accettati, senza toccare nulla. L'applicazione la richiede. */
export function previewAccepted(p: Proposal, local: Song): ApplyResult {
  p.previewed = previewKey(p, local);
  return applyGuarded(local, toApply(p).flatMap(g => g.changes));
}

const ref = (r: Revision): RevisionRef => ({ id: r.id, parent: r.parent, at: r.at, author: declared(r.author), summary: r.summary });

/** Perché adesso non si può applicare, o null. Non cambia nulla: l'interfaccia lo chiede prima di toccare il documento. */
export function blockedReason(p: Proposal, local: Song): string | null {
  if (p.closedBy) return "The proposal was closed";
  if (!toApply(p).length) return "Nothing accepted to apply";
  if (p.previewed !== previewKey(p, local)) return "Preview the result before applying it";
  return null;
}

/** Il brano che darebbero i gruppi accettati, senza contare come anteprima vista: serve a chi deve cambiare il documento prima di registrare. */
export const resultOf = (p: Proposal, local: Song): ApplyResult => applyGuarded(local, toApply(p).flatMap(g => g.changes));

/** Tutti i gruppi accettati insieme, in una revisione, o niente: dopo la revisione di sicurezza del brano di adesso se la testa non lo contiene. */
export function applyAccepted(p: Proposal, local: Song, log: RevisionLog, author: Author, at: number): { revision: Revision; proposal: Proposal } | { error: string } {
  const why = blockedReason(p, local);
  if (why) return { error: why };
  const todo = toApply(p), r = resultOf(p, local);
  if (!r.ok) return { error: r.detail };
  const revision = log.guard(local, author, at, () => log.commit(r.song, "auto", author, at));
  if (!revision) return { error: "The accepted changes do not change the song" };
  for (const g of todo) p.applied.add(g.key);
  p.result = ref(revision);
  p.previewed = undefined;
  return { revision, proposal: p };
}

/** La risposta al mittente: le decisioni, le note, quanto è stato applicato e la revisione che ne è nata. Nessun brano. */
export function buildReply(p: Proposal, author: Author): ScorecPackage {
  const { title, artist } = p.pkg.context.song;
  return {
    identity: p.pkg.identity, base: p.pkg.base, revisions: [], changes: [], comments: [], author: declared(author),
    context: { fingerprint: p.pkg.context.fingerprint, song: { title, artist, bars: [], tracks: [] } },
    reply: {
      to: p.id, decisions: Object.fromEntries(p.decisions), notes: Object.fromEntries(p.notes), applied: [...p.applied],
      ...(p.result ? { revision: p.result } : {}),
    },
  };
}

/** Non c'è più nulla da fare: chiusa a mano, oppure tutto deciso e niente di accettato che aspetti di essere applicato. Ripensarci la riapre. */
export const isDone = (p: Proposal): boolean => p.closed || (groupsOf(p).every(g => p.decisions.get(g.key) !== "undecided") && !toApply(p).length);

/** Le proposte che aspettano ancora qualcosa, per l'indicatore discreto. */
export const pending = (ps: Proposal[]): number => ps.filter(p => !isDone(p)).length;
