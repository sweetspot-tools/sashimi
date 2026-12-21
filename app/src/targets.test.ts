import { describe, expect, it } from "vitest";
import { TargetOption, nextIndex, orderTargets, rowText, targetsHtml } from "./targets";

const opt = (family: string, version: string, material = 0, over: Partial<TargetOption> = {}): TargetOption => ({ family, version, experimental: false, summary: { material, approximated: 0 }, ...over });
const ids = (l: { family: string; version: string }[]) => l.map(x => `${x.family} ${x.version}`);
const all = [opt("gp5", "5.00", 3), opt("score", "1", 0), opt("gpx", "6", 5), opt("gp5", "5.10", 2), opt("gp5", "3.0", 4), opt("gp", "7", 1)];
const off = { experimental: false };

describe("orderTargets", () => {
  it("order_is_by_family_then_descending_version_and_stable", () => {
    const a = orderTargets(all, off);
    expect(ids(a)).toEqual(["score 1", "gp5 5.10", "gp5 5.00", "gp5 3.0", "gpx 6", "gp 7"]);
    for (const shuffled of [[...all].reverse(), [all[3], all[0], all[5], all[1], all[4], all[2]]]) expect(ids(orderTargets(shuffled, off))).toEqual(ids(a));
  });
  it("versions compare by number, not as text", () => {
    expect(ids(orderTargets([opt("gp5", "5.9"), opt("gp5", "5.10"), opt("gp5", "5.100"), opt("gp5", "10.0")], off))).toEqual(["gp5 10.0", "gp5 5.100", "gp5 5.10", "gp5 5.9"]);
  });
  it("unknown families follow the known ones, alphabetically", () => {
    expect(ids(orderTargets([opt("zed", "1"), opt("gp", "7"), opt("abc", "1")], off))).toEqual(["gp 7", "abc 1", "zed 1"]);
  });
  it("recommended_is_least_destructive_non_experimental", () => {
    const r = orderTargets(all, off);
    expect(r.filter(x => x.recommended).map(x => `${x.family} ${x.version}`)).toEqual(["score 1"]);
    const noScore = orderTargets(all.filter(x => x.family !== "score"), off);
    expect(noScore.filter(x => x.recommended).map(x => `${x.family} ${x.version}`)).toEqual(["gp 7"]);
  });
  it("ties on loss go to the first in order", () => {
    const r = orderTargets([opt("gp5", "5.00", 1), opt("gp5", "5.10", 1), opt("gpx", "6", 1)], off);
    expect(r.filter(x => x.recommended).map(x => x.version)).toEqual(["5.10"]);
  });
  it("a tie in material loss goes to the one with fewer approximations", () => {
    const a = opt("gp5", "5.10", 1, { summary: { material: 1, approximated: 5 } }), b = opt("gpx", "6", 1, { summary: { material: 1, approximated: 0 } });
    expect(orderTargets([a, b], off).find(x => x.recommended)?.family).toBe("gpx");
  });
  it("experimental_hidden_without_preference_and_never_recommended", () => {
    const e = opt("gp5", "5.10", 0, { experimental: true });
    expect(ids(orderTargets([e, opt("score", "1", 9)], off))).toEqual(["score 1"]);
    const shown = orderTargets([e, opt("score", "1", 9)], { experimental: true });
    expect(ids(shown)).toEqual(["score 1", "gp5 5.10"]);
    expect(shown.find(x => x.experimental)?.recommended).toBe(false);
    expect(shown.find(x => x.family === "score")?.recommended).toBe(true);
  });
  it("with only experimental choices nothing is recommended", () => {
    expect(orderTargets([opt("gp5", "5.10", 0, { experimental: true })], { experimental: true }).some(x => x.recommended)).toBe(false);
  });
  it("read_only_versions_never_listed", () => {
    const r = orderTargets([opt("gp5", "5.00", 0, { writable: false }), opt("gp5", "5.10", 0, { writable: true }), opt("gpx", "6")], { experimental: true });
    expect(ids(r)).toEqual(["gp5 5.10", "gpx 6"]);
    expect(orderTargets([opt("gp5", "5.00", 0, { writable: false })], { experimental: true, writableOnly: false })).toEqual([]);
  });
  it("order_does_not_jump_between_documents", () => {
    const a = orderTargets(all, off);
    const other = all.map((x, i) => ({ ...x, summary: { material: (i * 7) % 5, approximated: i } }));
    expect(ids(orderTargets(other, off))).toEqual(ids(a));
  });
  it("lossless_filter", () => {
    const r = orderTargets([opt("score", "1", 0), opt("gp5", "5.10", 0, { summary: { material: 0, approximated: 2 } }), opt("gpx", "6", 1)], { experimental: false, losslessOnly: true });
    expect(ids(r)).toEqual(["score 1"]);
  });
  it("an empty list gives an empty list", () => {
    expect(orderTargets([], off)).toEqual([]);
  });
});

describe("chooser view", () => {
  const rows = orderTargets([opt("score", "1", 0), opt("gp5", "5.10", 2, { summary: { material: 2, approximated: 1 } }), opt("gpx", "6", 0, { experimental: true })], { experimental: true });
  it("row text says what is lost in words, and marks recommended and experimental", () => {
    expect(rowText(rows[0])).toBe("score 1: nessuna perdita. Consigliato");
    expect(rowText(rows[1])).toBe("gp5 5.10: 2 perdite sostanziali, 1 approssimazione");
    expect(rowText(rows[2])).toBe("gpx 6: nessuna perdita. Sperimentale");
    expect(rowText({ ...rows[1], summary: { material: 1, approximated: 3 } })).toBe("gp5 5.10: 1 perdita sostanziale, 3 approssimazioni");
    expect(rowText({ ...rows[1], summary: { material: 0, approximated: 2 } })).toBe("gp5 5.10: 2 approssimazioni");
  });
  it("is a listbox with one selected option and a name on each", () => {
    const html = targetsHtml(rows, 1);
    expect(html).toContain('role="listbox"');
    expect(html.match(/role="option"/g)).toHaveLength(3);
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html).toMatch(/data-i="1"[^>]*aria-selected="true"/);
    expect(html).toContain('aria-label="gp5 5.10: 2 perdite sostanziali, 1 approssimazione"');
    expect(html).toContain('tabindex="0"');
    expect(html.match(/tabindex="-1"/g)).toHaveLength(2);
  });
  it("arrow keys move, stop at the ends, Home and End jump", () => {
    expect([nextIndex(1, "ArrowDown", 3), nextIndex(2, "ArrowDown", 3), nextIndex(1, "ArrowUp", 3), nextIndex(0, "ArrowUp", 3)]).toEqual([2, 2, 0, 0]);
    expect([nextIndex(1, "Home", 3), nextIndex(1, "End", 3), nextIndex(1, "a", 3)]).toEqual([0, 2, 1]);
    expect(nextIndex(0, "ArrowDown", 0)).toBe(0);
  });
});
