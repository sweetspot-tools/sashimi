// Il filo che lega l'assistente al programma: apre la finestra, invia una richiesta, apre la revisione. Parte solo da un comando dell'utente.
import { choiceDialog, message } from "../dialogs";
import { ensureIds, Song } from "../model";
import { sectionAt, st } from "../state";
import { configured, loadConfig } from "./config";
import { ConnectorConfig, destinationOf } from "./connector";
import { ComposerState, includeFrom, openComposer, requestNewTrack } from "./composer";
import { showComposer } from "./composer-ui";
import { Conversation, newConversation } from "./conversation";
import { experimentsPort } from "./experiments-port";
import { auditionSource } from "./audition";
import { requestProposals } from "./flow";
import { Mode } from "./modes";
import { Position } from "./scope";
import { loadProfile, toBlock } from "./profile";
import { openReview } from "./review-ui";
import { openAssistSettings } from "./settings-ui";
import { Identity, associate, changeStore, identityOf, loadStore, remember, sessionKey } from "./store";
import { tabs as docTabs } from "../docs";

let session: { key: string; id: Identity | null; conv: Conversation } | null = null;

const position = (): Position => {
  const [from, to] = sectionAt(st.cur.bar);
  return { bar: st.cur.bar, anchor: st.anchor ? st.anchor.bar : null, section: { from, to } };
};

/** La conversazione di questo brano: quella ricordata sul dispositivo se c'è, altrimenti una nuova. Un'associazione dubbia si chiede. */
async function conversationFor(song: Song): Promise<Conversation> {
  const id = identityOf(st.file ? { name: st.file.name, format: st.file.format, source: st.file.source as never } : null);
  const key = sessionKey(id, docTabs().active);
  if (session?.key === key) return session.conv;
  let conv = newConversation(song);
  if (id) {
    const store = await loadStore().catch(() => null);
    const found = store ? associate(store, id) : { status: "none" as const };
    if (found.status === "found") conv = found.conversations[found.conversations.length - 1];
    else if (found.status === "ambiguous" && store) {
      const yes = await choiceDialog<"yes" | "no">("Storia dell'assistente", "<p>Questo file somiglia a uno già visto. Riprendo la sua storia con l'assistente?</p>", [["no", "No, parti da zero"], ["yes", "Sì, riprendi", true]], "no");
      if (yes === "yes") {
        const { confirmAssociation } = await import("./store");
        const next = await changeStore(s => confirmAssociation(s, id, found.candidates[0]));
        const again = associate(next, id);
        if (again.status === "found") conv = again.conversations[again.conversations.length - 1];
      }
    }
  }
  session = { key, id, conv };
  return conv;
}
const keep = (conv: Conversation) => {
  if (!session) return;
  session.conv = conv;
  if (session.id) void changeStore(s => remember(s, session!.id!, [conv])).catch(e => {
    if (unsaved) return;
    unsaved = true; // una volta sola per apertura: la cronologia di questa sessione resta, ma non sul disco
    void message("Assistente", `Non riesco a salvare la cronologia delle proposte: ${String(e instanceof Error ? e.message : e)}`);
  });
};
let unsaved = false, busy = false;

export interface OpenOptions { mode?: Mode; reviseOf?: string }

/** Il comando "Assistente…": mostra ciò che verrà inviato, e solo dopo un clic su Invia manda la richiesta. */
export async function openAssistant(opts: OpenOptions = {}): Promise<void> {
  if (busy) return void message("Assistente", "Una richiesta è già in corso: aspetta la risposta.");
  busy = true;
  try { await run(opts); } finally { busy = false; }
}

async function run(opts: OpenOptions): Promise<void> {
  const cfg = loadConfig();
  if (!configured()) return void openAssistSettings();
  const saved = await loadProfile().catch(() => null);
  if (saved && !saved.onboarded) await (await import("./profile-ui")).openProfile(undefined, true); // il primo passo si offre una volta e si può saltare
  const profile = (await loadProfile().catch(() => saved))?.profile;
  ensureIds(st.song); // come per gli esperimenti: ogni riferimento a una battuta passa dalla sua identità
  const conv = await conversationFor(st.song), destinations = cfg.connectors.map(destinationOf), pos = position();
  const revising = opts.reviseOf ? conv.previews.find(p => p.id === opts.reviseOf) : undefined;
  const seen: Song = revising ? auditionSource(st.song, revising, revising.changes.map(c => c.id), "preview") : st.song;
  const opened = openComposer(conv, seen, pos, destinations, { mode: opts.mode, hasProfile: !!profile && !!toBlock(profile, true) });
  const initial = revising ? includeFrom(opened, st.song.tracks.length, seen.tracks.length - st.song.tracks.length) : opened; // le tracce aggiunte dalla versione rivista si vedono e si riscrivono
  const chosen: ComposerState | null = await showComposer(initial, { song: seen, pos, presets: cfg.presets, destinations });
  if (!chosen) return;
  const connector: ConnectorConfig | undefined = cfg.connectors.find(c => c.id === chosen.destination?.id);
  if (!connector) return void message("Assistente", "La destinazione scelta non c'è più.");
  try {
    const out = await requestProposals({ conv, state: chosen, song: st.song, contextSong: seen === st.song ? undefined : seen, presets: cfg.presets, profile: profile ? toBlock(profile, true) : undefined, connector, reviseOf: revising?.id });
    keep(out.conv);
    if (!out.previews.length) return void message("Assistente", `${out.conv.messages[out.conv.messages.length - 1].text}${out.diagnostics.length ? `. Scartate ${out.diagnostics.length} operazioni.` : ""}`);
    openReview(out.conv, out.previews[0], { experiments: experimentsPort(), diagnostics: out.diagnostics, revise: id => void openAssistant({ reviseOf: id }) });
  } catch (e) {
    void message("Assistente", String(e instanceof Error ? e.message : e));
  }
}

if (import.meta.env?.DEV) {
  // solo per le prove nel browser: una risposta del modello già pronta passa dalla stessa convalida e dalla stessa revisione
  Object.assign(window, { __aiFixture: { async review(candidates: unknown, mode?: Mode) {
    ensureIds(st.song);
    const conv = newConversation(st.song), pos = position(), dest = { id: "fixture", label: "Prova", host: "localhost", local: true };
    const state = mode === "wholeSong" ? openComposer(conv, st.song, pos, [dest], { mode }) : requestNewTrack(openComposer(conv, st.song, pos, [dest]), "bass", "Basso", { from: 0, to: 1 });
    const out = await requestProposals({ conv, state, song: st.song, presets: [], profile: undefined, connector: { id: "fixture", kind: "local", label: "Prova", baseUrl: "http://localhost:1", model: "m" }, send: async () => ({ candidates }) });
    if (out.previews.length) openReview(out.conv, out.previews[0], { experiments: experimentsPort(), diagnostics: out.diagnostics });
    return { previews: out.previews.length, diagnostics: out.diagnostics };
  } } });
}
