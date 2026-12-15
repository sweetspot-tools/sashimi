// Costruttori per i test del nucleo: una partitura minima e misure con durate esatte.
import { makeIdGen } from "./ids";
import type { Length } from "./rational";
import type { Beat, Measure, MeasureKind, Score, Voice } from "./types";

const g = makeIdGen("fx");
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
