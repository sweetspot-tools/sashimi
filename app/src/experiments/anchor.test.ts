import { describe, expect, it } from "vitest";
import { performance_ } from "../audio";
import { bt, songOf } from "../fixtures";
import { Song } from "../model";
import { ensureIds } from "./ids";
import { safeAnchor, sameShape, targetIndex, waitingReason } from "./anchor";

const make = (n = 12): Song => {
  const s = songOf(Array.from({ length: 1 }, () => Array.from({ length: n }, () => [[bt(4, "1/0"), bt(4), bt(4), bt(4)]])));
  ensureIds(s); s.bars[4].repeatStart = true; s.bars[7].repeatEnd = 2; return s;
};
const scope = { fromBar: 4, toBar: 7 };
const ids = (s: Song) => s.bars.map(b => b.id!);
/** il brano con una battuta nuova dopo la battuta 5, dentro il ritornello */
function inserted(s: Song): Song {
  const t = structuredClone(s); const b = structuredClone(s.bars[5]); b.id = "x-new"; delete b.repeatStart; delete b.repeatEnd;
  t.bars.splice(6, 0, b); t.tracks[0].bars.splice(6, 0, structuredClone(s.tracks[0].bars[5])); return t;
}
const run = (cur: Song, tgt: Song, from: number, structural: boolean, sc = scope) =>
  safeAnchor(performance_(cur), performance_(tgt), sc, from, structural, { current: ids(cur), target: ids(tgt) });

describe("fixture", () => {
  it("the repeat plays bars 4..7 twice", () => {
    expect(performance_(make()).map(o => o.bar)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 4, 5, 6, 7, 8, 9, 10, 11]);
  });
});

describe("safeAnchor", () => {
  it("a non-structural switch inside the scope waits for the next measure boundary", () => {
    const s = make();
    expect(run(s, structuredClone(s), 6, false)).toEqual({ kind: "measure", index: 6 });
  });
  it("uses the occurrence index, not the bar index, across a repeat (Review Focus 3)", () => {
    const s = make(), t = structuredClone(s);
    const first = run(s, t, 7, false), second = run(s, t, 11, false); // la battuta 7 suona alle occorrenze 7 e 11
    expect(first).toEqual({ kind: "measure", index: 7 });
    expect(second).toEqual({ kind: "measure", index: 11 });
    expect(performance_(s)[7].bar).toBe(performance_(s)[11].bar);
  });
  it("a structurally divergent switch with no common anchor before scope exit waits for the next scope entry", () => {
    const s = make(), t = inserted(s);
    expect(run(s, t, 6, true)).toEqual({ kind: "entry", index: 8 }); // la seconda volta del ritornello
  });
  it("a structural switch before the divergence still anchors at the next shared measure", () => {
    const s = make(), t = inserted(s);
    expect(run(s, t, 5, true)).toEqual({ kind: "measure", index: 5 });
  });
  it("with no further entry the anchor is stop", () => {
    const s = make(), t = inserted(s);
    expect(run(s, t, 10, true)).toEqual({ kind: "stop" });
  });
  it("a measure with the same bar but a different start is not a common anchor", () => {
    const s = make(), t = structuredClone(s);
    t.bars[5].ts = [3, 4]; t.tracks[0].bars[5] = [[bt(4), bt(4), bt(4)]]; // la battuta 5 più corta: da lì i tempi divergono
    const a = run(s, t, 6, true);
    expect(a.kind).not.toBe("measure");
  });
  it("never returns an index before `from`", () => {
    const s = make(), n = performance_(s).length;
    for (const t of [structuredClone(s), inserted(s)]) for (const structural of [false, true]) for (let from = 0; from <= n; from++) {
      const a = run(s, t, from, structural);
      if (a.kind !== "stop") expect(a.index).toBeGreaterThanOrEqual(from);
    }
  });
  it("a non-structural switch past the last occurrence stops", () => {
    const s = make();
    expect(run(s, structuredClone(s), performance_(s).length, false)).toEqual({ kind: "stop" });
  });
  it("without id maps, bars are compared by number", () => {
    const s = make();
    expect(safeAnchor(performance_(s), performance_(s), scope, 3, true)).toEqual({ kind: "measure", index: 3 });
  });
});

describe("sameShape", () => {
  it("is true for the same bars at the same times and false once a bar is inserted", () => {
    const s = make(), t = inserted(s), ids2 = { current: ids(s), target: ids(t) };
    expect(sameShape(performance_(s), performance_(structuredClone(s)), { current: ids(s), target: ids(s) })).toBe(true);
    expect(sameShape(performance_(s), performance_(t), ids2)).toBe(false);
  });
});

describe("targetIndex", () => {
  it("a measure anchor is the same index in both lists", () => {
    const s = make(), t = structuredClone(s);
    expect(targetIndex(performance_(s), performance_(t), scope, { kind: "measure", index: 9 }, { current: ids(s), target: ids(t) })).toBe(9);
  });
  it("an entry anchor resumes at the same pass of the target", () => {
    const s = make(), t = inserted(s);
    // la prima passata del target è più lunga di una battuta: la seconda comincia all'occorrenza 9
    expect(targetIndex(performance_(s), performance_(t), scope, { kind: "entry", index: 8 }, { current: ids(s), target: ids(t) })).toBe(9);
  });
  it("stop has no target index", () => {
    const s = make();
    expect(targetIndex(performance_(s), performance_(s), scope, { kind: "stop" })).toBe(-1);
  });
});

describe("waitingReason", () => {
  it("is empty for measure anchors", () => {
    expect(waitingReason({ kind: "measure", index: 3 }, true)).toBe("");
    expect(waitingReason({ kind: "measure", index: 3 }, false)).toBe("");
  });
  it("explains a structural wait for the next entry", () => {
    expect(waitingReason({ kind: "entry", index: 8 }, true)).toMatch(/ingresso|ambito/i);
  });
  it("explains a structural wait for the end of playback", () => {
    expect(waitingReason({ kind: "stop" }, true)).toMatch(/fine|riproduzione/i);
  });
});
