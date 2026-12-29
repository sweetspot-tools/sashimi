// "Cartella musicale": suggerimenti dai tag dei file audio di una cartella che la musicista sceglie nella finestra del sistema.
// La pagina non indica nessun percorso. Si leggono solo i tag e ciò che torna entra nel profilo solo se lo si sceglie (Task 17).
import { invoke, isTauri } from "@tauri-apps/api/core";
import { ImportPort, Suggestion } from "./profile";

const LIMIT = 30;

export function folderPort(): ImportPort {
  return {
    available: () => isTauri(),
    async fetch(): Promise<Suggestion[]> {
      const rows = await invoke<unknown>("assist_scan_folder", { limit: LIMIT });
      if (!Array.isArray(rows)) return [];
      const out: Suggestion[] = [];
      for (const r of rows) {
        const o = r as { kind?: unknown; name?: unknown } | null;
        if (!o || (o.kind !== "artist" && o.kind !== "genre") || typeof o.name !== "string" || !o.name.trim()) continue;
        out.push({ source: "folder", kind: o.kind, name: o.name.trim() });
      }
      return out;
    },
  };
}
