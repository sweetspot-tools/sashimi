// Salvare, salvare con nome e salvare una copia quando la destinazione è un formato esterno: si costruisce un candidato, si rilegge,
// si confronta con il brano, si decide e solo allora si scrive. Le decisioni sono in `save.ts`; il file nativo resta in `savefile.ts`.
import { invoke } from "@tauri-apps/api/core";
import type { Song } from "./model";
import { LossReport, assemble } from "./loss";
import { compareSongs } from "./lossdiff";
import { LossChoice, reviewLoss } from "./lossdialog";
import { DirectSession, SaveOp, Target, afterSave, afterSaveAs, planCopy, planDirect } from "./save";
import { SaveIo, WHY, guarded, holdLock, lockPath, runSave, session, settleExternal, tauriIo, checkExternal } from "./savefile";
import type { SourceProfile } from "./score";
import { Row, TargetOption, chooseTarget, orderTargets, rowText } from "./targets";
import { exportSource } from "./experiments/exportSource";
import { docKey, recovery } from "./recoverysession";
import { docHistory } from "./history/session";
import { message } from "./dialogs";
import * as S from "./state";
import { prefs, st } from "./state";

/** Ciò che il core dà dopo aver costruito e riletto un candidato, senza toccare alcun file. */
export interface CandidateInfo { token: string; reread: Song; fingerprint: string; bytes: number }
export interface ExternalTarget { family: string; version: string; experimental: boolean }

/** Ciò che serve dal sistema: si sostituisce nei test. */
export interface DirectIo extends Pick<SaveIo, "changed" | "chooseExternal" | "reload" | "compareDisk" | "mergeDisk" | "lock"> {
  /** Le destinazioni esterne che il core sa scrivere. */
  targets(): Promise<ExternalTarget[]>;
  writeCandidate(song: Song, family: string, version: string): Promise<CandidateInfo>;
  commitCandidate(a: { token: string; dest: string; expected: string | null }): Promise<{ path: string; fingerprint: string }>;
  /** `added`: il nome ha ricevuto l'estensione dopo la scelta, e il sistema non ha chiesto se sostituire il file che ora indica. */
  choosePath(suggested: string, ext: string, label: string): Promise<{ path: string; added: boolean } | null>;
  /** Il confronto semantico: decide chi lo vede. */
  review(r: LossReport, copy?: boolean): Promise<LossChoice>;
  choose(rows: Row[], describe: (r: Row) => Promise<string>): Promise<Row | null>;
  report(title: string, text: string): void;
}

interface Manifest { families: { family: string; version: string; caps: string[]; experimental: boolean }[] }
const tauriDirect: DirectIo = {
  targets: async () => (await invoke<Manifest[]>("adapter_registry")).flatMap(m => m.families).filter(f => f.caps.includes("writeSame")).map(f => ({ family: f.family, version: f.version, experimental: f.experimental })),
  writeCandidate: (song, family, version) => invoke<CandidateInfo>("write_candidate", { song, family, version }),
  commitCandidate: a => invoke<{ path: string; fingerprint: string }>("commit_candidate", a),
  choosePath: (suggested, ext, label) => invoke<{ path: string; added: boolean } | null>("choose_target_path", { suggested, ext, label }),
  review: (r, copy) => reviewLoss(r, { title: "Confronto semantico", accept: "Salva nel formato esterno", ...(copy ? { native: "Salva una copia in formato nativo…" } : {}) }),
  // le funzioni si prendono al momento dell'uso: questo modulo e savefile.ts si importano a vicenda
  changed: (p, f) => tauriIo.changed!(p, f), chooseExternal: () => tauriIo.chooseExternal!(), reload: p => tauriIo.reload!(p),
  compareDisk: p => tauriIo.compareDisk!(p), mergeDisk: p => tauriIo.mergeDisk!(p), lock: (p, r) => tauriIo.lock!(p, r),
  choose: (rows, describe) => chooseTarget(rows, describe),
  report: (t, x) => void message(t, x),
};

/** Come si chiamano, come finiscono e come si dicono i formati che si sanno scrivere. */
const FORMATS: Record<string, { ext: string; label: string }> = { gp5: { ext: "gp5", label: "Guitar Pro 5" } };
const NATIVE: TargetOption = { family: "score", version: "1", experimental: false, summary: { material: 0, approximated: 0 } };
const base = (p: string) => p.split(/[\\/]/).pop() ?? p;
const nothing = assemble([]);

/** Il profilo di un documento scritto dal core in un formato esterno: da qui Salva scrive di nuovo sullo stesso file. */
const profileOf = (t: Target, path: string, fingerprint: string): SourceProfile => ({ path, format: t.family, version: t.version, fingerprint, identity: null, readOnly: false });

/** La sessione diretta del documento: si ricava dal file la prima volta e poi la tiene `session`. */
function directOf(file: SourceProfile, targets: ExternalTarget[]): DirectSession {
  const t = file.readOnly ? undefined : targets.find(x => x.family === file.format && x.version === file.version);
  return (session.direct ??= { target: t ? { ...t } : null, sourceReadOnly: file.readOnly, accepted: false, verified: null });
}

/** Come il core dice che il file è cambiato dopo l'ultima lettura. */
const CHANGED = "è cambiato dopo l'ultima lettura";
const summaryOf = (r: LossReport) => ({ material: r.entries.filter(e => e.material).length, approximated: r.counts().approximated });
const describe = async (r: Row) => rowText(r);

export async function saveDocument(mode: SaveOp, io: DirectIo = tauriDirect, legacy: (op: SaveOp) => Promise<void> = op => runSave(op)): Promise<void> {
  let handoff: SaveOp | null = null;
  await guarded(async () => { handoff = await direct(mode, io); });
  if (handoff) await legacy(handoff);
}

/** Rende l'operazione da affidare al salvataggio nativo, o `null` se qui è finita. */
async function direct(mode: SaveOp, io: DirectIo): Promise<SaveOp | null> {
  const file = st.file?.source ?? null;
  const external = !!file && file.format !== "score";
  if (mode === "save" && !external) return "save";
  if (mode === "save" && session.recoveryLevel) return void io.report("Salvataggio sospeso", WHY.recovery), null;
  let targets: ExternalTarget[];
  try { targets = (await io.targets()).filter(t => prefs.experimentalWriters || !t.experimental); } catch { targets = []; }
  const ds = file && external ? directOf(file, targets) : null;
  if (mode === "save") {
    await checkExternal(io);
    if (session.externalChanged) {
      // il file è cambiato fuori: si chiede che fare, e salvare una copia passa dalla scelta del formato come sempre
      const after: { op: SaveOp | null } = { op: null };
      await settleExternal({ ...io }, file, async () => { after.op = await pick("saveCopy", io, targets, ds); });
      return after.op;
    }
  }

  // Salva: sul file attivo, se c'è e Sashimi l'ha già scritto e verificato; altrimenti si sceglie la destinazione
  if (mode === "save" && ds && file) {
    // spenti gli scrittori sperimentali, il file che Sashimi aveva scelto non si scrive più da qui: si torna a scegliere
    if (ds.target && !targets.some(t => t.family === ds.target!.family && t.version === ds.target!.version)) return "saveAs";
    if (planDirect(ds, nothing).kind === "write") {
      const target = ds.target!;
      const cand = await build(io, target);
      if (!cand) return null;
      const step = planDirect(ds, cand.report);
      let accepted = false;
      if (step.kind === "decide") {
        const choice = await io.review(step.report);
        if (choice === "cancel") return null;
        if (choice === "saveNative") return "saveAs";
        accepted = true;
      }
      await place("save", io, cand, target, file.path, file.fingerprint, ds, accepted);
      return null;
    }
    if (!targets.length) return "save";
    return pick("saveAs", io, targets, ds);
  }
  return pick(mode, io, targets, ds);
}

interface Built { info: CandidateInfo; report: LossReport; source: Song }

/** Costruisce il candidato e lo confronta con il brano. `null` se non si può scrivere in questo formato: il motivo si dice. */
async function build(io: DirectIo, t: ExternalTarget, quiet = false): Promise<Built | null> {
  const source = exportSource();
  try {
    const info = await io.writeCandidate(source, t.family, t.version);
    const invalid = (source.opaque ?? []).filter(b => !b.valid).map(b => `${b.source} traccia ${b.track + 1} battuta ${b.bar + 1}`);
    return { info, source, report: compareSongs(source, info.reread, { opaqueInvalidated: invalid }) };
  } catch (e) {
    if (!quiet) io.report("Il salvataggio non è riuscito", String(e instanceof Error ? e.message : e));
    return null;
  }
}

/** Salva con nome e salva una copia: si sceglie il formato, poi il file. Di formati esterni da offrire non ce ne sono, e allora è il flusso nativo. */
async function pick(mode: SaveOp, io: DirectIo, targets: ExternalTarget[], ds: DirectSession | null): Promise<SaveOp | null> {
  const built = new Map<string, Built>();
  const options: TargetOption[] = [NATIVE];
  for (const t of targets) {
    const b = await build(io, t, true);
    if (!b) continue; // questo brano non sta in quel formato: non si offre
    built.set(`${t.family} ${t.version}`, b);
    options.push({ ...t, summary: summaryOf(b.report) });
  }
  const rows = orderTargets(options, { experimental: prefs.experimentalWriters, writableOnly: true });
  if (rows.every(r => r.family === "score")) return mode;
  const row = await io.choose(rows, describe);
  if (!row) return null;
  if (row.family === "score") return mode;
  const cand = built.get(`${row.family} ${row.version}`)!, fmt = FORMATS[row.family] ?? { ext: row.family, label: row.family };
  const target: Target = { family: row.family, version: row.version, experimental: row.experimental };
  const step = planCopy(cand.report);
  let accepted = false;
  if (step.kind === "decide") {
    const choice = await io.review(step.report, mode === "saveCopy");
    if (choice === "cancel") return null;
    // salvare in nativo da una copia resta una copia: il file attivo, la scheda e la sessione non cambiano
    if (choice === "saveNative") return mode;
    accepted = true;
  }
  const chosen = await io.choosePath(`${exportSource().title || "Senza titolo"}.${fmt.ext}`, fmt.ext, fmt.label);
  if (!chosen) return null;
  // un nome che ha ricevuto l'estensione dopo la scelta non è stato confermato dal sistema: un file che c'è già non si sostituisce
  await place(mode, io, cand, target, chosen.path, chosen.added ? "absent" : null, ds, accepted);
  return null;
}

/** Scrive il candidato che si è visto e, solo a scrittura riuscita, aggiorna il documento e la sessione. */
async function place(mode: SaveOp, io: DirectIo, cand: Built, target: Target, dest: string, expected: string | null, ds: DirectSession | null, accepted: boolean): Promise<void> {
  const file = st.file?.source ?? null, before = docKey(), dh = docHistory(), seen = cand.source;
  let saved: { path: string; fingerprint: string };
  try { saved = await io.commitCandidate({ token: cand.info.token, dest, expected }); } catch (e) {
    const why = String(e instanceof Error ? e.message : e);
    // un file cambiato fuori non si sovrascrive, e finché non si sceglie come procedere il Salva resta sospeso
    if (mode === "save" && why.includes(CHANGED)) session.externalChanged = true;
    return void io.report("Il salvataggio non è riuscito", why);
  }
  if (mode === "saveCopy") {
    if (docHistory() !== dh) return;
    st.hint = `Copia salvata in «${base(saved.path)}»`;
    return S.refresh();
  }
  // un altro documento si è aperto mentre si scriveva: il file è scritto, ma il documento che si vede non è questo e non si tocca
  if (docHistory() !== dh) return recovery.saved(before);
  const written = profileOf(target, saved.path, saved.fingerprint);
  // il file nativo che si lascia torna libero per le altre finestre
  if (mode === "saveAs" && file?.format === "score" && file.path !== saved.path) await holdLock(written, io, lockPath(file));
  if (mode === "save") {
    if (file) file.fingerprint = saved.fingerprint;
    session.direct = afterSave(ds!, cand.info.reread, accepted);
  } else {
    const cur = ds ?? { target: null, sourceReadOnly: false, accepted: false, verified: null };
    session.direct = afterSave(afterSaveAs(cur, target, cand.info.reread), cand.info.reread, accepted);
    st.file = { name: base(saved.path), format: `Guitar Pro 5 (.${FORMATS[target.family]?.ext ?? target.family})`, issues: [], source: written };
  }
  S.markSaved(seen, false); // gli esperimenti non stanno nel file: restano da salvare
  session.externalChanged = false;
  session.recoveryLevel = false;
  await recovery.saved(before);
  if (docKey() !== before) await recovery.closed(before);
  st.hint = `Salvato in «${base(saved.path)}»`;
  S.refresh();
}
