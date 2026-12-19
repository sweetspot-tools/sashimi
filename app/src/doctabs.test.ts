import { describe, expect, it, vi } from "vitest";
import type { Session, Workspace } from "./sessions";
import { tabDropIndex, tabsHtml } from "./doctabs";

vi.mock("./dialogs", () => ({ h: (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`), message: () => {}, confirmDialog: () => {}, form: () => {}, dialogHost: () => ({}) }));

const s = (id: string, over: Partial<Session> = {}): Session => ({ id, title: id.toUpperCase(), dirty: false, sync: "local", pendingReview: 0, track: 0, scrollTop: 0, zoom: 100, ...over });
const ws = (tabs: Session[], active: string): Workspace => ({ tabs, active });
const html = (w: Workspace) => tabsHtml(w);

describe("tabsHtml", () => {
  it("is empty for no tabs", () => expect(html(ws([], ""))).toBe(""));
  it("one tab per composition, in order, the active one selected", () => {
    const out = html(ws([s("a"), s("b"), s("c")], "b"));
    expect([...out.matchAll(/data-doctab="([^"]+)"/g)].map(m => m[1])).toEqual(["a", "b", "c"]);
    expect([...out.matchAll(/aria-selected="(true|false)"/g)].map(m => m[1])).toEqual(["false", "true", "false"]);
    expect(out.match(/role="tab"/g)).toHaveLength(3);
  });
  it("only the active tab is reachable with Tab, the others with the arrows", () => {
    const out = html(ws([s("a"), s("b")], "b"));
    expect([...out.matchAll(/data-doctab="[^"]+"[^>]*tabindex="(-?\d)"|tabindex="(-?\d)"[^>]*data-doctab="[^"]+"/g)].map(m => m[1] ?? m[2])).toEqual(["-1", "0"]);
  });
  it("shows the title and names the tab for who does not see the symbols", () => {
    const out = html(ws([s("a", { title: "Blue Moon", dirty: true, pendingReview: 2 })], "a"));
    expect(out).toContain("Blue Moon");
    expect(out).toContain('aria-label="Blue Moon, unsaved changes, 2 to review"');
  });
  it("a dot only on the tab with unsaved changes", () => {
    const out = html(ws([s("a", { dirty: true }), s("b")], "a"));
    expect(out.match(/class="dot"/g)).toHaveLength(1);
    expect(out.indexOf('class="dot"')).toBeLessThan(out.indexOf('data-doctab="b"'));
  });
  it("a count only where there is something to review, and no wording about repositories", () => {
    const out = html(ws([s("a", { pendingReview: 3 }), s("b")], "a"));
    expect(out.match(/class="badge"/g)).toHaveLength(1);
    expect(out).toContain(">3<");
    expect(out.toLowerCase()).not.toMatch(/repositor|commit|branch|pull/);
  });
  it("a glyph for a file that changed outside and for a history kept in the file, none for local", () => {
    const out = html(ws([s("a", { sync: "behind" }), s("b", { sync: "synced" }), s("c")], "a"));
    expect(out.match(/class="sync (behind|synced)"/g)).toEqual(['class="sync behind"', 'class="sync synced"']);
    expect(out).not.toContain("sync local");
    expect(out).not.toContain("undefined");
    expect(out).toContain('class="sync behind" aria-hidden="true">⇣<');
    expect(out).toContain('class="sync synced" aria-hidden="true">⇄<');
  });
  it("a single thing to review still shows", () => expect(html(ws([s("a", { pendingReview: 1 })], "a"))).toContain('class="badge" aria-hidden="true">1<'));
  it("the tabs are written one after the other with nothing between", () => expect(html(ws([s("a"), s("b")], "a"))).not.toContain("</div>,"));
  it("a close button per tab, named after the tab", () => {
    const out = html(ws([s("a", { title: "Blue" }), s("b", { title: "Red" })], "a"));
    expect([...out.matchAll(/data-doctabx="([^"]+)"[^>]*aria-label="([^"]+)"/g)].map(m => [m[1], m[2]])).toEqual([["a", "Close Blue"], ["b", "Close Red"]]);
  });
  it("an empty title shows as untitled", () => {
    const out = html(ws([s("a", { title: "" })], "a"));
    expect(out).toContain('<span class="ttl">Untitled</span>');
  });
  it("a title with markup is written as text", () => {
    const out = html(ws([s("a", { title: '<b>"x"</b>' })], "a"));
    expect(out).not.toContain("<b>");
    expect(out).toContain("&#60;b&#62;");
    expect(out).not.toContain('aria-label="<b>');
  });
});

describe("tabDropIndex", () => {
  const mids = [50, 150, 250, 350];
  it("moving a tab to the right of the one at its right", () => expect(tabDropIndex(mids, 0, 160)).toBe(1));
  it("to the end", () => expect(tabDropIndex(mids, 0, 999)).toBe(3));
  it("to the start", () => expect(tabDropIndex(mids, 3, -10)).toBe(0));
  it("stays where it is when released over itself", () => {
    expect(tabDropIndex(mids, 1, 150)).toBe(1);
    expect(tabDropIndex(mids, 2, 260)).toBe(2);
  });
  it("one place to the left", () => expect(tabDropIndex(mids, 2, 140)).toBe(1));
  it("released exactly on the middle of another tab it stays before it", () => expect(tabDropIndex(mids, 0, 150)).toBe(0));
  it("no tabs, no place", () => expect(tabDropIndex([], 0, 10)).toBe(0));
});
