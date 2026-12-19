// Il pannello della scheda Revisione: Cronologia, Modifiche ricevute, Commenti. È il prototipo dell'architettura dell'informazione
// (Spec 005, "Remaining design work"): la disposizione si fissa dopo averlo provato con una persona che non conosce Git.
// Qui si disegna e si ascoltano i clic; che cosa mostrare lo decide `panels.ts`, che cosa succede ai dati `proposals.ts`, `revert.ts` e `session.ts`.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { confirmDialog, form, h, message } from "../dialogs";
import type { Song } from "../model";
import { restore } from "../snapshot";
import { whileSame } from "./whilesame";
import * as S from "../state";
import { prefs, st } from "../state";
import { openCompare } from "./compareView";
import { applyChanges } from "./apply";
import { receiveDisk } from "./disk";
import { auditView, commentsView, historyView, indicator, receivedView } from "./panels";
import { addComment, editOwn, purgeAll, removeOwn, replyIn, setThreadState } from "./commentOps";
import { ScorecPackage, fingerprint } from "./package";
import { Proposal, buildReply, closeProposal, decide, groupsOf, isPreviewed, previewAccepted } from "./proposals";
import { appRecovery } from "./appRecovery";
import { applyUnversioned, discussionAudit, offersVersioning } from "./unversioned";
import { persistWhenIdle } from "./keep";
import { Filter, summarize } from "./revisions";
import { RevertPlan, commitRevert, planRevert } from "./revert";
import { docHistory } from "./session";
import { T, fmt } from "./strings";

type Sub = "history" | "received" | "comments";
const ui = { sub: "history" as Sub, author: "", track: "", section: "", since: "" };
const redraw = () => S.refresh();
/** L'identità che il contenitore ha scritto nel file aperto, se è stato salvato come `.score`: è quella della composizione. */
const fileIdentity = (): string | null => st.file?.source?.identity ?? null;
const now = () => Date.now();

/** Il filtro che i controlli descrivono. */
function filter(): Filter {
  const f: Filter = {};
  if (ui.author) f.author = ui.author;
  if (ui.track !== "") f.track = +ui.track;
  if (ui.section) f.section = ui.section;
  const from = Date.parse(ui.since);
  if (!Number.isNaN(from)) f.from = from;
  return f;
}

const options = (list: [string, string][], value: string) => list.map(([v, l]) => `<option value="${h(v)}"${v === value ? " selected" : ""}>${h(l)}</option>`).join("");

/** Adesso: le modifiche non ancora fissate in una versione, in un solo gruppo. */
function nowHtml(): string {
  const n = st.undo.length, bars = st.undo.map(u => u.cur.bar + 1);
  const range = n ? (Math.min(...bars) === Math.max(...bars) ? `battuta ${bars[0]}` : `battute ${Math.min(...bars)}-${Math.max(...bars)}`) : "";
  const list = n ? `<details class="rv-more"><summary>Mostra le modifiche</summary><ol class="hist">${st.undo.slice(-30).reverse().map(u => `<li>${h(u.label)}<small>batt. ${u.cur.bar + 1}</small></li>`).join("")}</ol></details>` : "";
  return `<section class="card rv-now"><h3>Adesso</h3><p class="where">${n ? `${n} ${n === 1 ? "modifica" : "modifiche"} non fissate · ${range}` : "Nessuna modifica dall'ultima versione."}</p>${list}
    <div class="rv-actions"><button type="button" data-rv="name" title="${h(T.nameVersion)}">Fissa come versione…</button><button type="button" data-compare title="Confronta con l'ultimo salvataggio">Confronta</button></div></section>`;
}

function historyHtml(): string {
  const dh = docHistory(), all = dh.log.list(), head = all[0];
  const order = new Map(all.map((r, i) => [r.id, i] as const));
  const rows = historyView(dh.log, filter()).sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  const authors = [...new Set(all.map(r => r.author.name))], sections = [...new Set(all.flatMap(r => r.sections))];
  const tracks = head ? head.song.tracks.map((t, i) => [String(i), t.name] as [string, string]) : [];
  const active = !!(ui.author || ui.track !== "" || ui.section || ui.since);
  const bar = `<details class="rv-more"${active ? " open" : ""}><summary>Filtri${active ? " (attivi)" : ""}</summary><div class="rv-filters">
    <label><span class="sr">${h(T.anyone)}</span><select data-rv-filter="author">${options([["", T.anyone], ...authors.map(a => [a, a] as [string, string])], ui.author)}</select></label>
    <label><span class="sr">${h(T.anyTrack)}</span><select data-rv-filter="track">${options([["", T.anyTrack], ...tracks], ui.track)}</select></label>
    <label><span class="sr">${h(T.anySection)}</span><select data-rv-filter="section">${options([["", T.anySection], ...sections.map(s => [s, s] as [string, string])], ui.section)}</select></label>
    <label>${h(T.since)} <input type="date" data-rv-filter="since" value="${h(ui.since)}"></label></div></details>`;
  const list = rows.length ? `<ol class="rv-list">${rows.map(r => `<li class="rv-row${r.named ? " named" : " auto"}" data-rev="${h(r.id)}">
    <div class="rv-head">${r.star ? `<span class="rv-star" role="img" aria-label="${h(T.important)}">★</span> ` : ""}<b>${h(r.title || r.summary)}</b></div>
    <small>${h(r.author)} · ${h(r.date)}${r.duration ? ` · ${h(r.duration)}` : ""}</small>
    ${r.title ? `<small>${h(r.summary)}</small>` : ""}${r.description ? `<p>${h(r.description)}</p>` : ""}
    <div class="rv-actions"><button type="button" data-rv="compare-rev" data-id="${h(r.id)}">${h(T.compare)}</button><button type="button" data-rv="return" data-id="${h(r.id)}" title="${h(T.returnToVersion)}">Torna qui</button></div></li>`).join("")}</ol>` : `<p>${h(T.noVersions)}</p>`;
  return `${nowHtml()}<section class="card"><h3>Versioni</h3>${bar}${list}<div class="rv-actions"><button type="button" data-rv="send">${h(T.sendChanges)}</button></div>${keepHtml()}</section>`;
}

/** Sotto le versioni: o si dice che la cronologia è nel file, o si offre di tenerla lì. Non si attiva mai da sola. */
function keepHtml(): string {
  const dh = docHistory();
  if (dh.versioned) return `<p class="note">${h(T.historyKept)}</p>`;
  return `<p class="note">${h(T.unversioned)}</p>${offersVersioning(st.song, dh.versioned) ? `<div class="rv-actions"><button type="button" data-rv="versioning-on">${h(T.keepHistory)}</button></div>` : ""}`;
}

/** La cronologia si scrive nel file senza aspettare il salvataggio; se non riesce lo si dice, la cronologia resta in memoria e il prossimo salvataggio ci riprova. */
async function writeHistory(): Promise<void> {
  try { await persistWhenIdle(); } catch (e) { message(T.history, fmt(T.historyNotWritten, { why: String(e) })); }
}

function keepHistory() {
  confirmDialog(T.keepHistory, T.keepHistoryExplain, T.keepHistoryOk, () => {
    docHistory().enableVersioning();
    st.hint = T.historyKept;
    redraw();
    void writeHistory();
  });
}

const where = (g: { section?: string; track?: number; bars: [number, number] }, song: Song) =>
  [g.section, g.track !== undefined ? song.tracks[g.track]?.name : undefined, g.bars[0] >= 0 ? (g.bars[0] === g.bars[1] ? fmt(T.bar, { n: g.bars[0] + 1 }) : fmt(T.bars, { from: g.bars[0] + 1, to: g.bars[1] + 1 })) : undefined].filter(Boolean).join(" · ");

function cardHtml(p: Proposal, row: ReturnType<typeof receivedView>[number], rest: ReturnType<typeof receivedView>, local: Song): string {
  const state = (key: string) => (p.applied.has(key) ? T.applied : p.decisions.get(key) === "accepted" ? T.accepted : p.decisions.get(key) === "rejected" ? T.rejected : T.undecided);
  const groups = groupsOf(p).map(g => {
    const stale = p.stale.get(g.key), done = p.applied.has(g.key), d = p.decisions.get(g.key);
    const btn = (to: "accepted" | "rejected", label: string, off: boolean) => `<button type="button" data-rv="decide" data-p="${h(p.id)}" data-g="${h(g.key)}" data-d="${to}" aria-pressed="${d === to}"${off ? " disabled" : ""}>${h(label)}</button>`;
    return `<li data-g="${h(g.key)}"><span>${h(summarize(g.changes, local))}</span><small>${h(where(g, local))}</small><b class="rv-state">${h(state(g.key))}</b>${stale ? `<small class="rv-stale">${h(T.cannotApply)}: ${h(stale)}</small>` : ""}
      <span class="rv-actions">${btn("accepted", T.accept, p.closed || !!stale || done)}${btn("rejected", T.reject, p.closed || done)}</span></li>`;
  }).join("");
  const extra = rest.filter(r => r.proposal === p.id && (r.kind === "discussion" || r.kind === "conflict"));
  const actions = `<div class="rv-actions"><button type="button" data-rv="compare" data-p="${h(p.id)}">${h(T.compare)}</button>
    <button type="button" data-rv="apply" data-p="${h(p.id)}"${isPreviewed(p, local) && !p.closedBy ? "" : " disabled"}>${h(T.applyAccepted)}</button>
    <button type="button" data-rv="reply" data-p="${h(p.id)}">${h(T.reply)}</button>
    <button type="button" data-rv="close" data-p="${h(p.id)}"${p.closed ? " disabled" : ""}>${h(T.close)}</button></div>`;
  return `<section class="rv-card" data-p="${h(p.id)}"><h4>${h(row.title)}${row.detail ? ` <small>${h(row.detail)}</small>` : ""}</h4>
    <p class="rv-trust" data-trust>${h(row.trust ?? "")}</p><p class="rv-count">${row.decided}/${row.total}${row.closed ? ` · ${h(T.closed)}` : ""}</p>
    ${groups ? `<ul class="rv-groups">${groups}</ul>` : ""}${extra.length ? `<h5>${h(T.discussions)}</h5><ul class="rv-extra">${extra.map(r => `<li data-kind="${r.kind}"><b>${h(r.title)}</b> ${h(r.detail)}</li>`).join("")}</ul>` : ""}${actions}</section>`;
}

function receivedHtml(): string {
  const dh = docHistory(), rows = receivedView(dh.proposals), local = S.originalNow();
  const cards = rows.filter(r => r.kind === "proposal" || r.kind === "package").map(r => cardHtml(dh.find(r.proposal)!, r, rows, local)).join("");
  return `<div class="rv-actions"><button type="button" data-rv="open-package">${h(T.openPackage)}</button></div>${cards || `<p>${h(T.noProposals)}</p>`}`;
}

const day = (at: number) => new Date(at).toISOString().slice(0, 10);

function commentsHtml(): string {
  const threads = st.song.comments?.threads ?? [], rows = commentsView(threads, prefs.author);
  const btn = (rv: string, label: string, data: Record<string, string> = {}) => `<button type="button" data-rv="${rv}"${Object.entries(data).map(([k, v]) => ` data-${k}="${h(v)}"`).join("")}>${h(label)}</button>`;
  const item = (t: string, i: (typeof rows)[number]["items"][number]) => `<li data-c="${h(i.id)}"><b>${h(i.author)}</b> ${i.removed ? `<i>${h(T.removedComment)}</i>` : h(i.text)} <small>${h(day(i.at))}</small>${i.own && !i.removed ? `<span class="rv-actions">${btn("c-edit", T.edit, { t, id: i.id })}${btn("c-remove", T.remove, { t, id: i.id })}</span>` : ""}</li>`;
  const list = rows.length ? `<ul class="rv-comments">${rows.map(r => `<li class="rv-thread" data-state="${r.resolved ? "resolved" : "open"}" data-t="${h(r.id)}"><small class="rv-state">${h(r.state)}</small>
    <ul>${r.items.map(i => item(r.id, i)).join("")}</ul>
    <div class="rv-actions">${btn("c-reply", T.reply, { t: r.id })}${btn("c-state", r.resolved ? T.reopen : T.resolve, { t: r.id, to: r.resolved ? "reopened" : "resolved" })}</div></li>`).join("")}</ul>` : `<p>${h(T.noComments)}</p>`;
  const record = auditView(discussionAudit(st.song));
  const audit = record.length ? `<details class="rv-audit"><summary>${h(T.discussionRecord)}</summary><ol>${record.map(a => `<li><small>${h(a.date)}</small> <b>${h(a.author)}</b> ${h(a.what)}</li>`).join("")}</ol></details>` : "";
  return `<div class="rv-actions">${btn("c-add", T.addComment)}</div>${list}${audit}${threads.length ? `<div class="rv-actions">${btn("c-purge", T.deleteDiscussion)}</div>` : ""}`;
}

/** Il corpo della scheda Revisione, dopo le informazioni sul file. */
export function reviewHtml(): string {
  const ind = indicator(docHistory().proposals);
  const tab = (k: Sub, label: string, badge = "", full = label) => `<button type="button" role="tab" data-rv="sub" data-sub="${k}" aria-selected="${ui.sub === k}" title="${h(full)}">${h(label)}${badge}</button>`;
  const badge = ind.count ? ` <span class="rv-badge" title="${h(ind.text)}">${ind.count}</span>` : "";
  const body = ui.sub === "history" ? historyHtml() : ui.sub === "received" ? receivedHtml() : commentsHtml();
  return `<div class="rv"><div class="rv-tabs" role="tablist">${tab("history", T.history)}${tab("received", "Ricevute", badge, T.changesReceived)}${tab("comments", T.comments)}</div>${ind.count && ui.sub !== "received" ? `<p class="rv-wait">${h(ind.text)}</p>` : ""}${body}</div>`;
}

/**
 * Il documento di lavoro diventa `song`, come una modifica che si può annullare. Con un'alternativa attiva si rifiuta: le modifiche valgono per l'originale.
 * Vero solo se il documento è proprio quello: se l'editor ha cambiato qualcosa per conto suo la modifica si toglie. Il log si scrive dopo, mai prima.
 */
export function adopt(song: Song, label: string): boolean {
  if (S.ex.exp.groups.some(g => g.active !== "original")) { message(T.applyAccepted, T.closeAlternative); return false; }
  const before = st.undo.length;
  S.edit(label, () => { st.song = restore(song, st.song); });
  if (fingerprint(S.originalNow()) === fingerprint(song)) return true;
  rollback(before);
  return false;
}

/** Toglie ciò che `adopt` ha messo tra le modifiche annullabili, e solo quello: se non ne ha messe, non tocca le altre. */
const rollback = (before: number) => { if (st.undo.length > before) S.undo(); };

async function savePackage(pkg: ScorecPackage, suggested: string): Promise<boolean> {
  if (!isTauri()) { message(T.sendChanges, T.appOnly); return false; }
  try {
    const path = await invoke<string | null>("choose_package_to_save", { suggested });
    if (!path) return false;
    await invoke("write_package", { path, package: pkg });
    return true;
  } catch (e) { message(T.sendChanges, fmt(T.refused, { why: String(e) })); return false; }
}

/** Mette un pacchetto ricevuto tra le modifiche ricevute. Il motivo di un rifiuto si dice a parole. */
export function receivePackage(pkg: ScorecPackage) {
  const o = docHistory().receive(pkg, S.originalNow(), fileIdentity());
  if ("refused" in o) message(T.changesReceived, fmt(T.refused, { why: o.refused }));
  else ui.sub = "received";
  redraw();
  return o;
}

/** Il file sul disco, cambiato fuori da Sashimi, come proposta da rivedere sopra il lavoro aperto. Si parte dallo stato in cui il file fu aperto. */
export function receiveFromDisk(disk: Song): void {
  const o = receiveDisk(docHistory(), st.saved ?? S.originalNow(), disk, S.originalNow(), now(), fileIdentity());
  if ("refused" in o) message(T.changesReceived, fmt(T.refused, { why: o.refused }));
  else { ui.sub = "received"; prefs.tab = "review"; prefs.sidebarOpen = true; S.savePrefs(); }
  redraw();
}

async function openPackage() {
  if (!isTauri()) return void message(T.changesReceived, T.appOnly);
  try {
    // mentre si sceglie il file si può cambiare scheda: il pacchetto va al documento che l'ha chiesto, non a quello che c'è davanti al ritorno
    const got = await whileSame(async () => {
      const path = await invoke<string | null>("choose_package_to_open");
      return path ? await invoke<ScorecPackage>("read_package", { path }) : null;
    }, docHistory);
    if (!got.ok) return void message(T.changesReceived, T.tabChanged);
    if (got.value) receivePackage(got.value);
  } catch (e) { message(T.changesReceived, fmt(T.refused, { why: String(e) })); }
}

/** Tutto ciò che si è fatto dopo la prima versione, come un pacchetto da mandare. */
export function sendPackage(): { pkg: ScorecPackage } | { error: string } {
  const dh = docHistory();
  dh.checkpoint(S.originalNow(), prefs.author, now());
  return dh.send(st.song.comments?.threads ?? [], prefs.author, fileIdentity());
}

/** Che cosa darebbe tutto ciò che si può applicare, per chi non ha ancora accettato nulla: serve solo a guardare. */
function previewOf(p: Proposal, local: Song): Song | null {
  const r = applyChanges(local, groupsOf(p).filter(g => !p.stale.has(g.key) && !p.applied.has(g.key)).flatMap(g => g.changes));
  return r.ok ? r.song : null;
}

/** Un'operazione sui commenti: se il documento la rifiuta lo si dice e non cambia nulla. */
function doComment(run: () => unknown): void {
  try { run(); } catch (e) { message(T.comments, e instanceof Error ? e.message : String(e)); }
  redraw();
}
/** Chiede un testo e lo dà a `run`; un testo che il documento rifiuta (vuoto, di un altro autore) si dice e basta. */
function askText(title: string, value: string, run: (text: string) => unknown): void {
  form(title, [{ id: "text", label: T.commentText, value }], v => doComment(() => run(v.text)), title);
}

function nameVersion() {
  form(T.nameVersion, [{ id: "title", label: T.versionName, value: "" }, { id: "important", label: T.important, value: "no", options: [["no", "—"], ["yes", "★"]] }], v => {
    const title = v.title.trim();
    if (!title) return;
    docHistory().name(S.originalNow(), title, prefs.author, now(), { important: v.important === "yes" });
    st.hint = T.versionNamed;
    redraw();
    if (docHistory().versioned) void writeHistory();
  }, T.nameVersion);
}

/** Tornare a una versione: prima il documento, poi la revisione, così un rifiuto dell'editor non lascia una revisione che il documento non ha. */
export function performReturn(plan: RevertPlan & { ok: true }): boolean {
  const before = st.undo.length;
  if (!adopt(plan.song, T.undoLabelReturn)) return false;
  try { commitRevert(docHistory().log, plan, prefs.author, now()); return true; }
  catch (e) { rollback(before); message(T.returnToVersion, String(e)); return false; }
}

function returnTo(id: string) {
  const dh = docHistory(), rev = dh.log.list().find(r => r.id === id), local = S.originalNow();
  if (!rev) return;
  const plan = planRevert(local, rev.song, { kind: "composition" });
  if (!plan.ok) return void message(T.returnToVersion, plan.reason);
  const text = `${summarize(plan.changes, local)}.${plan.added.length ? ` ${fmt(T.alsoNeeded, { n: plan.added.length })}` : ""}`;
  confirmDialog(T.returnToVersion, text, T.returnToVersion, () => { performReturn(plan); redraw(); });
}

function compareGroups(p: Proposal) {
  const local = S.originalNow();
  if (!groupsOf(p).some(g => p.decisions.get(g.key) === "accepted" && !p.applied.has(g.key))) {
    // nothing accepted yet: look at everything that could be applied, without marking it as the result to apply
    const all = previewOf(p, local);
    return all ? openCompare(local, all, [T.before, T.after]) : void message(T.compare, T.nothingAccepted);
  }
  const r = previewAccepted(p, local);
  if (!r.ok) message(T.compare, fmt(T.refused, { why: r.detail }));
  else openCompare(local, r.song, [T.before, T.after]);
  redraw();
}

/** Applica ciò che si è accettato: prima il documento, poi la revisione. Chi chiama controlla il permesso quando ci sarà un ruolo. */
export function applyProposal(p: Proposal): boolean {
  const local = S.originalNow();
  const res = applyUnversioned(p, local, appRecovery);
  if (!res.ok) { message(T.applyAccepted, res.detail); return false; }
  const before = st.undo.length;
  if (!adopt(res.song, T.undoLabelApply)) { message(T.applyAccepted, T.applyNothing); return false; }
  const r = docHistory().apply(p, local, prefs.author, now());
  if ("error" in r) { rollback(before); message(T.applyAccepted, r.error); return false; }
  return true;
}

/** Un clic nel pannello. Vero se era suo. */
export function reviewClick(e: Event): boolean {
  const el = (e.target as Element).closest<HTMLElement>("[data-rv]");
  if (!el || (el as HTMLButtonElement).disabled) return !!el;
  const p = el.dataset.p ? docHistory().find(el.dataset.p) : undefined, id = el.dataset.id ?? "";
  switch (el.dataset.rv) {
    case "sub": ui.sub = el.dataset.sub as Sub; return redraw(), true;
    case "name": return nameVersion(), true;
    case "versioning-on": return keepHistory(), true;
    case "send": return void (async () => { const o = sendPackage(); if ("error" in o) message(T.sendChanges, o.error); else await savePackage(o.pkg, `${st.song.title || "score"}.scorec`); redraw(); })(), true;
    case "compare-rev": { const rev = docHistory().log.list().find(r => r.id === id); if (rev) openCompare(rev.song, S.originalNow(), [rev.title ?? new Date(rev.at).toISOString().slice(0, 10), T.after]); return true; }
    case "return": return returnTo(id), true;
    case "open-package": return void openPackage(), true;
    case "decide": if (p) { try { decide(p, [el.dataset.g!], el.dataset.d as "accepted" | "rejected"); } catch (x) { message(T.accept, String(x)); } redraw(); } return true;
    case "compare": if (p) compareGroups(p); return true;
    case "apply": if (p) { applyProposal(p); redraw(); } return true;
    case "reply": if (p) void savePackage(buildReply(p, prefs.author), `${st.song.title || "score"}-reply.scorec`).then(ok => { if (ok) st.hint = T.replySaved; redraw(); }); return true;
    case "close": if (p) { closeProposal(p, prefs.author); redraw(); } return true;
    case "c-add": return askText(T.addComment, "", text => addComment(text, prefs.author, now())), true;
    case "c-reply": return askText(T.reply, "", text => replyIn(el.dataset.t!, text, prefs.author, now())), true;
    case "c-edit": return askText(T.edit, st.song.comments?.threads.find(t => t.id === el.dataset.t)?.comments.find(c => c.id === id)?.text ?? "", text => editOwn(el.dataset.t!, id, text, prefs.author, now())), true;
    case "c-state": return doComment(() => setThreadState(el.dataset.t!, el.dataset.to as "resolved" | "reopened", prefs.author, now())), true;
    case "c-remove": return confirmDialog(T.remove, T.removeConfirm, T.remove, () => doComment(() => removeOwn(el.dataset.t!, id, prefs.author, now()))), true;
    case "c-purge": return confirmDialog(T.deleteDiscussion, T.purgeExplain, T.purgeConfirm, () => doComment(purgeAll)), true;
  }
  return false;
}

/** Un controllo del filtro è cambiato. Vero se era suo. */
export function reviewChange(e: Event): boolean {
  const el = e.target as HTMLInputElement, key = el.dataset.rvFilter as "author" | "track" | "section" | "since" | undefined;
  if (!key) return false;
  ui[key] = el.value;
  redraw();
  return true;
}
