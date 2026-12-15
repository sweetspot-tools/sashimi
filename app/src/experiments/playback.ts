// Il collegamento tra il lettore e gli esperimenti: cosa suonerebbe con un'altra alternativa attiva, e come si applica il cambio.
import type { SwitchPlan } from "../audio";
import { setActive } from "./lifecycle";
import { ex, runExperiment, workingSong } from "./store";
import { workingView } from "./view";

/** Il brano con `altId` attivo in `groupId`, e l'ambito del gruppo in battute del brano che suona adesso. `null` se il cambio non è possibile. */
export function switchPlan(groupId: string, altId: string): SwitchPlan | null {
  const g = ex.exp.groups.find(x => x.id === groupId);
  if (!g) return null;
  try {
    const target = workingView(ex.original, setActive(ex.exp, groupId, altId)), now = workingSong();
    const from = now.bars.findIndex(b => b.id === g.scope.fromBar), to = now.bars.findIndex(b => b.id === g.scope.toBar);
    return { target, scope: from >= 0 && to >= from ? { fromBar: from, toBar: to } : { fromBar: 0, toBar: now.bars.length - 1 } };
  } catch { return null; }
}

/** Attiva l'alternativa come un solo passo annullabile. Ritorna false se la combinazione non è compatibile. */
export const applySwitch = (groupId: string, altId: string): boolean =>
  runExperiment("Cambia alternativa", (o, e) => ({ original: o, exp: setActive(e, groupId, altId) }));
