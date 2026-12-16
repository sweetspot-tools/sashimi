// Le viste della cronologia e delle modifiche ricevute: funzioni pure che dicono che cosa mostrare, senza toccare il DOM.
// Il pannello (`reviewPanel.ts`) le disegna; qui si decide l'ordine, i testi e che cosa resta nascosto (Spec 005, "Revision history").
import type { Thread } from "./comments";
import type { Id } from "./ids";
import { Filter, RevisionKind, RevisionLog } from "./revisions";
import { Proposal, groupsOf, pending } from "./proposals";
import { KnownIdentity, trustOf } from "./trust";
import { T, fmt } from "./strings";

export interface HistoryRow {
  id: Id; kind: RevisionKind; named: boolean; title: string; description: string; star: boolean;
  author: string; date: string; duration?: string; sections: string[]; tracks: string[]; ranges: string[]; summary: string;
}

const date = (at: number) => new Date(at).toISOString().slice(0, 16).replace("T", " ");
const range = ([a, b]: [number, number]) => (a === b ? fmt(T.bar, { n: a + 1 }) : fmt(T.bars, { from: a + 1, to: b + 1 }));

/** Le versioni da mostrare: quelle con nome per prime, poi le altre dalla più recente. Le tecniche non si vedono. */
export function historyView(log: RevisionLog, filter: Filter): HistoryRow[] {
  const rows = log.list(filter).filter(r => r.kind !== "technical").map((r): HistoryRow => ({
    id: r.id, kind: r.kind, named: r.kind === "named", title: r.kind === "named" ? r.title ?? "" : "", description: r.kind === "named" ? r.description ?? "" : "", star: !!r.important,
    author: r.author.name, date: date(r.at), ...(r.sessionMs !== undefined ? { duration: fmt(T.minutes, { n: Math.max(1, Math.round(r.sessionMs / 60_000)) }) } : {}),
    sections: r.sections, tracks: r.tracks.map(i => r.song.tracks[i]?.name ?? String(i + 1)), ranges: r.bars.map(range), summary: r.summary,
  }));
  return [...rows.filter(r => r.named), ...rows.filter(r => !r.named)];
}

export interface ReceivedRow {
  id: string; kind: "proposal" | "package" | "discussion" | "conflict"; proposal: Id; title: string; detail: string;
  trust?: string; decided?: number; total?: number; closed?: boolean;
}

/** Il livello di fiducia a parole, nella lingua di adesso. Chi legge lo vede prima di applicare. */
export function trustText(p: Proposal, known: KnownIdentity[] = [], remote?: string): string {
  const t = trustOf(p.pkg, known, remote), name = p.pkg.author.name;
  if (t.level === "remote-verified") return fmt(T.trustRemote, { name });
  if (t.level === "signed-known") return fmt(T.trustKnown, { name: t.signer ?? name });
  return fmt(p.pkg.signature ? T.trustUnknownSigner : T.trustDeclared, { name });
}

/** Ciò che è arrivato, separato dalla cronologia: ogni pacchetto, le discussioni ancora aperte e ciò che non si può applicare. */
export function receivedView(ps: Proposal[], ctx: { known?: KnownIdentity[]; remote?: string } = {}): ReceivedRow[] {
  const rows: ReceivedRow[] = [];
  for (const p of ps) {
    const all = groupsOf(p), last = p.pkg.revisions[p.pkg.revisions.length - 1];
    rows.push({
      id: p.id, kind: all.length ? "proposal" : "package", proposal: p.id, title: fmt(T.by, { name: p.pkg.author.name }), detail: last?.summary ?? "",
      trust: trustText(p, ctx.known, ctx.remote), decided: all.filter(g => p.decisions.get(g.key) !== "undecided").length, total: all.length, closed: p.closed,
    });
    for (const t of p.pkg.comments) {
      if (t.state === "resolved") continue;
      const first = t.comments[0];
      rows.push({ id: `${p.id}:${t.id}`, kind: "discussion", proposal: p.id, title: fmt(T.by, { name: first?.author.name ?? "" }), detail: first && !first.removed ? first.text : "" });
    }
    for (const [key, why] of p.stale) if (p.decisions.get(key) !== "rejected") rows.push({ id: `${p.id}:${key}`, kind: "conflict", proposal: p.id, title: T.cannotApply, detail: why });
  }
  return rows;
}

/** Il segno discreto: quante proposte aspettano. Non apre nulla da sé. */
export function indicator(ps: Proposal[]): { count: number; text: string } {
  const count = pending(ps);
  return { count, text: count === 0 ? "" : count === 1 ? T.waitingOne : fmt(T.waitingMany, { n: count }) };
}

export interface CommentRow { id: Id; author: string; text: string; replies: number; state: string; resolved: boolean }
const STATE = { open: () => T.threadOpen, resolved: () => T.threadResolved, reopened: () => T.threadReopened };

/** Le discussioni del brano come elenco: chi, che cosa, quante risposte, lo stato. Le operazioni sulle discussioni sono del Task 15. */
export function commentsView(threads: Thread[]): CommentRow[] {
  return threads.map(t => {
    const first = t.comments[0];
    return { id: t.id, author: first?.author.name ?? "", text: first && !first.removed ? first.text : "", replies: Math.max(0, t.comments.length - 1), state: STATE[t.state](), resolved: t.state === "resolved" };
  });
}
