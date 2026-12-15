// Smistamento di una modifica fatta sulla vista di lavoro: ciò che cade nell'ambito di un'alternativa attiva diventa modifica di quell'alternativa,
// il resto diventa modifica dell'Originale. Le funzioni sono pure: o restituiscono il nuovo stato, o dicono perché non si può, senza toccare nulla.
import type { Song } from "../model";
import { blocks } from "../sections";
import { ChangeError, apply, diff, eq, eqContent } from "./changes";
import { absorbFrozen, isFrozen, projectFrozen } from "./freeze";
import { LifecycleError, baseSong, extendGroup } from "./lifecycle";
import { ScopeError, expandForStructural, liveScope } from "./scope";
import type { Experiments, Group, Op, Scope } from "./types";
import { ViewError, touchedIds, workingView } from "./view";

export type Routed = { original: Song; exp: Experiments } | { needs: "expansion"; scope: Scope; groupId: string };

const fail = (why: string): never => { throw new ChangeError(why); };
const liveAlt = (g: Group) => g.alternatives.find(a => a.id === g.active);
const sameScope = (a: Scope, b: Scope) => a.fromBar === b.fromBar && a.toBar === b.toBar && a.tracks === b.tracks;

/**
 * `beforeWork` e `afterWork` sono la vista di lavoro prima e dopo la modifica; `original` e `exp` lo stato del documento prima.
 * Se la modifica è strutturale dentro un ambito che non copre il segmento intero o tutte le tracce serve estenderlo:
 * `expand` decide (senza, si restituisce `needs` e chi chiama chiede all'utente); rifiutare è un errore e non cambia nulla.
 */
export function route(original: Song, exp: Experiments, beforeWork: Song, afterWork: Song, expand?: (needed: Scope) => boolean): Routed | { error: string } {
  try { return run(original, exp, beforeWork, afterWork, expand); }
  catch (e) { if (e instanceof ChangeError || e instanceof ScopeError || e instanceof LifecycleError || e instanceof ViewError) return { error: e.message }; throw e; }
}

function run(original: Song, exp0: Experiments, before: Song, after: Song, expand?: (needed: Scope) => boolean): Routed {
  let exp = exp0;
  if (before.tracks.map(t => t.id).join() !== after.tracks.map(t => t.id).join()) fail("Con esperimenti attivi non si aggiungono, tolgono o spostano tracce: torna agli Originali");
  const kept = before.bars.filter(b => after.bars.some(x => x.id === b.id)).map(b => b.id).join(), now = after.bars.filter(b => before.bars.some(x => x.id === b.id)).map(b => b.id).join();
  if (kept !== now) fail("Con esperimenti attivi non si riordinano le battute: torna agli Originali");

  const delta = diff(before, after, { kind: "song", fromBar: before.bars[0].id!, toBar: before.bars[before.bars.length - 1].id!, tracks: "all" }, true);
  const index = new Map(before.bars.map((b, i) => [b.id!, i]));
  const all = blocks(before);

  for (let round = 0; round < 8; round++) {
    const active = exp.groups.filter(liveAlt);
    const ends = (g: Group) => { const s = liveScope(before, g); return [index.get(s.fromBar) ?? -1, index.get(s.toBar) ?? -1]; };
    /** Per una sezione collegata sotto esperimento, la battuta della definizione che corrisponde a questa; altrimenti la stessa. */
    const mapped = (g: Group, id: string): string => {
      if (g.scope.kind !== "section") return id;
      const from = index.get(g.scope.fromBar), i = index.get(id);
      const def = all.find(x => from !== undefined && from >= x.from && from <= x.to), mine = all.find(x => i !== undefined && i >= x.from && i <= x.to);
      if (!def?.link || !mine || mine === def || mine.link !== def.link || i! - mine.from > def.to - def.from) return id;
      return before.bars[def.from + (i! - mine.from)].id!;
    };
    const inRange = (g: Group, id: string) => { const [a, b] = ends(g), i = index.get(mapped(g, id)); return a >= 0 && b >= 0 && i !== undefined && i >= a && i <= b; };
    const ownsTrack = (g: Group, t: string) => g.scope.tracks === "all" || g.scope.tracks.includes(t);
    const pick = (cands: Group[], touched: (g: Group) => boolean, what: string): Group | null => {
      if (cands.length <= 1) return cands[0] ?? null;
      const mine = cands.filter(touched);
      if (mine.length === 1) return mine[0];
      return fail(`${what} cade nell'ambito di più esperimenti attivi: attivane uno solo`);
    };

    const owned = new Map<string, { g: Group; ops: Op[]; slot: Map<string, { i: number; echo: boolean }> }>();
    const orig: Op[] = [], need = new Map<string, Set<string>>(), insertedBy = new Map<string, Group>();
    const give = (g: Group) => owned.get(g.id) ?? (owned.set(g.id, { g, ops: [], slot: new Map() }), owned.get(g.id)!);
    const put = (g: Group, op: Op, key: string, echo: boolean) => {
      const o = give(g), seen = o.slot.get(key);
      if (!seen) { o.slot.set(key, { i: o.ops.length, echo }); o.ops.push(op); }
      else if (seen.echo && !echo) { o.ops[seen.i] = op; o.slot.set(key, { i: seen.i, echo }); }
    };
    const structural = (g: Group, bar: string, op: Op) => {
      if (mapped(g, bar) !== bar) fail("Per cambiare la struttura di una sezione collegata sotto esperimento si lavora sulla definizione");
      (need.get(g.id) ?? need.set(g.id, new Set()).get(g.id)!).add(bar);
      give(g).ops.push(op);
    };

    for (const op of delta) {
      switch (op.op) {
        case "cell": {
          const g = pick(active.filter(x => ownsTrack(x, op.track) && inRange(x, op.bar)), x => touchedIds(x, x.active).cells.includes(JSON.stringify([mapped(x, op.bar), op.track])), "La modifica");
          if (!g) { orig.push(op); break; }
          const bar = mapped(g, op.bar);
          put(g, { ...op, bar }, `c|${bar}|${op.track}`, bar !== op.bar);
          break;
        }
        case "barProps": {
          const g = pick(active.filter(x => inRange(x, op.bar)), x => touchedIds(x, x.active).bars.includes(mapped(x, op.bar)), "La modifica");
          if (!g) { orig.push(op); break; }
          if ("ts" in op.patch) { structural(g, op.bar, op); break; }
          // il blocco è dell'alternativa, anche con un ambito su certe tracce; ogni altra proprietà di battuta vale per tutte le tracce e resta dell'Originale
          if (g.scope.tracks !== "all" && !Object.keys(op.patch).every(k => k === "frozen")) { orig.push(op); break; } // una proprietà di battuta vale per ogni traccia: fuori da un ambito su certe tracce è dell'Originale
          const bar = mapped(g, op.bar);
          put(g, { ...op, bar }, `b|${bar}`, bar !== op.bar);
          break;
        }
        case "trackProps": {
          const g = pick(active.filter(x => ["song", "arrangement"].includes(x.scope.kind) && ownsTrack(x, op.track)), x => touchedIds(x, x.active).tracks.includes(op.track), "La modifica");
          if (g) give(g).ops.push(op); else orig.push(op);
          break;
        }
        case "insertBar": {
          const prev = op.after;
          const owner = prev === null ? null : insertedBy.get(prev) ?? pick(active.filter(x => { const [, b] = ends(x); const i = index.get(prev); return inRange(x, prev) && i !== undefined && i < b; }), x => touchedIds(x, x.active).structural, "La modifica");
          if (!owner) { orig.push(op); break; }
          insertedBy.set(op.bar.id!, owner);
          structural(owner, prev!, op);
          break;
        }
        case "deleteBar": {
          const g = pick(active.filter(x => inRange(x, op.bar)), x => touchedIds(x, x.active).structural, "La modifica");
          if (g) structural(g, op.bar, op); else orig.push(op);
          break;
        }
      }
    }

    // un'occorrenza collegata dell'Originale non può cambiare da sola se un'altra occorrenza della stessa definizione è sotto esperimento
    for (const op of orig) {
      if (op.op !== "cell" && op.op !== "barProps") continue;
      const i = index.get(op.bar), mine = all.find(x => i !== undefined && i >= x.from && i <= x.to);
      if (!mine?.link) continue;
      for (const other of all) {
        if (other === mine || other.link !== mine.link) continue;
        for (let k = other.from; k <= other.to; k++) if (active.some(g => inRange(g, before.bars[k].id!) && (op.op === "barProps" || ownsTrack(g, op.track)))) {
          fail(`«${mine.name ?? "La sezione"}» è collegata a un'occorrenza che fa parte di un esperimento: estendi l'esperimento alla sezione intera o stacca l'occorrenza`);
        }
      }
    }

    // un blocco dell'alternativa attiva protegge le sue battute: si rifiuta prima di chiedere o di cambiare qualsiasi cosa
    for (const o of owned.values()) {
      const alt = liveAlt(o.g)!, frozen = (bar: string) => isFrozen(exp, o.g.id, alt.id, bar, before);
      const refuse = (bar: string) => fail(`La battuta ${(index.get(bar) ?? 0) + 1} è bloccata nell'alternativa ${alt.label}: sbloccala per modificarla`);
      for (const op of o.ops) {
        if (op.op === "barProps" && Object.keys(op.patch).every(k => k === "frozen")) continue; // sbloccare è sempre possibile
        if (op.op === "cell" || op.op === "barProps" || op.op === "deleteBar") { if (frozen(op.bar)) refuse(op.bar); }
        else if (op.op === "insertBar" && op.after) { // dentro un tratto bloccato non si inserisce: tra una battuta bloccata e la sua seguente bloccata
          const next = before.bars[(index.get(op.after) ?? -2) + 1]?.id;
          if (frozen(op.after) && next && frozen(next)) refuse(op.after);
        }
      }
    }

    // le modifiche strutturali vogliono l'ambito esteso a tutto il segmento e a tutte le tracce
    let grew = false;
    for (const [gid, bars] of need) {
      const g = exp.groups.find(x => x.id === gid)!, wanted = expandForStructural(before, g.scope, { bars: [...bars], tracks: [] });
      if (sameScope(wanted, g.scope)) continue;
      if (!expand) return { needs: "expansion", scope: wanted, groupId: gid };
      if (!expand(wanted)) fail("Modifica annullata: l'esperimento andava esteso a tutto il segmento e a tutte le tracce");
      exp = extendGroup(exp, original, gid, wanted, before);
      grew = true;
      break;
    }
    if (grew) continue;

    // applicazione: ogni alternativa riscrive le sue modifiche rispetto alla base del gruppo, l'Originale riceve il resto
    const groups = exp.groups.map(g => {
      const o = owned.get(g.id);
      if (!o || !o.ops.length) return g;
      const alt = liveAlt(g)!, base = baseSong(original, g);
      const result = apply(projectFrozen(apply(base, alt.changes), alt), o.ops);
      const { changes, frozen } = absorbFrozen(diff(base, result, g.scope), alt.frozen, base, result);
      return { ...g, alternatives: g.alternatives.map(a => (a.id === alt.id ? { ...a, changes, frozen } : a)) };
    });
    const next: Experiments = groups.some((g, i) => g !== exp.groups[i]) ? { groups } : exp;
    let song = orig.length ? apply(original, orig) : original;
    if (before.title !== after.title || before.artist !== after.artist || !eq(before.opaque, after.opaque)) song = { ...song, title: after.title, artist: after.artist, ...(after.opaque ? { opaque: after.opaque } : {}) };

    // la vista che ne risulta deve essere esattamente ciò che l'utente ha scritto: altrimenti la modifica si perderebbe in silenzio
    const seen = workingView(song, next);
    if (!eq(seen.bars, after.bars) || !eqContent(seen.tracks, after.tracks)) fail("La modifica non si può attribuire con certezza a un esperimento o all'Originale");
    return { original: song, exp: next };
  }
  return fail("L'estensione dell'esperimento non si è stabilizzata");
}
