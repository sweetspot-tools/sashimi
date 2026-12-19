import { describe, expect, it } from "vitest";
import { bt, songOf } from "./fixtures";
import { alignLanes } from "./lanes";
import { lanesHtml } from "./overview";

const song = () => {
  const s = songOf([[0, 1, 2, 3].map(f => [[bt(4, `6/${f}`)]]), [0, 1, 2, 3].map(() => [[]])]);
  s.groups = [{ id: "a", ts: [4, 4], bars: 4, tracks: [0] }, { id: "b", ts: [3, 4], bars: 4, tracks: [1] }];
  s.anchors = [{ at: { a: 2, b: 2 } }];
  return s;
};

describe("lanesHtml", () => {
  const html = (collapsed: string[] = []) => { const s = song(); return lanesHtml(s, alignLanes(s.groups!, s.anchors!).map(l => ({ ...l, collapsed: collapsed.includes(l.group) })), s.groups!, s.anchors!); };
  it("draws one lane per group with its name, meter and bars", () => {
    const h = html();
    expect(h.match(/class="ovlane"/g)).toHaveLength(2);
    expect(h).toContain('data-lane="a"');
    expect(h).toContain("4/4");
    expect(h).toContain("3/4");
  });
  it("a lane header says whether it is open", () => {
    expect(html()).toContain('data-lane="a" aria-expanded="true"');
    expect(html(["a"])).toContain('data-lane="a" aria-expanded="false"');
  });
  it("an open lane shows the bars of its tracks, filled where there are notes", () => {
    const h = html();
    expect(h.match(/class="ovc full"/g)).toHaveLength(4);
    expect(h.match(/class="ovc"/g)).toHaveLength(4);
  });
  it("a collapsed lane shows only its span", () => {
    const h = html(["a"]);
    expect(h.match(/class="ovc full"/g)).toBeNull();
    expect(h).toContain('class="ovsum"');
    expect(h.match(/class="ovsum"/g)).toHaveLength(1);
  });
  it("draws a line at each synchronization anchor", () => {
    expect(html().match(/class="ovanchor"/g)).toHaveLength(1);
  });
  it("never writes a bar number on a cell, so lanes do not imply the same bar", () => {
    expect(html()).not.toMatch(/data-h=/);
  });
});
