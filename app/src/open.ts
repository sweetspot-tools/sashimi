// Apertura dei file: la lettura avviene nel core Rust, qui si mostra il risultato.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import * as S from "./state";
import { st } from "./state";
import { Song, ensureIds, shapeError } from "./model";
import { linkTwins } from "./sections";
import type { SourceProfile } from "./score";
import { type OpaqueBlock, attachOpaque } from "./opaque";
import { choiceDialog, confirmDialog, h, message } from "./dialogs";
import { hasConsolidation, settleClose } from "./closecheck";
import { player } from "./player";
import { withProgress } from "./progress";
import { t } from "./i18n";
import { anyDirty, closeAll, makeRoom, showOpen, tabs } from "./docs";
import { afterSwap } from "./tabactions";
import { checkExternal, holdLock, onReload, resetSession, session } from "./savefile";
import { docKey, recovery, startRecovery } from "./recoverysession";
import { beginHistory } from "./history/lifecycle";
import { HistoryIo, closeAndKeep } from "./history/keep";
import { Exported, storedOf } from "./history/persist";
import { confirmParent, dismissParent, noteOpened, startCatalog } from "./catalog";

/** Quello che il core restituisce: il brano, da dove viene e che cosa non si è potuto portare. `opaque` sono i dati non interpretati di un file nativo. */
export interface Opened {
  name: string; song: Song; format: string; issues: S.Issue[]; source: SourceProfile; opaque?: OpaqueBlock[];
  /** Chi ha letto il file e su quali prove; assente per un `.score`. */
  provenance?: S.Provenance;
  /** `recovery`: il file era danneggiato in modo circoscritto; le parti rovinate sono vuote e si salva solo in un file nuovo. */
  level?: "normal" | "recovery";
  /** Perché un documento non danneggiato è a livello di recupero: una versione futura riconosciuta. */
  recoveryReason?: string;
  /** Parti rovinate come [traccia, battuta]. */
  damaged?: [number, number][];
  /** La cronologia che il file porta, se è un `.score` con cronologia: senza, il documento non è versionato. */
  history?: Exported[] | null;
}

/**
 * `tab`: il documento arriva in una scheda sua (o al posto di un documento intatto) e quello di prima resta aperto. Senza, sostituisce quello davanti
 * nella sua scheda: serve a ricaricare un file dal disco.
 */
export function load(o: Opened, keep?: HistoryIo, opts: { tab?: boolean } = {}): boolean {
  const bad = shapeError(o.song);
  if (bad) throw new Error(bad); // prima di toccare il documento che l'utente ha davanti
  const stored = o.history ? storedOf(o.history) : undefined; // anche questo prima: una cronologia illeggibile non deve lasciare a metà
  // un file già aperto in una scheda non si apre una seconda volta: si mostra quella
  if (opts.tab && o.source?.path && showOpen(o.source.path)) { st.hint = `«${o.name}» è già aperto: eccolo`; afterSwap(); return false; }
  if (opts.tab) makeRoom(keep);
  else {
    void recovery.closed(docKey()); // il documento di prima si chiude: i suoi stati di recupero seguono la sua sorte
    void closeAndKeep(keep); // la sua cronologia va nel suo file, prima che `st.file` cambi
  }
  if (player.playing) player.stop();
  player.loop = null;
  resetSession();
  session.recoveryLevel = o.level === "recovery";
  if (!o.song.title) o.song.title = o.name.replace(/\.[^.]+$/, "");
  ensureIds(o.song);
  if (o.opaque?.length) {
    // un file nativo porta blocchi già legati; un file esterno li porta senza impronta, che si calcola qui, sulla battuta com'è all'apertura
    o.song.opaque = o.opaque.filter(b => b.barHash);
    const fresh = o.opaque.filter(b => !b.barHash).map(({ source, track, bar, payload }) => ({ source, track, bar, payload }));
    if (fresh.length) attachOpaque(o.song, fresh);
  }
  Object.assign(st, { song: o.song, undo: [], redo: [], anchor: null, play: null, perSystem: 0, mode: "written", perfCell: null, file: { name: o.name, format: o.format, issues: o.issues, source: o.source, ...(o.provenance ? { provenance: o.provenance } : {}) }, cur: { track: 0, bar: 0, voice: 0, beat: 0, s: 0 } });
  S.follow();
  S.resetExperiments();
  S.refresh(true);
  if (session.recoveryLevel) st.hint = o.recoveryReason ?? `File danneggiato: ${o.damaged?.length ?? 0} battute lasciate vuote. Si può salvare solo in un file nuovo.`;
  const n = linkTwins(st.song, S.snap);
  if (n) { st.hint = `${n} sezioni con lo stesso nome e la stessa musica sono state collegate`; S.refresh(true); }
  S.markSaved();
  S.refresh(); // l'ultimo ridisegno vede il documento pulito: senza, la scheda terrebbe il punto delle modifiche del documento di prima
  beginHistory(Date.now(), stored);
  if (isTauri()) void holdLock(o.source);
  return true;
}

/** Apre uno stato recuperato dopo una chiusura anomala: un documento senza file, ancora da salvare. */
export function loadRecovered(song: Song, opaque: OpaqueBlock[]) {
  const o: Opened = { name: "Recuperato", song, format: "Recupero automatico", issues: [], source: null as unknown as SourceProfile, opaque };
  load(o, undefined, { tab: true });
  st.file = { name: o.name, format: o.format, issues: [], source: null };
  S.markUnsaved();
  st.hint = "Stato recuperato: salvalo con nome per tenerlo";
  S.refresh();
}

/** Un'apertura annullata non è un errore: non si apre nulla e lo si dice, senza finestra. */
export const wasCancelled = (e: unknown) => String(e).trim() === "Annullato.";

async function run(cmd: string, args: Record<string, unknown> = {}, tab = true) {
  try {
    const o = await withProgress(t("open.progress"), invoke<Opened | null>(cmd, args), () => void invoke("cancel_open").catch(() => {}));
    if (o && load(o, undefined, { tab }) && o.source?.path) void offerFolder(o.source.path);
  } catch (e) {
    if (wasCancelled(e)) { st.hint = t("open.cancelled"); S.refresh(); return; }
    message("Il file non si apre", String(e));
  }
}

/**
 * Il file aperto entra nel catalogo come file singolo. La sua cartella si propone, mai si scansiona da sé: serve la scelta dell'utente.
 * Un errore del catalogo non tocca il documento già aperto.
 */
async function offerFolder(path: string) {
  const parent = await noteOpened(path);
  if (!parent) return;
  const choice = await choiceDialog<"later" | "never" | "add">("Aggiungere la cartella alla libreria?",
    `<p>«${h(parent)}» non è nella libreria. Aggiungendola, Sashimi la scorre una volta per indicizzare le partiture che contiene, senza spostarle né modificarle.</p>`,
    [["later", "Non ora"], ["never", "Non chiedere più"], ["add", "Aggiungi e scorri", true]], "later");
  if (choice === "never") return dismissParent(parent);
  if (choice !== "add") return;
  try {
    const r = await confirmParent(parent);
    st.hint = `Libreria: ${r.added} brani aggiunti da «${parent}»`;
  } catch (e) {
    st.hint = `Non riesco ad aggiungere la cartella: ${String(e)}`;
  }
  S.refresh();
}

export async function openChooser() {
  if (!isTauri()) return message("Apri", "L'apertura dei file funziona nell'applicazione, non nel browser.");
  void run("choose_and_open"); // il documento di prima resta aperto nella sua scheda
}

interface PendingState { dir: string; n: number; states: number; capturedSecs: number; title: string }

/** All'avvio: se un documento è rimasto senza salvare, lo si offre. Non si cancella nulla senza una scelta. */
async function offerRecovery() {
  const list = await invoke<PendingState[]>("recovery_pending");
  const p = list[0];
  if (!p || st.dirty) return;
  const when = new Date(p.capturedSecs * 1000).toLocaleString("it-IT");
  const more = list.length > 1 ? ` Ci sono altri ${list.length - 1} documenti da recuperare.` : "";
  const choice = await choiceDialog<"later" | "discard" | "recover">("Recupero automatico",
    `<p>Sashimi si è chiuso senza salvare «${h(p.title || "Senza titolo")}». Lo stato più recente è del ${h(when)}.${more}</p>`,
    [["later", "Più tardi"], ["discard", "Scarta"], ["recover", "Recupera", true]], "later");
  if (choice === "discard") return void invoke("recovery_discard", { dir: p.dir });
  if (choice !== "recover") return;
  const r = await invoke<{ song: Song; opaque: OpaqueBlock[] }>("recovery_load", { dir: p.dir });
  loadRecovered(r.song, r.opaque);
  // lo stato vive ora in un nuovo documento: lo si cattura subito, poi si libera il vecchio
  // se la copia nuova non è scritta, la vecchia è l'unica rimasta: non si tocca
  if (await recovery.captureNow()) await invoke("recovery_discard", { dir: p.dir });
  else st.hint = "Recuperato, ma non riesco a proteggere la copia: il file di recupero resta dov'è. Salva subito con nome.";
}

export function initOpen() {
  if (!isTauri()) return;
  startRecovery();
  void startCatalog();
  onReload(path => void run("open_path", { path }, false));
  void getCurrentWindow().onFocusChanged(e => {
    if (!e.payload) return;
    void checkExternal().then(changed => { if (changed) { st.hint = "Il file è cambiato fuori da Sashimi: il salvataggio è sospeso"; S.refresh(); } });
  });
  void run("startup_file").then(() => offerRecovery()).catch(e => console.warn("recupero", e));
  // chiudere la finestra con modifiche non salvate chiede conferma, come aprire un altro file
  void getCurrentWindow().onCloseRequested(e => {
    e.preventDefault();
    const close = () => void closeAll().then(() => invoke("lock_acquire", { path: null })).catch(() => {}).then(() => getCurrentWindow().destroy());
    void (async () => {
      // prima le sessioni su un formato esterno: ognuna dice se il suo file tiene tutto, e una scheda scelta per restare ferma l'uscita
      const handled = new Set<string>();
      for (const x of [...tabs().tabs]) {
        if (!hasConsolidation(x.id)) continue;
        const r = await settleClose("closeApp", x.id);
        if (r === "stay") return;
        if (r !== "close") handled.add(x.id);
      }
      if (!anyDirty()) return close();
      const dirty = tabs().tabs.filter(x => x.dirty && !handled.has(x.id));
      if (!dirty.length) return close();
      const names = dirty.map(x => `«${x.title || "Senza titolo"}»`).join(", ");
      confirmDialog("Modifiche non salvate", `Chiudendo Sashimi perderai le modifiche non salvate a ${names}. Per tenerle, annulla e salva con Ctrl+S.`, "Chiudi lo stesso", close);
    })();
  });
  void getCurrentWebview().onDragDropEvent(e => {
    document.body.classList.toggle("drop", e.payload.type === "enter" || e.payload.type === "over");
    if (e.payload.type !== "drop" || !e.payload.paths.length) return;
    void run("open_path", { path: e.payload.paths[0] });
  });
}
