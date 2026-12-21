import { beforeEach, describe, expect, it } from "vitest";
import { badgeHtml, issuesHtml, resetImpacts, shownNow, toggleImpact } from "./compatview";
import type { Issue } from "./state";

const issue = (o: Partial<Issue>): Issue => ({ level: "missing", what: "Bend", count: 2, at: [[0, 1]], certainty: "unknown", ...o });
const list = [issue({}), issue({ what: "Impaginazione", certainty: "unknown" }), issue({ what: "Metadati", certainty: "exact", level: "approx" })];

beforeEach(resetImpacts);

describe("issues pane", () => {
  it("says so when nothing is lost", () => {
    expect(issuesHtml([])).toMatch(/Tutto il contenuto/);
  });
  it("lists every group, each item with an accessible name that carries its group", () => {
    const html = issuesHtml(list);
    expect(html).toContain('aria-label="Incide sulla musica: Bend, 2"');
    expect(html).toContain('aria-label="Non musicale: Impaginazione, 2"');
    expect(html).toContain('aria-label="Senza effetto: Metadati, 2"');
    expect(html).toContain("Mostrati 3 di 3");
  });
  it("keeps the original index of each issue for the click handler", () => {
    const html = issuesHtml(list);
    expect(html).toContain('data-issue="0"');
    expect(html).toContain('data-issue="1"');
    expect(html).toContain('data-issue="2"');
  });
  it("filters are toggle buttons that say whether they are on", () => {
    expect(issuesHtml(list)).toContain('data-impact="musical" aria-pressed="true"');
    toggleImpact("musical");
    const html = issuesHtml(list);
    expect(html).toContain('data-impact="musical" aria-pressed="false"');
    expect(html).not.toContain("Incide sulla musica: Bend");
    expect(html).toContain("Mostrati 2 di 3");
    expect(shownNow()).toEqual(["nonMusical", "silent"]);
  });
  it("turning a filter off and on again restores the same order", () => {
    toggleImpact("nonMusical");
    toggleImpact("nonMusical");
    expect(shownNow()).toEqual(["musical", "nonMusical", "silent"]);
  });
  it("hiding every group still reports how many exist", () => {
    for (const i of ["musical", "nonMusical", "silent"] as const) toggleImpact(i);
    expect(issuesHtml(list)).toContain("Mostrati 0 di 3");
  });
  it("escapes the text of an issue", () => {
    expect(issuesHtml([issue({ what: "<b>x</b>" })])).not.toContain("<b>x</b></span>");
  });
  it("the badge counts musical items only and disappears with them", () => {
    expect(badgeHtml(list)).toContain("1 avvisi");
    expect(badgeHtml([list[1], list[2]])).toBe("");
    toggleImpact("musical");
    expect(badgeHtml(list)).toContain("1 avvisi");
  });
});
