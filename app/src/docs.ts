// I documenti aperti: una scheda per ciascuno, e un solo documento davanti. Cambiare scheda tiene da parte quello di adesso e mette davanti l'altro
// (`doccontext.ts`); non scrive nulla. Chiudere una scheda affida la cronologia al suo file e chiude il suo recupero, come si faceva sostituendo il documento.
import { Session as Doc, type Workspace, activate, closeTab, moveTab, openTab, refreshTab, remember } from "./sessions";
import { type DocContext, blankContext, putContext, takeContext } from "./doccontext";
import { closeAndKeep, type HistoryIo } from "./history/keep";
import { docHistory } from "./history/session";
import { player } from "./player";
import { docKey, recovery } from "./recoverysession";
import { releaseLock, saving as savingNow, session } from "./savefile";
import { prefs, st } from "./state";
import { t } from "./i18n";
import type { Song } from "./model";
import type { DirectSession } from "./save";

/** Ciò che il resto dell'applicazione sa fare per il cambio di scheda: dire dov'è, tornarci, fermare la musica, sapere se si sta salvando. */
export interface Hooks {
  place(): Pick<Doc, "track" | "scrollTop" | "zoom">;
  restore(p: Pick<Doc, "track" | "scrollTop" | "zoom">): void;
  saving(): boolean;
  stop(): void;
}
const stopPlayer = () => { if (player.playing || player.paused) player.stop(); player.loop = null; };
let hooks: Hooks = { place: () => ({ track: st.cur.track, scrollTop: 0, zoom: prefs.zoom }), restore: () => {}, saving: savingNow, stop: stopPlayer };
export const setHooks = (h: Partial<Hooks>): void => { hooks = { ...hooks, ...h }; };

let ws: Workspace = { tabs: [], active: "" };
const parked = new Map<string, DocContext>();
let seq = 0;
const nextId = () => `doc${++seq}`;
export const tabs = (): Workspace => ws;

const syncOf = (): Doc["sync"] => (session.externalChanged ? "behind" : docHistory().versioned && st.file?.source?.format === "score" ? "synced" : "local");
const shown = () => ({ path: st.file?.source?.path ?? null, title: st.song.title, dirty: st.dirty, sync: syncOf(), pendingReview: docHistory().proposals.filter(p => !p.closed).length });
const fresh = (id: string): Doc => ({ id, ...shown(), track: st.cur.track, scrollTop: 0, zoom: prefs.zoom });

/** Il documento che c'è davanti è l'unica scheda. All'avvio, e quando si ricomincia. */
export function resetTabs(): void {
  parked.clear();
  seq = 0;
  ws = openTab({ tabs: [], active: "" }, fresh(nextId()));
}

/** La scheda attiva mostra ciò che il documento davanti dice di sé. Rende `true` se qualcosa è cambiato e la barra va ridisegnata. */
export function syncTab(): boolean {
  const next = refreshTab(ws, ws.active, shown());
  const changed = next !== ws;
  ws = next;
  return changed;
}

/**
 * Il file è già aperto in una scheda? Allora quella va davanti e si rende `true`: aprirlo due volte darebbe due copie scrivibili dello stesso file.
 * `false` se nessuna scheda lo mostra. Lancia se si sta salvando, come fa chi apre una scheda.
 */
export function showOpen(path: string): boolean {
  syncTab();
  const tab = ws.tabs.find(x => x.path === path);
  if (!tab) return false;
  if (tab.id === ws.active) return true;
  if (!switchTo(tab.id)) throw new Error(t("doctab.busy"));
  return true;
}

/** La sessione su un formato esterno di una scheda e il brano da confrontare con il file riletto: quello di adesso se la scheda è davanti, altrimenti quello tenuto da parte. */
export function directOf(id: string, current: () => Song): { session: DirectSession; song: Song } | null {
  if (id === ws.active) return session.direct ? { session: session.direct, song: current() } : null;
  const c = parked.get(id);
  return c?.flags.direct ? { session: c.flags.direct, song: c.slice.original } : null;
}

/** Un documento che nessuno ha toccato: senza file, senza modifiche né passi, e unico. Aprire un file lo sostituisce invece di aprire una scheda. */
export const isPristine = (): boolean => ws.tabs.length === 1 && !st.file && !st.dirty && st.undo.length === 0 && st.redo.length === 0;

/** Ci sono modifiche non salvate in una scheda qualunque. */
export function anyDirty(): boolean {
  syncTab();
  return ws.tabs.some(t => t.dirty);
}

/** Il documento davanti va da parte. Se ha lavoro non salvato se ne cattura uno stato adesso: da dietro il recupero a intervalli non lo vedrebbe più. */
function park(id: string): void {
  if (st.dirty) void recovery.captureNow();
  parked.set(id, takeContext(id));
}

const arrive = (id: string): void => {
  const t = ws.tabs.find(x => x.id === id);
  if (t) hooks.restore({ track: t.track, scrollTop: t.scrollTop, zoom: t.zoom });
};

/** Una scheda nuova con un documento vuoto davanti, pronto a ricevere ciò che si apre. Rende il suo id, o `""` se non si può (si sta salvando). */
export function openNew(): string {
  if (hooks.saving()) return "";
  hooks.stop();
  const leaving = hooks.place(), from = ws.active;
  syncTab();
  park(from);
  const id = nextId();
  putContext(blankContext(id));
  ws = openTab(remember(ws, from, leaving), fresh(id));
  return id;
}

/** Mette davanti il documento di un'altra scheda. Non lo fa mentre si salva, né verso la scheda già attiva (il suo documento non è da parte) o una che non c'è. */
export function switchTo(id: string): boolean {
  const target = parked.get(id);
  if (!target || hooks.saving()) return false;
  hooks.stop();
  const leaving = hooks.place(), from = ws.active;
  syncTab();
  park(from);
  parked.delete(id);
  putContext(target);
  ws = activate(ws, id, leaving);
  arrive(id);
  return true;
}

/**
 * Chiude un documento: la sua cronologia va nel suo file (se le modifiche sono salvate) e il suo recupero si chiude. Chi chiama ha già chiesto conferma
 * se c'erano modifiche. Rende `false` se non si può (si sta salvando). Chiusa l'ultima scheda ne nasce una nuova con un documento vuoto.
 */
export function closeDoc(id: string, keep?: HistoryIo): boolean {
  if (hooks.saving()) return false;
  const back = id !== ws.active ? ws.active : null; // chiudere una scheda dietro non cambia quella che si guarda
  if (back && !switchTo(id)) return false;
  hooks.stop();
  void releaseLock(st.file?.source ?? null);
  void recovery.closed(docKey());
  void closeAndKeep(keep);
  const next = closeTab(ws, id, true).w;
  if (!next.tabs.length) {
    const nid = nextId();
    putContext(blankContext(nid));
    ws = openTab(next, fresh(nid));
    arrive(nid);
    return true;
  }
  const want = back && next.tabs.some(x => x.id === back) ? back : next.active;
  const target = parked.get(want)!;
  parked.delete(want);
  putContext(target);
  ws = want === next.active ? next : { ...next, active: want };
  arrive(want);
  return true;
}

/** Sposta una scheda nella barra: l'ordine è solo della barra, i documenti restano come sono. */
export function moveDoc(id: string, to: number): void { ws = moveTab(ws, id, to); }

/**
 * Prepara il posto per un documento che sta per arrivare (aperto o nuovo): se quello davanti è intatto lo sostituisce, e la sua cronologia e il suo recupero
 * si chiudono come prima; altrimenti ne nasce una scheda nuova e il documento di prima resta dov'era. Lancia, prima di toccare nulla, se si sta salvando.
 */
export function makeRoom(keep?: HistoryIo): void {
  if (isPristine()) { void recovery.closed(docKey()); void closeAndKeep(keep); return; }
  if (!openNew()) throw new Error(t("doctab.busy"));
}

/** L'applicazione si chiude: ogni documento affida la sua cronologia al file e chiude il suo recupero. */
export async function closeAll(keep?: HistoryIo): Promise<void> {
  hooks.stop();
  parked.set(ws.active, takeContext(ws.active));
  const jobs: Promise<unknown>[] = [];
  for (const ctx of parked.values()) {
    putContext(ctx);
    jobs.push(closeAndKeep(keep), recovery.closed(docKey()));
  }
  await Promise.all(jobs);
}
