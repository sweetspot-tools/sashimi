// Confrontare e unire dalla finestra "Il file è cambiato": legge il file com'è sul disco e lo porta nel confronto o tra le modifiche ricevute.
import { invoke } from "@tauri-apps/api/core";
import { Song, ensureIds } from "../model";
import * as S from "../state";
import { openCompare } from "./compareView";
import { receiveFromDisk } from "./reviewPanel";
import { T } from "./strings";

/** Il brano com'è sul disco. Si legge soltanto: il lavoro aperto non cambia. */
async function readDisk(path: string): Promise<Song> {
  const o = await invoke<{ song: Song }>("open_path", { path });
  ensureIds(o.song);
  return o.song;
}

export async function compareWithDisk(path: string): Promise<void> {
  openCompare(S.originalNow(), await readDisk(path), [T.myWork, T.fromDisk]);
}

export async function mergeWithDisk(path: string): Promise<void> {
  receiveFromDisk(await readDisk(path));
}
