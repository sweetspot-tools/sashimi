import { describe, expect, it } from "vitest";
import { compile } from "./compile";
import { build, measure, score1 } from "./fixtures";
import { rat } from "./rational";
import type { Id } from "./types";

const A = "g:A" as Id, B = "g:B" as Id;
/** Copia profonda con i campi di ogni oggetto in ordine inverso. */
const shuffleKeys = <T>(v: T): T => {
  if (Array.isArray(v)) return v.map(shuffleKeys) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, shuffleKeys(x)])) as T;
  return v;
};

describe("compile", () => {
  it("linked section used twice yields two occurrence runs with different instance paths and equal measure ids", () => {
    const s = score1();
    s.arrangement.push({ id: "i:second" as Id, defId: s.sections[0].id });
    const p = compile(s), g = s.groups[0].id, os = p.occurrences.filter(o => o.groupId === g);
    expect(os).toHaveLength(4);
    expect(os[0].instancePath).toEqual([s.arrangement[0].id]);
    expect(os[2].instancePath).toEqual(["i:second"]);
    expect(os[0].measureId).toBe(os[2].measureId);
    expect(os[2].start).toEqual(rat(2));
  });

  it("repeats expand with pass numbers and reverse map to the written measure, group, track and local position", () => {
    const s = score1(), ms = s.sections[0].segments[s.groups[0].id].measures;
    ms[0].repeatStart = true; ms[1].repeatEnd = 2;
    const p = compile(s), t1 = s.tracks[0].id, os = p.occurrences;
    expect(os.map(o => o.pass)).toEqual([1, 1, 2, 2]);
    expect(os.map(o => o.measureId)).toEqual([ms[0].id, ms[1].id, ms[0].id, ms[1].id]);
    expect(os[2].groupId).toBe(s.groups[0].id);
    expect(os[2].start).toEqual(rat(2));
    expect(os[0].trackEvents[t1][0].start).toEqual(rat(0));
    expect(os[0].trackEvents[t1]).toHaveLength(4);
  });

  it("two groups with different meters and equal duration compile into one plan, one occurrence list per group", () => {
    const s = build([{ [A]: { bars: [[3, 4], [3, 4]] }, [B]: { bars: [[2, 4], [2, 4], [2, 4]] } }]);
    const p = compile(s), a = p.occurrences.filter(o => o.groupId === A), b = p.occurrences.filter(o => o.groupId === B);
    expect(a.map(o => o.start)).toEqual([rat(0), rat(3, 4)]);
    expect(b.map(o => o.start)).toEqual([rat(0), rat(1, 2), rat(1)]);
    expect(p.diagnostics.filter(d => d.code === "SYNC_MISMATCH")).toHaveLength(0);
    expect(p.combinedLimit).toBeNull();
  });

  it("compile is deterministic and independent of record key order", () => {
    const s = build([{ [A]: { bars: [[4, 4]], repeat: 2 }, [B]: { bars: [[4, 4]], repeat: 2 } }, { [A]: { bars: [[4, 4]] }, [B]: { bars: [[4, 4]] } }]);
    expect(compile(s)).toEqual(compile(s));
    expect(compile(s)).toEqual(compile(shuffleKeys(s)));
    const one = score1();
    expect(compile(one)).toEqual(compile(shuffleKeys(one)));
  });

  it("compile does not mutate the score", () => {
    const s = score1(), before = structuredClone(s);
    compile(s);
    expect(s).toEqual(before);
  });

  it("diagnostics from measure, flow and sync stages are all present, none repaired", () => {
    const s = score1(), def = s.sections[0], g = s.groups[0].id, t = s.tracks[0].id, ms = def.segments[g].measures;
    def.content[t][ms[0].id][0].beats.pop();
    ms[1].repeatEnd = 0;
    const g2 = "g:two" as Id;
    s.tracks.push({ id: "t:two" as Id, name: "Basso" });
    s.groups.push({ id: g2, trackIds: ["t:two" as Id] });
    def.segments[g2] = { measures: [measure()], anchors: [] };
    const before = structuredClone(s), codes = compile(s).diagnostics.map(d => d.code);
    expect(codes).toContain("MEASURE_UNDERFILLED");
    expect(codes).toContain("FLOW_MALFORMED");
    expect(codes).toContain("SYNC_MISMATCH");
    expect(s).toEqual(before);
  });

  it("a group that is silent in a section still has timed occurrences", () => {
    const s = build([{ [A]: { bars: [[4, 4], [4, 4]] }, [B]: { bars: [[4, 4], [4, 4]] } }]);
    const p = compile(s), b = p.occurrences.filter(o => o.groupId === B);
    expect(b).toHaveLength(2);
    expect(b[1].start).toEqual(rat(1));
    expect(b[1].len).toEqual(rat(1));
    expect(b[0].trackEvents).toEqual({ "t:B": [] });
  });

  it("combined limit is the first incompatible position and the segments follow the agreed anchors", () => {
    const s = build([{ [A]: { bars: [[4, 4], [4, 4], [4, 4]], anchors: [["p", 1, rat(0)], ["x", 2, rat(0)]] }, [B]: { bars: [[4, 4], [3, 4], [4, 4]], anchors: [["p", 1, rat(0)], ["x", 2, rat(0)]] } }]);
    const p = compile(s);
    expect(p.combinedLimit).toEqual(rat(1));
    expect(p.diagnostics.some(d => d.code === "SYNC_MISMATCH")).toBe(true);
    const ok = compile(score1());
    expect(ok.segments).toEqual([{ start: rat(0), len: rat(2) }]);
  });
  it("a section marker that no played measure holds, and a global marker on an unknown instance, are diagnosed", () => {
    const s = score1();
    s.sections[0].markers.push({ id: "k:far" as Id, offset: rat(9), name: "Lontano" });
    s.markers.push({ id: "k:gone" as Id, name: "G", position: { segment: "i:gone" as Id, offset: rat(0) } });
    const p = compile(s), d = p.diagnostics.filter(x => x.code === "MARKER_UNREACHABLE");
    expect(d.flatMap(x => x.ids).sort()).toEqual(["k:far", "k:gone"]);
    expect(p.markers).toHaveLength(0);
  });
});
