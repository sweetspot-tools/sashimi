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

const marked = () => { const s = song(); s.bars[0].section = "Intro"; s.bars[2].section = "Verso"; return s; };
describe("lanesHtml", () => {
  const htmlOf = (s: ReturnType<typeof song>, collapsed: string[] = [], open: string[] = []) => lanesHtml(s, alignLanes(s.groups!, s.anchors!).map(l => ({ ...l, collapsed: collapsed.includes(l.group) })), s.groups!, s.anchors!, open);
  const html = (collapsed: string[] = []) => htmlOf(song(), collapsed);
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

  describe("section chips", () => {
    it("an open lane names the sections over its own bars", () => {
      const h = htmlOf(marked());
      expect(h.match(/class="ovlsec"/g)).toHaveLength(4);
      expect(h).toContain(">Intro<");
      expect(h).toContain(">Verso<");
    });
    it("a section is as wide on a lane as that lane's bars under it, not as wide on both", () => {
      const h = htmlOf(marked()), widths = [...h.matchAll(/class="ovlsec"[^>]*width:([\d.]+)px/g)].map(m => +m[1]);
      expect(widths).toHaveLength(4);
      expect(widths[0]).not.toBe(widths[2]);
    });
    it("a linked section says which occurrence it is", () => {
      const s = song(); s.bars[0].section = "Intro"; s.bars[0].link = "L"; s.bars[2].section = "Intro"; s.bars[2].link = "L";
      const h = htmlOf(s);
      expect(h.match(/title="Intro 1\/2"/g)).toHaveLength(2);
      expect(h.match(/title="Intro 2\/2"/g)).toHaveLength(2);
    });
    it("a collapsed lane shows none", () => {
      expect(htmlOf(marked(), ["a"]).match(/class="ovlsec"/g)).toHaveLength(2);
    });
    it("a score without named sections adds no row", () => {
      expect(html()).not.toContain("ovlsec");
      expect(html()).not.toContain("ovlaneaux");
    });
    it("writes no bar number: the lanes still imply no common bar", () => {
      expect(htmlOf(marked())).not.toMatch(/data-h=|data-bar=/);
    });
  });

  describe("tempo", () => {
    const tempos = () => { const s = song(); s.bars[2].tempo = 90; return s; };
    it("is a toggle with the summary above the lanes when it is closed, and no segment", () => {
      const h = htmlOf(tempos());
      expect(h).toContain('data-tlane="tempo" aria-expanded="false"');
      expect(h).toContain("♩ = 90–120");
      expect(h).not.toContain("data-tempo=");
    });
    it("when open it gives each open lane the stepped segments over its own bars", () => {
      const h = htmlOf(tempos(), [], ["tempo"]);
      expect(h).toContain('data-tlane="tempo" aria-expanded="true"');
      expect(h.match(/data-tempo="0"/g)).toHaveLength(2);
      expect(h.match(/data-tempo="2"/g)).toHaveLength(2);
      expect(h).not.toContain("♩ = 90–120");
    });
    it("a segment is as wide as the bars of its lane under it", () => {
      const widths = [...htmlOf(tempos(), [], ["tempo"]).matchAll(/data-tempo="\d+" style="left:[\d.]+px;width:([\d.]+)px"/g)].map(m => +m[1]);
      expect(widths).toEqual([48, 48, 36, 36]);
    });
    it("a collapsed lane has no segments", () => {
      expect(htmlOf(tempos(), ["b"], ["tempo"]).match(/data-tempo="0"/g)).toHaveLength(1);
    });
    it("a segment does not name a bar either", () => {
      expect(htmlOf(tempos(), [], ["tempo"])).not.toMatch(/title="[^"]*(bar|battuta)/i);
    });
  });
});
