// Connessioni e preset dell'assistente. La chiave si scrive qui e va dritta nell'archivio sicuro del sistema: non entra in nessun dato salvato.
import { dialogHost, h } from "../dialogs";
import { AssistConfig, keepsKey, loadConfig, removeConnector, removePreset, saveConfig, setFolderSuggestions, upsertConnector, upsertPreset } from "./config";
import { deleteSecret, hasSecret, setSecret } from "./connector";
import { MODE_LABEL, STANDARD } from "./modes";

export async function openAssistSettings(onDone?: () => void): Promise<void> {
  const d = dialogHost();
  let cfg: AssistConfig = loadConfig(), said = "";
  const keys = new Map<string, boolean>();
  const refresh = async () => { for (const c of cfg.connectors) keys.set(c.id, await hasSecret(c.id).catch(() => false)); };
  await refresh();
  const render = () => {
    d.className = "wide ai-settings";
    d.innerHTML = `<form method="dialog"><h2>Impostazioni assistente</h2>
      <section aria-label="Connessioni"><h3>Connessioni</h3>
      ${cfg.connectors.length ? `<ul>${cfg.connectors.map(c => `<li>${h(c.label)} <span class="note">${c.kind === "local" ? h(c.baseUrl ?? "") : "Anthropic"}, modello ${h(c.model)}, ${keys.get(c.id) ? "chiave salvata" : "senza chiave"}</span> <button type="button" data-rm-conn="${h(c.id)}">Rimuovi</button></li>`).join("")}</ul>` : `<p class="note">Nessuna connessione. Senza, l'assistente resta spento e il resto del programma non cambia.</p>`}
      <fieldset><legend>Aggiungi una connessione</legend>
      <label>Nome<input id="ai-c-id" value=""></label>
      <label>Tipo<select id="ai-c-kind"><option value="local">Modello sul mio computer</option><option value="anthropic">Anthropic</option></select></label>
      <label>Etichetta<input id="ai-c-label" value=""></label>
      <label>Indirizzo (solo modello locale)<input id="ai-c-url" value="http://localhost:11434"></label>
      <label>Modello<input id="ai-c-model" value=""></label>
      <label>Chiave (opzionale per un modello locale)<input id="ai-c-key" type="password" autocomplete="off" value=""></label>
      <button type="button" data-add-conn>Aggiungi</button></fieldset></section>
      <section aria-label="Profilo"><h3>Profilo musicale</h3><button type="button" data-profile>Apri il profilo…</button>
      <label class="check"><input type="checkbox" id="ai-folder"${cfg.folderSuggestions ? " checked" : ""}> Suggerisci artisti e generi dai tag di una cartella di musica (legge solo i tag, solo dopo un tuo clic)</label></section>
      <section aria-label="Preset"><h3>Preset personali</h3>
      ${cfg.presets.length ? `<ul>${cfg.presets.map(p => `<li>${h(p.name)} <span class="note">da ${h(MODE_LABEL[p.mode])}</span> <button type="button" data-rm-preset="${h(p.name)}">Rimuovi</button></li>`).join("")}</ul>` : ""}
      <fieldset><legend>Nuovo preset</legend>
      <label>Nome<input id="ai-p-name" value=""></label>
      <label>Deriva da<select id="ai-p-mode">${STANDARD.map(m => `<option value="${m}">${h(MODE_LABEL[m])}</option>`).join("")}</select></label>
      <label>Istruzioni<textarea id="ai-p-text" rows="3"></textarea></label>
      <button type="button" data-add-preset>Aggiungi preset</button></fieldset></section>
      ${said ? `<p class="note warn" role="alert">${h(said)}</p>` : ""}
      <div class="actions"><button type="button" class="primary" data-close>Chiudi</button></div></form>`;
  };
  const val = (id: string) => (d.querySelector<HTMLInputElement>(`#${id}`)?.value ?? "");
  const guard = async (fn: () => Promise<void> | void) => { try { said = ""; await fn(); } catch (e) { said = String(e instanceof Error ? e.message : e); } await refresh(); render(); };
  const onChange = (ev: Event) => {
    const t = ev.target as HTMLInputElement;
    if (t.id === "ai-folder") { cfg = setFolderSuggestions(cfg, t.checked); saveConfig(cfg); }
  };
  const onClick = (ev: Event) => {
    const t = (ev.target as HTMLElement).closest<HTMLElement>("button");
    if (!t) return;
    if (t.hasAttribute("data-close")) return d.close();
    if (t.hasAttribute("data-profile")) { d.close(); return void import("./profile-ui").then(m => m.openProfile()); }
    if (t.dataset.rmConn) return void guard(async () => { const id = t.dataset.rmConn!; /* se la chiave non si cancella, la connessione resta e il guasto si dice */ await deleteSecret(id); cfg = removeConnector(cfg, id); saveConfig(cfg); });
    if (t.dataset.rmPreset) return void guard(() => { cfg = removePreset(cfg, t.dataset.rmPreset!); saveConfig(cfg); });
    if (t.hasAttribute("data-add-conn")) return void guard(async () => {
      const kind = val("ai-c-kind") as "local" | "anthropic", id = val("ai-c-id").trim(), key = val("ai-c-key");
      const next = upsertConnector(cfg, { id, kind, label: val("ai-c-label"), ...(kind === "local" ? { baseUrl: val("ai-c-url") } : {}), model: val("ai-c-model") });
      if (!keepsKey(cfg.connectors.find(x => x.id === id), next.connectors.find(x => x.id === id)!)) await deleteSecret(id); // la chiave di un altro destinatario non segue il nome
      if (key) await setSecret(id, key);
      cfg = next; saveConfig(cfg);
      const k = d.querySelector<HTMLInputElement>("#ai-c-key"); if (k) k.value = "";
    });
    if (t.hasAttribute("data-add-preset")) return void guard(() => { cfg = upsertPreset(cfg, { name: val("ai-p-name"), mode: val("ai-p-mode") as never, instructions: val("ai-p-text") }); saveConfig(cfg); });
  };
  d.addEventListener("click", onClick);
  d.addEventListener("change", onChange);
  d.onclose = () => { d.removeEventListener("click", onClick); d.removeEventListener("change", onChange); document.getElementById("score-scroll")?.focus({ preventScroll: true }); onDone?.(); };
  render();
  d.showModal();
}
