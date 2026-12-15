// Salvare, salvare con nome, salvare una copia: la parte che parla con il disco. Le decisioni sono in `save.ts`.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { message } from "./dialogs";
import { Capabilities, SaveOp, SessionFlags, activeAfter, ensureExtension, planSave } from "./save";
import { SourceProfile, serializeScore } from "./score";
import * as S from "./state";
import { st } from "./state";

/** Stato della sessione che il pianificatore legge. Chi apre un file, rileva un cambiamento esterno o un blocco lo aggiorna. */
export const session: SessionFlags = { lossAccepted: false, externalChanged: false, lockedReadOnly: false, recoveryLevel: false };
export const resetSession = () => Object.assign(session, { lossAccepted: false, externalChanged: false, lockedReadOnly: false, recoveryLevel: false });

export interface SavedInfo { path: string; fingerprint: string; identity: string }
/** Ciò che serve dal sistema: scegliere un percorso, scrivere, avvisare. Si sostituisce nei test. */
export interface SaveIo {
  choosePath(suggested: string): Promise<string | null>;
  save(a: { path: string; identity: string | null; current: string; expected: string | null }): Promise<SavedInfo>;
  report(title: string, text: string): void;
}
const tauriIo: SaveIo = {
  choosePath: suggested => invoke<string | null>("choose_save_path", { suggested }),
  save: a => invoke<SavedInfo>("save_score", a),
  report: (t, x) => void message(t, x),
};

const WHY = {
  externalChange: "Il file è cambiato fuori da Sashimi dopo che l'hai aperto. Non lo sovrascrivo: usa Salva con nome per tenere il tuo lavoro.",
  lockedReadOnly: "Questo file è già aperto in un'altra finestra di Sashimi, quindi qui è in sola lettura. Usa Salva con nome per tenere il tuo lavoro.",
  recovery: "Il file è stato aperto in modalità di recupero: si può salvare solo come nuovo file. Usa Salva con nome.",
} as const;

/** Che cosa sa fare chi ha aperto il file: lo si ricava dal profilo, finché non c'è un registro di scrittori. */
function capsOf(file: SourceProfile | null): Capabilities {
  const native = file?.format === "score";
  return { detect: true, read: true, preserveUnknown: native, writeSame: !!file && !file.readOnly, writeOtherVersion: native, lossAnalysis: native, validateByReread: native };
}
const base = (p: string) => p.split(/[\\/]/).pop() ?? p;

export async function runSave(op: SaveOp, io?: SaveIo): Promise<void> {
  if (!io && !isTauri()) return void message("Salva", "Il salvataggio dei file funziona nell'applicazione, non nel browser.");
  const sys = io ?? tauriIo;
  const file = st.file?.source ?? null;
  const plan = planSave(op, file, capsOf(file), false, session);
  if (plan.kind === "suspended") return sys.report("Salvataggio sospeso", WHY[plan.reason]);
  if (plan.kind === "reviewLoss") return sys.report("Salvataggio", "La revisione delle perdite non è ancora collegata.");
  // ciò che si scrive e il punto che si segnerà come salvato sono presi ora: le modifiche fatte durante la scrittura restano non salvate
  const seen = S.snap, current = serializeScore(st.song);
  try {
    let path: string, expected: string | null, identity: string | null;
    if (plan.kind === "write") ({ path, expected, identity } = { path: file!.path, expected: file!.fingerprint, identity: file!.identity });
    else {
      const chosen = await sys.choosePath(ensureExtension(st.song.title));
      if (!chosen) return;
      path = ensureExtension(chosen);
      // il chooser ha già chiesto conferma per il nome scelto; se il nome è cambiato aggiungendo l'estensione, un file esistente non si sostituisce
      expected = path === chosen ? null : "absent";
      identity = null; // un nuovo file è un nuovo documento: ha un'identità sua
    }
    const saved = await sys.save({ path, identity, current, expected });
    if (op === "saveCopy") { st.hint = `Copia salvata in «${base(saved.path)}»`; return S.refresh(); }
    const written: SourceProfile = { path: saved.path, format: "score", version: "1", fingerprint: saved.fingerprint, identity: saved.identity, readOnly: false };
    st.file = { name: base(saved.path), format: "Sashimi (.score)", issues: [], source: activeAfter(op, file, written) };
    S.markSaved(seen);
    st.hint = `Salvato in «${base(saved.path)}»`;
    S.refresh();
  } catch (e) {
    sys.report("Il salvataggio non è riuscito", String(e));
  }
}
