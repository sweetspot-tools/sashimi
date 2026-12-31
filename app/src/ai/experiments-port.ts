// "Salva come alternativa" sugli esperimenti veri (Spec 004): ogni salvataggio è un solo passo annullabile e non tocca l'Originale.
import { Song } from "../model";
import { st } from "../state";
import { diff } from "../experiments/changes";
import { createAlternative, createGroup, extendGroup, renameAlternative, baseSong } from "../experiments/lifecycle";
import { ex, runExperiment, workingSong } from "../experiments/store";
import type { Experiments, Scope } from "../experiments/types";
import { ExperimentsPort, movedSince } from "./alternative";
import { BarRange } from "./scope";

const barIndex = (s: Song, id: string) => s.bars.findIndex(b => b.id === id);
const trackIndex = (s: Song, id: string) => s.tracks.findIndex(t => t.id === id);

function scopeFor(o: Song, range: BarRange, tracks: number[]): Scope {
  const all = tracks.length === o.tracks.length;
  return { kind: all ? "measures" : "tracks-range", fromBar: o.bars[range.from].id!, toBar: o.bars[range.to].id!, tracks: all ? "all" : tracks.map(i => o.tracks[i].id) };
}

export function experimentsPort(): ExperimentsPort {
  return {
    groups: () => ex.exp.groups.map(g => ({
      id: g.id,
      scope: { from: barIndex(ex.original, g.scope.fromBar), to: barIndex(ex.original, g.scope.toBar) },
      tracks: g.scope.tracks === "all" ? ex.original.tracks.map((_, i) => i) : g.scope.tracks.map(id => trackIndex(ex.original, id)),
      alternatives: g.alternatives.map(a => ({ label: a.label, ...(a.name ? { name: a.name } : {}) })),
    })),
    save(group, scope, result, name, base, previewBase) {
      const o = ex.original;
      if (scope.tracks.some(i => i < 0 || i >= o.tracks.length)) throw new Error("Una traccia nuova non può stare in un'alternativa: applica prima la proposta, poi salva l'alternativa");
      if (scope.range.from < 0 || scope.range.to >= o.bars.length || scope.range.from > scope.range.to) throw new Error("L'ambito non è nel brano");
      const moved = previewBase ? movedSince(previewBase, o, scope) : null;
      if (moved) throw new Error(`Il brano è cambiato dopo la proposta: ${moved}. Applicala invece, oppure chiedine una nuova`);
      let label = "";
      const ok = runExperiment("Assistente: alternativa", (orig, e) => {
        let exp: Experiments = e, gid = group;
        const wanted = scopeFor(orig, scope.range, scope.tracks);
        if (!gid) { exp = createGroup(exp, orig, wanted); gid = exp.groups[exp.groups.length - 1].id; }
        else {
          const g = exp.groups.find(x => x.id === gid);
          if (!g) throw new Error("Il gruppo di esperimenti non esiste più");
          exp = extendGroup(exp, orig, gid, wanted, workingSong());
        }
        const g = exp.groups.find(x => x.id === gid)!;
        const parent = base === undefined ? undefined : g.alternatives.find(a => a.label === base)?.id;
        if (base !== undefined && !parent) throw new Error("L'alternativa di partenza non esiste più");
        const made = createAlternative(exp, orig, gid!, parent ?? "original");
        const group2 = made.exp.groups.find(x => x.id === gid)!, changes = diff(baseSong(orig, group2), result, group2.scope);
        exp = { groups: made.exp.groups.map(x => (x.id === gid ? { ...x, alternatives: x.alternatives.map(a => (a.id === made.id ? { ...a, changes } : a)) } : x)) };
        if (name.trim()) exp = renameAlternative(exp, gid!, made.id, name.trim());
        label = exp.groups.find(x => x.id === gid)!.alternatives.find(a => a.id === made.id)!.label;
        return { original: orig, exp };
      });
      if (!ok) throw new Error(st.hint || "Non è stato possibile salvare l'alternativa");
      return { label };
    },
  };
}
