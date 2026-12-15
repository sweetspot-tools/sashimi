import { describe, expect, it } from "vitest";
import { build } from "./fixtures";
import type { Id } from "./ids";
import { rat } from "./rational";
import { anchorOccurrences, validateSync } from "./sync";

const A = "g:A" as Id, B = "g:B" as Id;
const bars = (n: number, ts: [number, number]) => Array.from({ length: n }, () => ts);

describe("synchronization", () => {
  it("different meters with equal expanded duration agree", () => {
    const s = build([{ [A]: { bars: bars(2, [6, 8]) }, [B]: { bars: bars(2, [3, 4]) } }]);
    expect(validateSync(s).mismatches).toEqual([]);
    expect(validateSync(s).firstIncompatible).toBeNull();
  });
  it("4 bars of 4/4 against 4 bars of 3/4 mismatch by 1 whole and group B arrives early", () => {
    const s = build([{ [A]: { bars: bars(4, [4, 4]) }, [B]: { bars: bars(4, [3, 4]) } }]);
    const m = validateSync(s).mismatches;
    expect(m[0]).toMatchObject({ syncId: "exit", early: B, late: A, by: rat(1) });
    expect(m).toHaveLength(1);
  });
  it("repeat counts differ: A plays a 4-bar section twice, B once, mismatch at the exit with both paths", () => {
    const s = build([{ [A]: { bars: bars(4, [4, 4]), repeat: 2 }, [B]: { bars: bars(4, [4, 4]) } }]);
    const m = validateSync(s).mismatches[0];
    expect(m).toMatchObject({ syncId: "exit", early: B, late: A, by: rat(4) });
    expect(m.paths[A]).toEqual([1, 1, 1, 1, 2, 2, 2, 2]);
    expect(m.paths[B]).toEqual([1, 1, 1, 1]);
  });
  it("an anchor missing from one group is a mismatch at the first unmatched occurrence", () => {
    const s = build([{ [A]: { bars: bars(2, [4, 4]), anchors: [["verse", 1, rat(0)]] }, [B]: { bars: bars(2, [4, 4]) } }]);
    const r = validateSync(s);
    expect(r.mismatches[0]).toMatchObject({ syncId: "verse", nth: 1, missing: [B] });
    expect(r.diagnostics.map(d => d.code)).toEqual(["SYNC_MISMATCH"]);
  });
  it("repeated occurrences of one syncId pair in performance order", () => {
    const s = build([{ [A]: { bars: bars(2, [4, 4]), repeat: 2, anchors: [["hit", 0, rat(0)]] }, [B]: { bars: bars(4, [4, 4]), anchors: [["hit", 0, rat(0)], ["hit", 2, rat(0)]] } }]);
    const occ = anchorOccurrences(s);
    expect(occ.get(A)!.filter(o => o.syncId === "hit").map(o => o.nth)).toEqual([1, 2]);
    expect(occ.get(A)!.filter(o => o.syncId === "hit").map(o => o.at)).toEqual([rat(0), rat(2)]);
    expect(validateSync(s).mismatches).toEqual([]);
  });
  it("implicit anchors exist for the score and for every instance", () => {
    const s = build([{ [A]: { bars: bars(1, [4, 4]) }, [B]: { bars: bars(1, [4, 4]) } }, { [A]: { bars: bars(1, [4, 4]) }, [B]: { bars: bars(1, [4, 4]) } }]);
    expect(anchorOccurrences(s).get(A)!.map(o => `${o.syncId}@${o.at.n}/${o.at.d}`)).toEqual(["score-start@0/1", "entry@0/1", "exit@1/1", "entry@1/1", "exit@2/1", "score-end@2/1"]);
  });
  it("linked instances give one syncId several occurrences with distinct instance paths", () => {
    const s = build([{ [A]: { bars: bars(1, [4, 4]), anchors: [["hit", 0, rat(0)]] }, [B]: { bars: bars(1, [4, 4]), anchors: [["hit", 0, rat(0)]] } }]);
    s.arrangement.push({ id: "i:again" as Id, defId: s.sections[0].id });
    const hits = anchorOccurrences(s).get(A)!.filter(o => o.syncId === "hit");
    expect(hits.map(o => o.instancePath)).toEqual([["i:0"], ["i:again"]]);
    expect(validateSync(s).mismatches).toEqual([]);
  });
  it("validation never edits the score", () => {
    const s = build([{ [A]: { bars: bars(4, [4, 4]) }, [B]: { bars: bars(4, [3, 4]) } }]), before = JSON.stringify(s);
    validateSync(s);
    expect(JSON.stringify(s)).toBe(before);
  });
  it("firstIncompatible is the start of the first mismatching span", () => {
    const s = build([
      { [A]: { bars: bars(2, [4, 4]) }, [B]: { bars: bars(2, [4, 4]) } },
      { [A]: { bars: bars(4, [4, 4]) }, [B]: { bars: bars(4, [3, 4]) } },
    ]);
    expect(validateSync(s).firstIncompatible).toEqual(rat(2));
  });
  it("a later mismatch of the same size is reported after the groups agreed in between", () => {
    const seg = (a: [string, number, ReturnType<typeof rat>][]) => a;
    const s = build([
      { [A]: { bars: [[4, 4], [4, 4]], anchors: seg([["x", 1, rat(0)]]) }, [B]: { bars: [[3, 4], [5, 4]], anchors: seg([["x", 1, rat(0)]]) } },
      { [A]: { bars: [[4, 4], [4, 4]], anchors: seg([["y", 1, rat(0)]]) }, [B]: { bars: [[3, 4], [5, 4]], anchors: seg([["y", 1, rat(0)]]) } },
    ]);
    expect(validateSync(s).mismatches.map(m => m.syncId)).toEqual(["x", "y"]);
  });
});
