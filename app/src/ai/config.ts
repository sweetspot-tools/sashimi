// Le connessioni e i preset personali, sul dispositivo. Qui non c'è mai una chiave: quelle stanno nell'archivio sicuro del sistema.
import { ConnectorConfig, destinationOf } from "./connector";
import { Preset, validatePreset } from "./modes";

export interface AssistConfig { version: 1; connectors: ConnectorConfig[]; presets: Preset[]; /** Suggerimenti dai tag di una cartella di musica: spenti finché non si accendono. */ folderSuggestions: boolean }
const KEY = "sashimi.assist.config";
const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const emptyConfig = (): AssistConfig => ({ version: 1, connectors: [], presets: [], folderSuggestions: false });

function checkConnector(c: ConnectorConfig): string | null {
  if (!c || typeof c !== "object") return "Connessione non valida";
  if (typeof c.id !== "string" || !ID.test(c.id)) return "Nome della connessione non valido";
  if (c.kind !== "local" && c.kind !== "anthropic") return "Tipo di connessione sconosciuto";
  if (typeof c.label !== "string" || !c.label.trim()) return "La connessione ha bisogno di un nome da mostrare";
  if (typeof c.model !== "string" || !c.model.trim()) return "Indica il modello";
  if (c.kind === "local" && (typeof c.baseUrl !== "string" || destinationOf(c).host === "indirizzo non valido")) return "L'indirizzo del modello non è valido";
  return null;
}
/** Solo i campi noti: una connessione non porta mai altro con sé, e nessuna chiave. */
const clean = (c: ConnectorConfig): ConnectorConfig => ({ id: c.id, kind: c.kind, label: c.label.trim(), ...(c.kind === "local" ? { baseUrl: c.baseUrl!.trim() } : {}), model: c.model.trim() });

export function parseConfig(text: string | null): AssistConfig {
  if (!text) return emptyConfig();
  let v: unknown;
  try { v = JSON.parse(text); } catch { return emptyConfig(); }
  const o = v as Partial<AssistConfig> | null;
  if (!o || o.version !== 1) return emptyConfig();
  const connectors = (Array.isArray(o.connectors) ? o.connectors : []).filter(c => !checkConnector(c)).map(clean);
  const presets = (Array.isArray(o.presets) ? o.presets : []).filter(p => !validatePreset(p)).map(p => ({ name: p.name.trim(), mode: p.mode, instructions: p.instructions }));
  return { version: 1, connectors, presets, folderSuggestions: o.folderSuggestions === true };
}
export const loadConfig = (): AssistConfig => parseConfig(localStorage.getItem(KEY));
export const saveConfig = (c: AssistConfig): void => localStorage.setItem(KEY, JSON.stringify(c));
/** C'è almeno una connessione: senza, l'assistente non ha dove mandare nulla. */
export const configured = (): boolean => loadConfig().connectors.length > 0;

export function upsertConnector(c: AssistConfig, n: ConnectorConfig): AssistConfig {
  const bad = checkConnector(n);
  if (bad) throw new Error(bad);
  const k = clean(n);
  return { ...c, connectors: c.connectors.some(x => x.id === k.id) ? c.connectors.map(x => (x.id === k.id ? k : x)) : [...c.connectors, k] };
}
/** Il punto d'arrivo di una connessione: il tipo e, per una locale, schema, host e porta. */
const originOf = (c: ConnectorConfig): string => {
  if (c.kind === "anthropic") return "anthropic";
  try { return new URL((c.baseUrl ?? "").trim()).origin; } catch { return "?"; }
};
/** La chiave salvata con un nome vale solo per dove è stata data: se la connessione cambia destinazione, la chiave non la segue. */
export const keepsKey = (old: ConnectorConfig | undefined, next: ConnectorConfig): boolean => !old || (old.kind === next.kind && originOf(old) === originOf(next));
export const removeConnector = (c: AssistConfig, id: string): AssistConfig => ({ ...c, connectors: c.connectors.filter(x => x.id !== id) });
export function upsertPreset(c: AssistConfig, p: Preset): AssistConfig {
  const bad = validatePreset(p);
  if (bad) throw new Error(bad);
  const k = { name: p.name.trim(), mode: p.mode, instructions: p.instructions };
  return { ...c, presets: c.presets.some(x => x.name === k.name) ? c.presets.map(x => (x.name === k.name ? k : x)) : [...c.presets, k] };
}
export const removePreset = (c: AssistConfig, name: string): AssistConfig => ({ ...c, presets: c.presets.filter(p => p.name !== name) });

export const setFolderSuggestions = (c: AssistConfig, on: boolean): AssistConfig => ({ ...c, folderSuggestions: on });
