// Apertura dei file: la lettura avviene nel core Rust, qui si mostra il risultato.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import * as S from "./state";
import { st } from "./state";
import { Song, ensureIds } from "./model";
import { linkTwins } from "./sections";
import type { SourceProfile } from "./score";
import { confirmDialog, message } from "./dialogs";
import { player } from "./player";

/** Quello che il core restituisce: il brano, da dove viene e che cosa non si è potuto portare. `opaque` lo usa il Task 12. */
export interface Opened { name: string; song: Song; format: string; issues: S.Issue[]; source: SourceProfile; opaque?: unknown[] }

export function load(o: Opened) {
  if (player.playing) player.stop();
  player.loop = null;
  if (!o.song.title) o.song.title = o.name.replace(/\.[^.]+$/, "");
  ensureIds(o.song);
  Object.assign(st, { song: o.song, undo: [], redo: [], anchor: null, play: null, dirty: false, file: { name: o.name, format: o.format, issues: o.issues, source: o.source }, cur: { track: 0, bar: 0, voice: 0, beat: 0, s: 0 } });
  S.follow();
  S.refresh(true);
  const n = linkTwins(st.song, S.snap);
  if (n) { st.hint = `${n} sezioni con lo stesso nome e la stessa musica sono state collegate`; S.refresh(true); }
}

const guard = (what: string, go: () => void) =>
  st.dirty ? confirmDialog("Modifiche non salvate", `Sashimi non sa ancora salvare: aprendo ${what} perderai le modifiche a «${st.song.title}».`, "Apri lo stesso", go) : go();

async function run(cmd: string, args: Record<string, unknown> = {}) {
  try {
    const o = await invoke<Opened | null>(cmd, args);
    if (o) load(o);
  } catch (e) { message("Il file non si apre", String(e)); }
}

export async function openChooser() {
  if (!isTauri()) return message("Apri", "L'apertura dei file funziona nell'applicazione, non nel browser.");
  guard("un altro brano", () => void run("choose_and_open"));
}

export function initOpen() {
  if (!isTauri()) return;
  void run("startup_file");
  void getCurrentWebview().onDragDropEvent(e => {
    document.body.classList.toggle("drop", e.payload.type === "enter" || e.payload.type === "over");
    if (e.payload.type !== "drop" || !e.payload.paths.length) return;
    const path = e.payload.paths[0];
    guard(`«${path.split(/[\\/]/).pop()}»`, () => void run("open_path", { path }));
  });
}
