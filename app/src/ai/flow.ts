// Dalla richiesta mostrata alle anteprime: compone, invia una volta, legge la risposta come dato non fidato e tiene solo ciò che la convalida lascia passare.
// Non tocca il brano né l'editor: il risultato è una conversazione nuova con anteprime locali da rivedere.
import { Song } from "../model";
import { ComposerState, compose } from "./composer";
import { ConnectorConfig, send as sendRequest } from "./connector";
import { Conversation, addMessage, addRevision, setTrackFilter } from "./conversation";
import { MODE_LABEL, Preset, ProfileBlock } from "./modes";
import { Preview, buildPreview } from "./preview";
import { Diagnostic, parseResponse, validate } from "./proposal";

export interface FlowInput {
  conv: Conversation; state: ComposerState; presets: Preset[]; profile: ProfileBlock | undefined; connector: ConnectorConfig;
  /** Il brano su cui si propone: le anteprime restano ancorate a questo. */
  song: Song;
  /** Ciò che il modello vede, se non è `song` (una revisione mostra la versione che si sta rivedendo). */
  contextSong?: Song;
  /** L'anteprima che questa richiesta rivede; senza, vale quella che si sta ascoltando. */
  reviseOf?: string;
  send?: typeof sendRequest;
}
export interface FlowResult { conv: Conversation; previews: Preview[]; diagnostics: Diagnostic[] }

export async function requestProposals(i: FlowInput): Promise<FlowResult> {
  const request = compose(i.state, i.contextSong ?? i.song, i.presets, i.profile); // rifiuta ciò che non si può inviare
  const out = await (i.send ?? sendRequest)(i.connector, request, i.state.destination!.id);
  const parsed = parseResponse({ candidates: out.candidates });
  const diagnostics: Diagnostic[] = [...parsed.diagnostics];
  const refs = request.context.refs;
  let conv = setTrackFilter(i.conv, i.state.scope.tracks);
  conv = { ...conv, includeProfile: i.state.includeProfile, included: { project: i.state.notes.every(n => n.source !== "project" || n.included), song: i.state.notes.every(n => n.source !== "song" || n.included) } };
  const text = request.instruction || (request.preset ? request.preset.name : MODE_LABEL[request.mode]);
  conv = addMessage(conv, { role: "user", text, request: { mode: request.mode, instruction: request.instruction, destination: i.state.destination!.id, scope: structuredClone(i.state.scope), target: structuredClone(i.state.target) } });
  const previews: Preview[] = [];
  parsed.candidates.forEach((c, ci) => {
    const v = validate(c, i.song, i.state.target, refs, { mode: i.state.mode });
    for (const d of v.diagnostics) diagnostics.push({ ...d, candidate: ci });
    if (!v.ok.length) return;
    const taken = conv.previews.map(p => p.name);
    const p = buildPreview(i.song, { ...c, ops: v.ok }, refs, c.name, i.reviseOf, taken);
    conv = addRevision(conv, p);
    previews.push(conv.previews[conv.previews.length - 1]);
  });
  const reply = previews.length ? (out.explanation ?? `Ho preparato: ${previews.map(p => p.name).join(", ")}`) : "Nessuna proposta utilizzabile in questa risposta";
  conv = addMessage(conv, { role: "assistant", text: reply, ...(previews.length ? { preview: previews[0].id } : {}) });
  return { conv, previews, diagnostics };
}
