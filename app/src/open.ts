// Apertura dei file: la lettura avviene nel core Rust, qui si mostra il risultato.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import * as S from "./state";
import { st } from "./state";
import { Song, ensureIds } from "./model";
import { linkTwins } from "./sections";
import type { SourceProfile } from "./score";
import type { OpaqueBlock } from "./opaque";
import { confirmDialog, message } from "./dialogs";
import { player } from "./player";
import { resetSession } from "./savefile";

/** Quello che il core restituisce: il brano, da dove viene e che cosa non si è potuto portare. `opaque` sono i dati non interpretati di un file nativo. */
export interface Opened { name: string; song: Song; format: string; issues: S.Issue[]; source: SourceProfile; opaque?: OpaqueBlock[] }

export function load(o: Opened) {
  if (player.playing) player.stop();
  player.loop = null;
  resetSession();
  if (!o.song.title) o.song.title = o.name.replace(/\.[^.]+$/, "");
  ensureIds(o.song);
  if (o.opaque?.length) o.song.opaque = o.opaque;
  Object.assign(st, { song: o.song, undo: [], redo: [], anchor: null, play: null, file: { name: o.name, format: o.format, issues: o.issues, source: o.source }, cur: { track: 0, bar: 0, voice: 0, beat: 0, s: 0 } });
  S.follow();
  S.refresh(true);
  const n = linkTwins(st.song, S.snap);
  if (n) { st.hint = `${n} sezioni con lo stesso nome e la stessa musica sono state collegate`; S.refresh(true); }
  S.markSaved();
}

/** Chiede conferma se ci sono modifiche non salvate. `action` completa la frase "… perderai le modifiche". */
export const guard = (action: string, ok: string, go: () => void) =>
  st.dirty ? confirmDialog("Modifiche non salvate", `${action} perderai le modifiche non salvate a «${st.song.title}». Per tenerle, annulla e salva con Ctrl+S.`, ok, go) : go();

async function run(cmd: string, args: Record<string, unknown> = {}) {
  try {
    const o = await invoke<Opened | null>(cmd, args);
    if (o) load(o);
  } catch (e) { message("Il file non si apre", String(e)); }
}

export async function openChooser() {
  if (!isTauri()) return message("Apri", "L'apertura dei file funziona nell'applicazione, non nel browser.");
  guard("Aprendo un altro brano", "Apri lo stesso", () => void run("choose_and_open"));
}

export function initOpen() {
  if (!isTauri()) return;
  void run("startup_file");
  // chiudere la finestra con modifiche non salvate chiede conferma, come aprire un altro file
  void getCurrentWindow().onCloseRequested(e => {
    if (!st.dirty) return;
    e.preventDefault();
    guard("Chiudendo Sashimi", "Chiudi lo stesso", () => void getCurrentWindow().destroy());
  });
  void getCurrentWebview().onDragDropEvent(e => {
    document.body.classList.toggle("drop", e.payload.type === "enter" || e.payload.type === "over");
    if (e.payload.type !== "drop" || !e.payload.paths.length) return;
    const path = e.payload.paths[0];
    guard(`Aprendo «${path.split(/[\\/]/).pop()}»`, "Apri lo stesso", () => void run("open_path", { path }));
  });
}
