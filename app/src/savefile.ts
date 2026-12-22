// Salvare, salvare con nome, salvare una copia: la parte che parla con il disco. Le decisioni sono in `save.ts`.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { compareWithDisk, mergeWithDisk } from "./history/diskactions";
import { choiceDialog, message } from "./dialogs";
import { LossChoice, reviewLoss } from "./lossdialog";
import { LossReport, TargetSupport, analyzeLoss, fullSupport } from "./loss";
import { Capabilities, EXTERNAL_CHOICES, ExternalChoice, SaveOp, SessionFlags, activeAfter, ensureExtension, planSave } from "./save";
import type { OpaqueBlock } from "./opaque";
import { SourceProfile, serializeScore } from "./score";
import { docKey, recovery } from "./recoverysession";
import { exclusive } from "./writequeue";
import { exportSource } from "./experiments/exportSource";
import { Incoming, droppedBy, incomingOf, sentIds } from "./history/persist";
import { docHistory } from "./history/session";
import * as S from "./state";
import { st } from "./state";

/** Stato della sessione che il pianificatore legge. Chi apre un file, rileva un cambiamento esterno o un blocco lo aggiorna. */
export const session: SessionFlags = { lossAccepted: false, externalChanged: false, lockedReadOnly: false, recoveryLevel: false };
export const resetSession = () => Object.assign(session, { lossAccepted: false, externalChanged: false, lockedReadOnly: false, recoveryLevel: false, direct: null });
/** Le impostazioni della sessione di un documento, da tenere da parte quando se ne guarda un altro, e da rimettere. */
export const takeFlags = (): SessionFlags => ({ ...session });
export const putFlags = (f: SessionFlags): void => void Object.assign(session, { ...f, direct: f.direct ?? null });

/** `history`: per ogni revisione mandata, l'id con cui il file la tiene, o `null` se l'ha tolta (la finestra di pulizia). */
export interface SavedInfo { path: string; fingerprint: string; identity: string; history?: (string | null)[] | null }
/** Ciò che serve dal sistema: scegliere un percorso, scrivere, avvisare. Si sostituisce nei test. */
export interface SaveIo {
  choosePath(suggested: string): Promise<string | null>;
  /** `history`: le revisioni da scrivere nel file, o `null` se il documento non tiene la cronologia. */
  save(a: { path: string; identity: string | null; current: string; expected: string | null; opaque: OpaqueBlock[]; history: Incoming[] | null }): Promise<SavedInfo>;
  report(title: string, text: string): void;
  /** La finestra delle perdite. */
  review?(r: LossReport): Promise<LossChoice>;
  /** Che cosa porta il formato del file aperto; `null` se non si sa (nessuno scrittore). */
  target?(file: SourceProfile | null): TargetSupport | null;
  /** Il file di origine è cambiato sul disco rispetto a quando è stato letto? */
  changed?(path: string, fingerprint: string): Promise<boolean>;
  /** Che cosa fare di un cambiamento esterno. */
  chooseExternal?(): Promise<ExternalChoice | null>;
  /** Ricarica il file dal disco, scartando il lavoro aperto. */
  reload?(path: string): void;
  /** Apre il confronto tra il lavoro aperto e il file com'è sul disco. */
  compareDisk?(path: string): Promise<void>;
  /** Porta ciò che è cambiato sul disco tra le modifiche ricevute, da rivedere. */
  mergeDisk?(path: string): Promise<void>;
  /** Prende il blocco di un file nuovo; `true` se è già in uso altrove. */
  /** Prende il blocco di `path` e lascia quello di `release`; gli altri documenti aperti tengono i loro. */
  lock?(path: string | null, release?: string | null): Promise<boolean>;
}
export const tauriIo: SaveIo = {
  choosePath: suggested => invoke<string | null>("choose_save_path", { suggested }),
  save: a => invoke<SavedInfo>("save_document", { format: "score", ...a }),
  report: (t, x) => void message(t, x),
  changed: (path, known) => invoke<boolean>("changed_on_disk", { path, known }),
  chooseExternal: () => choiceDialog<ExternalChoice | "none">("Il file è cambiato",
    "<p>Dopo che l'hai aperto, il file è stato modificato fuori da Sashimi. Il salvataggio è sospeso per non cancellare quel lavoro.</p>",
    [["none", "Annulla"], ...EXTERNAL_CHOICES.map(([v, l]) => [v, l] as [ExternalChoice, string])], "none").then(c => (c === "none" ? null : c)),
  reload: path => reloadFromDisk?.(path),
  compareDisk: compareWithDisk,
  mergeDisk: mergeWithDisk,
  lock: lockFile,
};

/** Chi sa aprire un file (open.ts) lo registra qui, così il salvataggio non dipende dall'apertura. */
let reloadFromDisk: ((path: string) => void) | null = null;
export const onReload = (f: (path: string) => void) => { reloadFromDisk = f; };

/** Prende il blocco del file nativo aperto. Se è già aperto altrove questa sessione è in sola lettura. */
async function lockFile(path: string | null, release: string | null = null): Promise<boolean> {
  const r = await invoke<{ readOnly: boolean; holderPid: number }>("lock_acquire", { path, release });
  return r.readOnly;
}
export const lockPath = (source: SourceProfile | null | undefined): string | null => (source?.format === "score" ? source.path : null);
/**
 * Ogni documento aperto tiene il blocco del suo file, anche in una scheda dietro: qui si prende quello di `source` e, se serve, si lascia quello di `release`
 * (il file di prima, quando il documento cambia file). Un file non nativo non ha blocco e non tocca quello degli altri.
 */
export async function holdLock(source: SourceProfile | null, sys: Pick<SaveIo, "lock"> = tauriIo, release: string | null = null): Promise<void> {
  session.lockedReadOnly = false;
  const path = lockPath(source);
  if (!sys.lock || (!path && !release)) return;
  locking++; // finché il blocco non risponde non si cambia documento: l'esito va scritto in quello che l'ha chiesto
  try { session.lockedReadOnly = await sys.lock(path, release); } catch (e) { console.warn("blocco", e); } finally { locking--; }
}
/** Il documento si chiude: il suo file torna libero. */
export async function releaseLock(source: SourceProfile | null, sys: Pick<SaveIo, "lock"> = tauriIo): Promise<void> {
  const path = lockPath(source);
  if (!sys.lock || !path) return;
  try { await sys.lock(null, path); } catch (e) { console.warn("blocco", e); }
}

/** Il file di origine è cambiato fuori? Si controlla alla ripresa del focus e prima di ogni salvataggio. Una volta rilevato resta finché non si sceglie. */
export async function checkExternal(sys: Pick<SaveIo, "changed"> = tauriIo): Promise<boolean> {
  const src = st.file?.source;
  if (!src || !src.fingerprint || !sys.changed) return session.externalChanged;
  try { if (await sys.changed(src.path, src.fingerprint)) session.externalChanged = true; } catch (e) { console.warn("controllo del file", e); }
  return session.externalChanged;
}

/** Il file di origine è cambiato fuori: si chiede che cosa fare. Senza una scelta possibile il salvataggio resta sospeso e si dice perché. */
export async function settleExternal(sys: Pick<SaveIo, "report" | "chooseExternal" | "reload" | "compareDisk" | "mergeDisk">, file: SourceProfile | null, copy: () => Promise<void>): Promise<void> {
  if (!sys.chooseExternal) return sys.report("Salvataggio sospeso", WHY.externalChange);
  const choice = await sys.chooseExternal();
  if (choice === "copy") return copy();
  if (choice === "reject" && file) return sys.reload?.(file.path);
  if ((choice === "compare" || choice === "merge") && file) {
    // il salvataggio resta sospeso: confrontare o rivedere non cambia il file, e il lavoro non si sovrascrive senza una scelta
    const act = choice === "compare" ? sys.compareDisk : sys.mergeDisk;
    if (!act) sys.report("Non ancora disponibile", "Confrontare e unire non sono disponibili qui. Per ora puoi salvare una copia del tuo lavoro o ricaricare il file.");
    else try { await act.call(sys, file.path); } catch (e) { sys.report(choice === "compare" ? "Confronto non riuscito" : "Unione non riuscita", e instanceof Error ? e.message : String(e)); }
  }
}

/** I formati di arrivo che si sanno descrivere: oggi solo il nativo, che porta tutto. Gli scrittori del piano 008 aggiungono i loro. */
export const targetFor = (file: SourceProfile | null): TargetSupport | null => (file?.format === "score" ? fullSupport("score") : null);

export const WHY = {
  externalChange: "Il file è cambiato fuori da Sashimi dopo che l'hai aperto. Non lo sovrascrivo: usa Salva con nome per tenere il tuo lavoro.",
  lockedReadOnly: "Questo file è già aperto in un'altra finestra di Sashimi, quindi qui è in sola lettura. Usa Salva con nome per tenere il tuo lavoro.",
  recovery: "Il file è stato aperto in modalità di recupero: si può salvare solo come nuovo file. Usa Salva con nome.",
} as const;

/** Che cosa sa fare chi ha aperto il file: lo si ricava dal profilo, finché non c'è un registro di scrittori. */
function capsOf(file: SourceProfile | null): Capabilities {
  const native = file?.format === "score";
  // un file esterno non si sovrascrive con i byte del formato nativo: lo scrive solo il percorso dei candidati verificati
  return { detect: true, read: true, preserveUnknown: native, writeSame: native && !file.readOnly, writeOtherVersion: native, lossAnalysis: native, validateByReread: native };
}
const base = (p: string) => p.split(/[\\/]/).pop() ?? p;

let busy = false, locking = 0, inFlight: Promise<void> | null = null;
/** Finisce quando finisce il salvataggio in corso, se ce n'è uno; mai in errore. Chi scrive il file per un'altra strada aspetta qui. */
/** C'è un salvataggio in corso: finché dura non si cambia documento, perché il suo esito va scritto in quello che l'ha chiesto. */
export const saving = (): boolean => busy || locking > 0;
export const saveSettled = (): Promise<void> => inFlight ?? Promise.resolve();
/** Un solo salvataggio alla volta: il tasto tenuto premuto non avvia due scritture sullo stesso file. */
export const runSave = (op: SaveOp, io?: SaveIo): Promise<void> => guarded(() => save(op, io));

/** Esegue una scrittura se non ce n'è un'altra in corso, in coda con le altre scritture sul file; mentre dura, `saving()` dice di sì. */
export async function guarded(work: () => Promise<void>): Promise<void> {
  if (busy) return;
  busy = true;
  const run = exclusive(work);
  inFlight = run.then(() => {}, () => {});
  try { await run; } finally { busy = false; inFlight = null; }
}

async function save(op: SaveOp, io?: SaveIo): Promise<void> {
  if (!io && !isTauri()) return void message("Salva", "Il salvataggio dei file funziona nell'applicazione, non nel browser.");
  const sys = io ?? tauriIo;
  const file = st.file?.source ?? null;
  if (op === "save") await checkExternal(sys);
  const target = op === "save" ? (sys.target ?? targetFor)(file) : null;
  const source = exportSource(), loss = target ? analyzeLoss(source, target) : null;
  let plan = planSave(op, file, capsOf(file), loss?.lossy ?? false, session);
  if (plan.kind === "suspended") {
    if (plan.reason !== "externalChange") return sys.report("Salvataggio sospeso", WHY[plan.reason]);
    return settleExternal(sys, file, () => save("saveCopy", io));
  }
  if (plan.kind === "reviewLoss") {
    const choice = await (sys.review ?? reviewLoss)(loss!);
    if (choice === "cancel") return;
    if (choice === "saveNative") return save("saveAs", io);
    // dopo la prima accettazione i salvataggi della sessione non chiedono più
    session.lossAccepted = true;
    plan = { kind: "write", target: "source" };
  }
  // ciò che si scrive e il punto che si segnerà come salvato sono presi ora: le modifiche fatte durante la scrittura restano non salvate
  const seen = source, current = serializeScore(source), before = docKey(), dh = docHistory();
  try {
    let path: string, expected: string | null, identity: string | null;
    if (plan.kind === "write") ({ path, expected, identity } = { path: file!.path, expected: file!.fingerprint, identity: file!.identity });
    else {
      const chosen = await sys.choosePath(ensureExtension(source.title));
      if (!chosen) return;
      path = ensureExtension(chosen);
      if (op === "saveAs" && file?.format === "score" && path === file.path) {
        // scegliere il file già aperto è un Salva: stessa identità, stessa cronologia, e si controlla che non sia cambiato
        ({ expected, identity } = { expected: file.fingerprint, identity: file.identity });
      } else {
        // il chooser ha già chiesto conferma per il nome scelto; se il nome è cambiato aggiungendo l'estensione, un file esistente non si sostituisce
        expected = path === chosen ? null : "absent";
        identity = null; // un nuovo file è un nuovo documento: ha un'identità sua
      }
    }
    // un documento che tiene la cronologia nel file la scrive insieme alla musica; ciò che si manda si ricorda per sapere che cosa il file ha tolto
    const history = dh.versioned ? incomingOf(dh.log) : null, sent = history ? sentIds(history) : [];
    const saved = await sys.save({ path, identity, current, expected, opaque: source.opaque ?? [], history });
    if (op !== "saveCopy" && saved.history) dh.log.drop(droppedBy(sent, saved.history));
    // un altro documento si è aperto mentre si scriveva: il file è scritto, ma il documento che si vede non è questo e non si tocca
    if (op === "saveCopy") { if (docHistory() !== dh) return; st.hint = `Copia salvata in «${base(saved.path)}»`; return S.refresh(); }
    const written: SourceProfile = { path: saved.path, format: "score", version: "1", fingerprint: saved.fingerprint, identity: saved.identity, readOnly: false };
    // chi ha preso il profilo di prima (una scrittura della cronologia in coda) deve trovare l'impronta di ciò che si è appena scritto
    if (file && file.path === written.path) file.fingerprint = written.fingerprint;
    if (docHistory() !== dh) return recovery.saved(before);
    st.file = { name: base(saved.path), format: "Sashimi (.score)", issues: [], source: activeAfter(op, file, written) };
    S.markSaved(seen, false); // gli esperimenti non stanno ancora nel file: restano da salvare
    session.direct = null; // il file ora è nativo: la sessione su un formato esterno riguardava il file di prima
    session.externalChanged = false; // il cambiamento esterno riguardava il file di prima: questo è appena scritto
    session.recoveryLevel = false; // il nuovo file è un documento a pieno titolo: quello che c'era di rovinato è già vuoto
    if (written.path !== file?.path) await holdLock(written, sys, lockPath(file));
    // gli stati di recupero seguono il documento: un salvataggio verificato li libera alla chiusura; un nuovo file chiude il vecchio documento
    await recovery.saved(before);
    if (docKey() !== before) await recovery.closed(before);
    st.hint = `Salvato in «${base(saved.path)}»${S.ex.exp.groups.length ? ". Gli esperimenti non sono ancora nel file" : ""}`;
    S.refresh();
  } catch (e) {
    sys.report("Il salvataggio non è riuscito", String(e));
  }
}
