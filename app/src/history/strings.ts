// Tutti i termini che il musicista legge nella cronologia e nelle modifiche ricevute passano da qui (Spec 005, "Guiding usability principle").
// Il catalogo è quello di `i18n.ts`: `T` si legge ogni volta, quindi segue la lingua scelta. Nessun termine tecnico di Git arriva a chi legge.
import { TranslationKey, t } from "../i18n";

const KEYS = {
  sendChanges: "history.sendChanges", changesReceived: "history.changesReceived", history: "history.history", comments: "history.comments",
  compare: "history.compare", accept: "history.accept", reject: "history.reject", reply: "history.reply", returnToVersion: "history.returnToVersion",
  showResult: "history.showResult", applyAccepted: "history.applyAccepted", close: "history.close",
  undecided: "history.undecided", accepted: "history.accepted", rejected: "history.rejected", closed: "history.closed", applied: "history.applied", cannotApply: "history.cannotApply",
  before: "history.before", after: "history.after", alternating: "history.alternating", stop: "history.stop",
  nameVersion: "history.nameVersion", versionName: "history.versionName", important: "history.important",
  noVersions: "history.noVersions", noProposals: "history.noProposals", noComments: "history.noComments",
  waitingOne: "history.waitingOne", waitingMany: "history.waitingMany", openPackage: "history.openPackage",
  by: "history.by", minutes: "history.minutes", bars: "history.bars", bar: "history.bar",
  trustRemote: "history.trustRemote", trustKnown: "history.trustKnown", trustUnknownSigner: "history.trustUnknownSigner", trustDeclared: "history.trustDeclared",
  refused: "history.refused", replySaved: "history.replySaved",
  threadOpen: "history.threadOpen", threadResolved: "history.threadResolved", threadReopened: "history.threadReopened",
  unversioned: "history.unversioned", fromDisk: "history.fromDisk",
  keepHistory: "history.keepHistory", keepHistoryExplain: "history.keepHistoryExplain", keepHistoryOk: "history.keepHistoryOk", historyKept: "history.historyKept", historyNotWritten: "history.historyNotWritten",
  nothingToSend: "history.nothingToSend", otherComposition: "history.otherComposition", alreadyOpen: "history.alreadyOpen",
  nothingAccepted: "history.nothingAccepted", appOnly: "history.appOnly", tabChanged: "history.tabChanged", alsoNeeded: "history.alsoNeeded", undoLabelApply: "history.undoLabelApply", undoLabelReturn: "history.undoLabelReturn", remoteAuthor: "history.remoteAuthor",
  closeAlternative: "history.closeAlternative", discussions: "history.discussions", versionNamed: "history.versionNamed", since: "history.since",
  addComment: "history.addComment", commentText: "history.commentText", resolve: "history.resolve", reopen: "history.reopen", edit: "history.edit", remove: "history.remove",
  removedComment: "history.removedComment", removeConfirm: "history.removeConfirm", discussionRecord: "history.discussionRecord",
  auditEdit: "history.auditEdit", auditResolve: "history.auditResolve", auditReopen: "history.auditReopen", auditDelete: "history.auditDelete", auditTombstone: "history.auditTombstone",
  deleteDiscussion: "history.deleteDiscussion", purgeExplain: "history.purgeExplain", purgeConfirm: "history.purgeConfirm",
  anyone: "history.anyone", anyTrack: "history.anyTrack", anySection: "history.anySection", applyNothing: "history.applyNothing", myWork: "history.myWork",
} as const satisfies Record<string, TranslationKey>;

export type TermKey = keyof typeof KEYS;

/** I termini nella lingua di adesso. Sono getter: `Object.values(T)` li legge tutti nella lingua attiva. */
export const T = Object.defineProperties({}, Object.fromEntries(
  Object.entries(KEYS).map(([k, key]) => [k, { enumerable: true, get: () => t(key) }]),
)) as Record<TermKey, string>;

/** Sostituisce `{nome}` con i valori dati. Un segnaposto senza valore resta com'è. */
export const fmt = (s: string, vars: Record<string, string | number>): string => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
