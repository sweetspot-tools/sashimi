import { describe, expect, it } from "vitest";
import type { Group } from "./model";
import { alignLanes, anchorXs, laneSpan, laneWidth, spanOnLane, toggleLane, withCollapsed } from "./lanes";

const g = (id: string, ts: [number, number], bars: number, tracks: number[] = []): Group => ({ id, ts, bars, tracks });
const two = () => alignLanes([g("a", [4, 4], 8), g("b", [3, 4], 8)], [{ at: { a: 0, b: 0 } }, { at: { a: 4, b: 4 } }]);

describe("alignLanes", () => {
  it("lanes with different barlines align at the anchor and nowhere else", () => {
    const l = two();
    expect(l[0].cells.find(c => c.from === 4)!.x0).toBe(l[1].cells.find(c => c.from === 4)!.x0);
    expect(l[0].cells[1].x0).not.toBe(l[1].cells[1].x0);
  });
  it("a bar is as wide as its beats, so a 3/4 bar is narrower than a 4/4 bar", () => {
    const l = two();
    expect(l[0].cells[0]).toEqual({ from: 0, to: 0, x0: 0, x1: 4 });
    expect(l[1].cells[0]).toEqual({ from: 0, to: 0, x0: 0, x1: 3 });
    expect(l[1].cells[1].x0).toBe(3);
  });
  it("the shorter lane leaves a gap before the anchor instead of stretching its bars", () => {
    const l = two();
    expect(l[1].cells[3].x1).toBe(12);
    expect(l[1].cells[4].x0).toBe(16);
  });
  it("after the last anchor the lanes run freely and end where their own bars end", () => {
    const l = two();
    expect(l[0].cells[7].x1).toBe(32);
    expect(l[1].cells[7].x1).toBe(16 + 12);
  });
  it("without anchors the lanes only share the start", () => {
    const l = alignLanes([g("a", [4, 4], 2), g("b", [3, 4], 2)], []);
    expect(l.map(x => x.cells[0].x0)).toEqual([0, 0]);
    expect(l[0].cells[1].x0).not.toBe(l[1].cells[1].x0);
  });
  it("every bar of a group has one cell, in order", () => {
    const l = two();
    expect(l[0].cells.map(c => c.from)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(l[0].cells.every(c => c.from === c.to)).toBe(true);
  });
  it("carries the group id and its tracks", () => {
    const l = alignLanes([g("a", [4, 4], 1, [0, 2]), g("b", [4, 4], 1)], []);
    expect(l.map(x => [x.group, x.tracks, x.collapsed])).toEqual([["a", [0, 2], false], ["b", [], false]]);
  });
  it("ignores an anchor that does not name every group", () => {
    const l = alignLanes([g("a", [4, 4], 4), g("b", [3, 4], 4)], [{ at: { a: 2 } }]);
    expect(l[0].cells[2].x0).toBe(8);
    expect(l[1].cells[2].x0).toBe(6);
  });
  it("ignores an anchor that goes backwards or past the end", () => {
    const groups = [g("a", [4, 4], 4), g("b", [3, 4], 4)];
    const base = alignLanes(groups, []);
    expect(alignLanes(groups, [{ at: { a: 3, b: 3 } }, { at: { a: 1, b: 1 } }]).map(x => x.cells.length)).toEqual([4, 4]);
    expect(alignLanes(groups, [{ at: { a: 9, b: 9 } }])).toEqual(base);
    expect(alignLanes(groups, [{ at: { a: -1, b: 0 } }])).toEqual(base);
    expect(alignLanes(groups, [{ at: { a: 1.5, b: 1 } }])).toEqual(base);
  });
  it("an anchor at the very end pads the shorter lane's span", () => {
    const l = alignLanes([g("a", [4, 4], 2), g("b", [3, 4], 2)], [{ at: { a: 2, b: 2 } }]);
    expect(laneWidth(l)).toBe(8);
  });
  it("the width is the widest lane, wherever it is", () => {
    expect(laneWidth(alignLanes([g("a", [3, 4], 2), g("b", [4, 4], 2)], []))).toBe(8);
    expect(laneWidth(alignLanes([g("a", [4, 4], 2), g("b", [3, 4], 2)], []))).toBe(8);
    expect(laneWidth([])).toBe(0);
  });
  it("a group without bars gives an empty lane", () => {
    const l = alignLanes([g("a", [4, 4], 0)], []);
    expect(l[0].cells).toEqual([]);
    expect(laneSpan(l[0])).toEqual({ x0: 0, x1: 0 });
  });
  it("no groups, no lanes", () => expect(alignLanes([], [])).toEqual([]));
});

describe("anchorXs", () => {
  it("gives the x of each valid anchor, the same on every lane", () => {
    expect(anchorXs([g("a", [4, 4], 8), g("b", [3, 4], 8)], [{ at: { a: 0, b: 0 } }, { at: { a: 4, b: 4 } }])).toEqual([0, 16]);
  });
  it("skips the anchors that do not count", () => {
    expect(anchorXs([g("a", [4, 4], 4), g("b", [3, 4], 4)], [{ at: { a: 2 } }, { at: { a: 9, b: 9 } }])).toEqual([]);
  });
});

describe("collapsing", () => {
  it("collapsed groups keep their span", () => {
    const lanes = two(), a = toggleLane(lanes, "a");
    expect(a[0].collapsed).toBe(true);
    expect(a[1].collapsed).toBe(false);
    expect(laneSpan(a[0])).toEqual(laneSpan(lanes[0]));
    expect(a[0].cells).toEqual(lanes[0].cells);
  });
  it("toggling twice opens it again and never changes the input", () => {
    const lanes = two();
    expect(toggleLane(toggleLane(lanes, "a"), "a")).toEqual(lanes);
    expect(lanes[0].collapsed).toBe(false);
  });
  it("an unknown group changes nothing", () => expect(toggleLane(two(), "zz")).toEqual(two()));
  it("the span runs from the first cell to the last", () => expect(laneSpan(two()[1])).toEqual({ x0: 0, x1: 28 }));
  it("sets the collapsed lanes from a saved list", () => {
    expect(withCollapsed(two(), ["b", "x"]).map(l => l.collapsed)).toEqual([false, true]);
  });
});

describe("spanOnLane", () => {
  it("gives the x range of the bars an item covers on that lane", () => {
    const [a] = two();
    expect(spanOnLane(a, [{ from: 2, to: 3 }])).toEqual([{ from: 2, to: 3, x0: a.cells[2].x0, x1: a.cells[3].x1 }]);
  });
  it("uses the own widths of each lane: the same bars sit elsewhere on a lane with another meter", () => {
    const [a, b] = two();
    const x = (l: typeof a) => spanOnLane(l, [{ from: 1, to: 1 }])[0].x0;
    expect(x(a)).toBe(4);
    expect(x(b)).toBe(3);
  });
  it("covers the gap that waits for an anchor when the item crosses it", () => {
    const [, b] = two();
    const [r] = spanOnLane(b, [{ from: 2, to: 5 }]);
    expect(r.x0).toBe(6);
    expect(r.x1).toBe(b.cells[5].x1);
    expect(r.x1 - r.x0).toBeGreaterThan(3 * 3);
  });
  it("is cut at the last bar of the lane", () => {
    const [a] = two();
    expect(spanOnLane(a, [{ from: 6, to: 20 }])[0].x1).toBe(a.cells[7].x1);
  });
  it("leaves out an item that starts after the lane ends or is before it", () => {
    const [a] = two();
    expect(spanOnLane(a, [{ from: 9, to: 11 }, { from: -3, to: -1 }])).toEqual([]);
  });
  it("keeps what else the item carries", () => {
    const [a] = two();
    expect(spanOnLane(a, [{ from: 0, to: 0, name: "Intro" }])[0].name).toBe("Intro");
  });
});
