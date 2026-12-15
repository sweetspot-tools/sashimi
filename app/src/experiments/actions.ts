// I comandi degli esperimenti (Spec 004): ognuno è un solo passo annullabile e passa dagli stessi `runExperiment` e `applySwitch`.
import { form } from "../dialogs";
import { player } from "../player";
import * as S from "../state";
import { st } from "../state";
import { consolidate } from "./consolidate";
import { changeCombination } from "./combination";
import { createAlternative, createGroup, extendGroup, removeAlternative, renameAlternative } from "./lifecycle";
import { applySwitch } from "./playback";
import { scopeFromSelection } from "./scope";
import { groupsAt, labelOf, step } from "./selector";
import { ex } from "./store";
import type { Group, Scope } from "./types";

/** Chi firma il consolidamento finché il documento non ha utenti (Spec 003). */
const AUTHOR = "locale";

/** Il gruppo su cui agiscono i comandi: il più stretto attorno al cursore. */
export const groupHere = (): Group | undefined => groupsAt(S.workingSong(), ex.exp, st.cur)[0];

/** Da fermi il cambio è subito; durante la riproduzione aspetta il punto sicuro e lo applica il lettore. */
export function switchTo(groupId: string, altId: string): void {
  if (player.queueSwitch(groupId, altId) === "immediate") applySwitch(groupId, altId);
  else S.refresh();
}

/** Selezione su più battute: tutte le tracce. Dentro una battuta: la traccia corrente. Senza selezione: la battuta del cursore. */
function scopeNow(): Scope {
  const song = S.workingSong(), a = st.anchor;
  if (!a) return scopeFromSelection(song, st.cur, null, "measures");
  return scopeFromSelection(song, st.cur, a, a.bar !== st.cur.bar ? "measures" : undefined);
}

/** Con una selezione nasce un gruppo; senza, e dentro un ambito, nasce una nuova alternativa del gruppo. La nuova diventa quella attiva. */
export function newExperiment(): void {
  const g = st.anchor ? undefined : groupHere();
  const ok = S.runExperiment(g ? "Nuova alternativa" : "Nuovo esperimento", (o, e) => {
    if (g) return { original: o, exp: createAlternative(e, o, g.id).exp };
    const made = createGroup(e, o, scopeNow());
    return { original: o, exp: createAlternative(made, o, made.groups[made.groups.length - 1].id).exp };
  });
  if (ok && st.anchor) { st.anchor = null; S.refresh(); }
}

export function stepExperiment(dir: 1 | -1): void {
  const g = groupHere();
  if (g && g.alternatives.length) switchTo(g.id, step(ex.exp, g.id, dir, player.queued?.groupId === g.id ? player.queued.altId : undefined));
}

/** Sceglie l'alternativa da un elenco, per chi non usa il selettore. */
export function chooseExperiment(): void {
  const g = groupHere();
  if (!g) return;
  const opts: [string, string][] = [["original", "Originale"], ...g.alternatives.map((a): [string, string] => [a.id, a.name ? `${a.label} ${a.name}` : a.label])];
  form("Scegli alternativa", [{ id: "alt", label: "Alternativa", value: g.active, options: opts }], v => switchTo(g.id, v.alt), "Attiva");
}

/** Applica senza consolidare: riattiva l'ultima alternativa quando si è tornati all'Originale; non cambia mai l'Originale e non chiude il gruppo. */
export function applyExperiment(): void {
  const g = groupHere(), last = g?.alternatives[g.alternatives.length - 1];
  if (g && last && g.active === "original") switchTo(g.id, last.id);
}

export function consolidateActive(): void {
  const g = groupHere();
  if (!g || g.active === "original") return;
  const label = labelOf(g), run = (resolve: Parameters<typeof consolidate>[4]) => S.runExperiment(`Consolida ${g.name} ${label}`, (o, e) => {
    const r = consolidate(o, e, g.id, g.active, resolve, AUTHOR);
    if ("conflicts" in r) throw new Error("Conflitti da risolvere");
    return r;
  });
  const probe = consolidate(ex.original, ex.exp, g.id, g.active, () => undefined, AUTHOR);
  if (!("conflicts" in probe)) return void run(() => "original");
  const n = probe.conflicts.length;
  S.ask("Consolida", `${n === 1 ? "Una modifica dell'Originale confligge" : `${n} modifiche dell'Originale confliggono`} con l'alternativa ${label}. Applico l'alternativa su tutte? Si può annullare.`, "Applica l'alternativa", () => void run(() => "alternative"));
}

/** Allarga l'ambito del gruppo fino a comprendere la selezione. Si può solo aggiungere. */
export function extendScope(): void {
  const g = groupHere();
  if (!g || !st.anchor) return;
  const song = S.workingSong(), pick = scopeFromSelection(song, st.cur, st.anchor, "measures");
  const at = (id: string) => song.bars.findIndex(b => b.id === id);
  const lo = Math.min(at(g.scope.fromBar), at(pick.fromBar)), hi = Math.max(at(g.scope.toBar), at(pick.toBar));
  const to: Scope = { ...g.scope, kind: "measures", fromBar: song.bars[lo].id!, toBar: song.bars[hi].id! };
  delete to.fromTick; delete to.toTick;
  if (S.runExperiment("Estendi ambito", (o, e) => ({ original: o, exp: extendGroup(e, o, g.id, to, song) }))) { st.anchor = null; S.refresh(); }
}

export function renameActive(): void {
  const g = groupHere(), a = g?.alternatives.find(x => x.id === g.active);
  if (!g || !a) return;
  form("Rinomina alternativa", [{ id: "name", label: "Nome", value: a.name ?? "" }], v => void S.runExperiment("Rinomina alternativa", (o, e) => ({ original: o, exp: renameAlternative(e, g.id, a.id, v.name) })), "Rinomina");
}

export function deleteActive(): void {
  const g = groupHere(), a = g?.alternatives.find(x => x.id === g.active);
  if (!g || !a) return;
  S.ask("Elimina alternativa", `Eliminare ${a.label}${a.name ? ` ${a.name}` : ""}? Si può annullare.`, "Elimina", () => void S.runExperiment("Elimina alternativa", (o, e) => ({ original: o, exp: removeAlternative(e, g.id, a.id) })));
}

/** Ogni gruppo torna all'Originale in un solo passo. */
export const allOriginals = (): boolean =>
  S.runExperiment("Tutti gli Originali", (o, e) => ({ original: o, exp: changeCombination(e, Object.fromEntries(e.groups.map(g => [g.id, "original"])), AUTHOR).exp }));
