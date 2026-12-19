// La scala dell'interfaccia (Spec 006). Dentro l'app si chiede alla finestra web di ingrandire tutto, come fa un browser con Ctrl+più;
// fuori (prove nel browser) si usa lo zoom CSS. La partitura non cambia di dimensione: `workspace.ts:scoreZoom` divide la scala fuori dal suo zoom.
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { clampScale } from "./workspace";

let applied = 1;
/** La scala che la finestra ha davvero adesso. */
export const appliedScale = () => applied;

/** Applica la scala. Se la finestra non la accetta, resta com'era e dice perché. */
export async function applyUiScale(v: number): Promise<{ ok: true } | { ok: false; error: string }> {
  const scale = clampScale(v);
  if (scale === applied) return { ok: true };
  try {
    if (isTauri()) await getCurrentWebview().setZoom(scale);
    else document.documentElement.style.zoom = scale === 1 ? "" : String(scale);
    applied = scale;
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}
