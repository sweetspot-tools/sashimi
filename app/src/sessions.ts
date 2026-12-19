// Le schede delle composizioni aperte: l'elenco, quale è attiva e che cosa ricorda ciascuna. Nessun DOM e nessuna finestra: una scheda
// potrà un giorno stare in un'altra finestra. Il documento vero di ogni scheda è in `doccontext.ts`; qui c'è solo ciò che la scheda mostra.
import { t } from "./i18n";

export interface Session {
  id: string;
  title: string;
  /** Ha modifiche non salvate. */
  dirty: boolean;
  /** `synced`: la cronologia sta nel file; `behind`: il file è cambiato fuori; `local`: né l'uno né l'altro. */
  sync: "local" | "synced" | "behind";
  /** Modifiche ricevute da rivedere. */
  pendingReview: number;
  /** Il file del documento, se ne ha uno: serve a non aprirlo due volte. */
  path?: string | null;
  /** Ciò che la scheda ricorda mentre non è guardata. */
  track: number; scrollTop: number; zoom: number;
}
export interface Workspace { tabs: Session[]; active: string }
type Place = Pick<Session, "track" | "scrollTop" | "zoom">;
type Shown = Partial<Pick<Session, "title" | "dirty" | "sync" | "pendingReview" | "path">>;

/** Aggiunge una scheda in fondo e la rende attiva; una scheda già aperta non si aggiunge due volte, diventa solo attiva. */
export function openTab(w: Workspace, s: Session): Workspace {
  if (w.tabs.some(x => x.id === s.id)) return { ...w, active: s.id };
  return { tabs: [...w.tabs, s], active: s.id };
}

/** Una scheda ricorda dove si è lasciata, senza che cambi quella attiva: serve quando se ne apre una nuova. */
export function remember(w: Workspace, id: string, place: Place): Workspace {
  if (!w.tabs.some(x => x.id === id)) return w;
  return { ...w, tabs: w.tabs.map(x => (x.id === id ? { ...x, track: place.track, scrollTop: place.scrollTop, zoom: place.zoom } : x)) };
}

/** Rende attiva una scheda. `leaving` è dove si trovava chi si lascia: lo ricorda lei. Verso la scheda già attiva, o una che non c'è, non cambia nulla. */
export function activate(w: Workspace, id: string, leaving: Place): Workspace {
  if (id === w.active || !w.tabs.some(x => x.id === id)) return w;
  return { tabs: w.tabs.map(x => (x.id === w.active ? { ...x, track: leaving.track, scrollTop: leaving.scrollTop, zoom: leaving.zoom } : x)), active: id };
}

/**
 * Chiude una scheda. Con modifiche non salvate non la chiude se `confirmed` è falso e dice che serve la conferma (`needsSave`): la stessa `w`.
 * Chiusa la scheda attiva, diventa attiva quella che ne ha preso il posto, o la precedente se era l'ultima.
 */
export function closeTab(w: Workspace, id: string, confirmed: boolean): { w: Workspace; needsSave: boolean } {
  const i = w.tabs.findIndex(x => x.id === id);
  if (i < 0) return { w, needsSave: false };
  if (w.tabs[i].dirty && !confirmed) return { w, needsSave: true };
  const tabs = w.tabs.filter(x => x.id !== id);
  const active = id !== w.active ? w.active : tabs[Math.min(i, tabs.length - 1)]?.id ?? "";
  return { w: { tabs, active }, needsSave: false };
}

/** Sposta una scheda nella posizione data (si ferma agli estremi). */
export function moveTab(w: Workspace, id: string, to: number): Workspace {
  const from = w.tabs.findIndex(x => x.id === id);
  if (from < 0 || !Number.isFinite(to)) return w;
  const at = Math.max(0, Math.min(w.tabs.length - 1, Math.trunc(to)));
  if (at === from) return w;
  const tabs = [...w.tabs], [tab] = tabs.splice(from, 1);
  tabs.splice(at, 0, tab);
  return { ...w, tabs };
}

/** Aggiorna ciò che la barra mostra di una scheda; non tocca ciò che la scheda ricorda. Se nulla cambia rende la stessa `w`. */
export function refreshTab(w: Workspace, id: string, shown: Shown): Workspace {
  const i = w.tabs.findIndex(x => x.id === id);
  if (i < 0) return w;
  const cur = w.tabs[i], next = { ...cur, ...(["title", "dirty", "sync", "pendingReview", "path"] as const).reduce((o, k) => (shown[k] === undefined ? o : { ...o, [k]: shown[k] }), {}) };
  if (next.title === cur.title && next.dirty === cur.dirty && next.sync === cur.sync && next.pendingReview === cur.pendingReview && next.path === cur.path) return w;
  return { ...w, tabs: w.tabs.map((x, k) => (k === i ? next : x)) };
}

/** Il nome della scheda per chi non vede i simboli: titolo, poi ciò che la scheda segnala. Nessuna parola sul deposito dei file. */
export function tabLabel(s: Session): string {
  const parts = [s.title || t("doctab.untitled")];
  if (s.dirty) parts.push(t("doctab.unsaved"));
  if (s.sync === "behind") parts.push(t("doctab.behind"));
  else if (s.sync === "synced") parts.push(t("doctab.synced"));
  if (s.pendingReview > 0) parts.push(t("doctab.review").replace("{n}", String(s.pendingReview)));
  return parts.join(", ");
}
