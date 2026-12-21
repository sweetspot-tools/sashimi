import { describe, expect, it } from "vitest";
import * as compat from "./compat";
import { badgeCount, classify, groupIssues, indicatorBars } from "./compat";
import type { Issue } from "./state";

const issue = (o: Partial<Issue>): Issue => ({ level: "missing", what: "Bend", count: 1, at: [], certainty: "unknown", ...o });

describe("compatibility presentation", () => {
  it("musical unknowns get a score indicator", () => {
    const m = indicatorBars([issue({ what: "Bend non letti", at: [[0, 3]] })]);
    expect(m.get("0:3")).toBe(1);
    expect(m.size).toBe(1);
  });
  it("indicators count issues per bar, not occurrences", () => {
    const m = indicatorBars([issue({ what: "Bend", count: 9, at: [[0, 3]] }), issue({ what: "Vibrato", at: [[0, 3], [1, 0]] })]);
    expect(m.get("0:3")).toBe(2);
    expect(m.get("1:0")).toBe(1);
  });
  it("a bar listed twice by one issue counts once", () => {
    expect(indicatorBars([issue({ at: [[0, 3], [0, 3]] })]).get("0:3")).toBe(1);
  });
  it("layout and audio configuration are panel only", () => {
    const layout = issue({ what: "Impaginazione e layout della pagina", at: [[0, 1]] }), audio = issue({ what: "Audio esterno collegato", at: [[0, 2]] });
    expect(classify(layout)).toBe("nonMusical");
    expect(classify(audio)).toBe("nonMusical");
    expect(indicatorBars([layout, audio]).size).toBe(0);
  });
  it("silent items are still listed", () => {
    const quiet = issue({ what: "Metadati tecnici", certainty: "exact", level: "approx", at: [[0, 4]] });
    expect(classify(quiet)).toBe("silent");
    expect(indicatorBars([quiet]).size).toBe(0);
    const g = groupIssues([quiet], {});
    expect(g).toEqual([{ impact: "silent", items: [quiet] }]);
  });
  it("interpreted items are silent too, damaged ones are always musical", () => {
    expect(classify(issue({ certainty: "interpreted" }))).toBe("silent");
    expect(classify(issue({ certainty: "damaged", what: "Impaginazione" }))).toBe("musical");
  });
  it("an issue without a certainty is read from its level", () => {
    expect(classify({ level: "approx", what: "Tuplet", count: 1, at: [] })).toBe("musical");
    expect(classify({ level: "missing", what: "Bend", count: 1, at: [] })).toBe("musical");
  });
  it("filters never remove data", () => {
    const all = [issue({ at: [[0, 1]] }), issue({ what: "Layout", at: [] }), issue({ what: "Metadati", certainty: "exact", level: "approx" })];
    const only = groupIssues(all, { impacts: ["musical"] });
    expect(only.map(g => g.impact)).toEqual(["musical"]);
    expect(groupIssues(all, {}).flatMap(g => g.items)).toHaveLength(3);
    expect(all).toHaveLength(3);
  });
  it("groups come in a fixed order and empty groups are left out", () => {
    const g = groupIssues([issue({ what: "Metadati", certainty: "exact" }), issue({}), issue({ what: "Layout" })], {});
    expect(g.map(x => x.impact)).toEqual(["musical", "nonMusical", "silent"]);
    expect(groupIssues([], {})).toEqual([]);
  });
  it("exports nothing that dismisses or hides, and keeps no preference", () => {
    for (const k of Object.keys(compat)) expect(k).not.toMatch(/dismiss|hide|ignore|never|remember|persist/i);
    expect(JSON.stringify(Object.keys(compat).sort())).toBe(JSON.stringify(["IMPACTS", "badgeCount", "classify", "groupIssues", "impactLabel", "indicatorBars"]));
  });
  it("the badge stays while musical items exist", () => {
    const list = [issue({}), issue({ certainty: "damaged" }), issue({ what: "Layout" }), issue({ certainty: "exact" })];
    expect(badgeCount(list)).toBe(2);
    expect(badgeCount([issue({ what: "Layout" }), issue({ certainty: "exact" })])).toBe(0);
    expect(badgeCount([])).toBe(0);
  });
  it("every impact has a name for the accessible label", () => {
    for (const i of compat.IMPACTS) expect(compat.impactLabel(i)).toMatch(/\S/);
  });
});
