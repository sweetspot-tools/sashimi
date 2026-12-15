// Costruttori per i test del nucleo: una partitura minima e misure con durate esatte.
import { makeIdGen, type Id } from "./ids";
import type { Length, Rat } from "./rational";
import type { Anchor, Beat, Measure, MeasureKind, Score, SectionDef, Voice } from "./types";

const g = makeIdGen("fx"), h = makeIdGen("fy"), A = "g:A" as Id, B = "g:B" as Id;
export const measure = (ts: [number, number] = [4, 4], kind: MeasureKind = "ordinary"): Measure => ({ id: g("m"), ts, kind });
export const beats = (...lens: Length[]): Beat[] => lens.map(len => ({ id: g("b"), len, notes: [{ id: g("n"), written: 64, concert: 64 }] }));
export const voice = (...lens: Length[]): Voice => ({ id: g("v"), beats: beats(...lens) });

/** Una traccia, un gruppo, una definizione di sezione usata una volta, due misure 4/4 piene di semiminime. */
export function score1(): Score {
  const track = { id: g("t"), name: "Chitarra" }, group = { id: g("g"), trackIds: [track.id] };
  const ms = [measure(), measure()], q: Length = { d: 4 };
  const def = {
    id: g("s"), name: "A", state: "editable" as const, revision: 1, markers: [],
    segments: { [group.id]: { measures: ms, anchors: [] } },
    content: { [track.id]: Object.fromEntries(ms.map(m => [m.id, [voice(q, q, q, q)]])) },
  };
  return { id: g("sc"), tracks: [track], groups: [group], sections: [def], arrangement: [{ id: g("i"), defId: def.id }], tempo: [], markers: [], profile: { strict: false }, revision: 1 };
}

/** Partitura con due gruppi `g:A` e `g:B` e una definizione per elemento di `defs`, ognuna usata una volta. */
export interface Seg { bars: [number, number][]; repeat?: number; anchors?: [string, number, Rat][] }
/** Una definizione per elemento di `defs`, ognuna usata una volta nell'ordine dato; ogni gruppo ha il suo segmento. */
export function build(defs: Record<string, Seg>[]): Score {
  const sections: SectionDef[] = defs.map((d, k) => {
    const segments: SectionDef["segments"] = {};
    for (const [gid, seg] of Object.entries(d)) {
      const measures: Measure[] = seg.bars.map(ts => ({ id: h("m"), ts, kind: "ordinary" }));
      if (seg.repeat) { measures[0].repeatStart = true; measures[measures.length - 1].repeatEnd = seg.repeat; }
      const anchors: Anchor[] = (seg.anchors ?? []).map(([syncId, bar, offset]) => ({ id: h("a"), syncId, measureId: measures[bar].id, offset }));
      segments[gid as Id] = { measures, anchors };
    }
    return { id: `s:${k}` as Id, name: `S${k}`, state: "editable", revision: 1, segments, content: {}, markers: [] };
  });
  return {
    id: "sc" as Id, tracks: [{ id: "t:A" as Id, name: "A" }, { id: "t:B" as Id, name: "B" }], groups: [{ id: A, trackIds: ["t:A" as Id] }, { id: B, trackIds: ["t:B" as Id] }],
    sections, arrangement: sections.map((d, k) => ({ id: `i:${k}` as Id, defId: d.id })), tempo: [], markers: [], profile: { strict: false }, revision: 1,
  };
}

