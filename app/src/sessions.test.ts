import { describe, expect, it } from "vitest";
import { type Session, type Workspace, activate, closeTab, moveTab, openTab, refreshTab, remember, tabLabel } from "./sessions";

const s = (id: string, over: Partial<Session> = {}): Session => ({ id, title: id.toUpperCase(), dirty: false, sync: "local", pendingReview: 0, track: 0, scrollTop: 0, zoom: 100, ...over });
const empty: Workspace = { tabs: [], active: "" };
const three = () => openTab(openTab(openTab(empty, s("a")), s("b")), s("c"));
const ids = (w: Workspace) => w.tabs.map(t => t.id);

describe("openTab", () => {
  it("the first tab is the active one", () => expect(openTab(empty, s("a")).active).toBe("a"));
  it("a new tab is added at the end and becomes the active one", () => {
    const w = openTab(openTab(empty, s("a")), s("b"));
    expect(ids(w)).toEqual(["a", "b"]);
    expect(w.active).toBe("b");
  });
  it("a tab that is already open is not added twice: it becomes the active one", () => {
    const w = openTab(three(), s("a", { title: "other" }));
    expect(ids(w)).toEqual(["a", "b", "c"]);
    expect(w.active).toBe("a");
    expect(w.tabs[0].title).toBe("A");
  });
  it("does not change the workspace it is given", () => {
    const w = openTab(empty, s("a"));
    openTab(w, s("b"));
    expect(ids(w)).toEqual(["a"]);
  });
});

describe("activate", () => {
  it("remembers track, scroll and zoom per tab: the one that is left keeps what it had", () => {
    let w = openTab(openTab(empty, s("a")), s("b"));
    w = activate(w, "a", { track: 1, scrollTop: 300, zoom: 120 });
    w = activate(w, "b", { track: 2, scrollTop: 900, zoom: 140 });
    expect(w.tabs.find(t => t.id === "b")).toMatchObject({ track: 1, scrollTop: 300, zoom: 120 });
    expect(w.tabs.find(t => t.id === "a")).toMatchObject({ track: 2, scrollTop: 900, zoom: 140 });
    expect(w.active).toBe("b");
  });
  it("the tab that comes back keeps what it stored", () => {
    let w = openTab(openTab(empty, s("a", { track: 3, scrollTop: 50, zoom: 90 })), s("b"));
    w = activate(w, "a", { track: 0, scrollTop: 0, zoom: 100 });
    expect(w.tabs.find(t => t.id === "a")).toMatchObject({ track: 3, scrollTop: 50, zoom: 90 });
  });
  it("activating the tab that is already active changes nothing", () => {
    const w = three();
    expect(activate(w, "c", { track: 9, scrollTop: 9, zoom: 9 })).toBe(w);
  });
  it("an unknown tab changes nothing", () => {
    const w = three();
    expect(activate(w, "zzz", { track: 9, scrollTop: 9, zoom: 9 })).toBe(w);
  });
  it("the other tabs are not touched", () => {
    const w = activate(three(), "a", { track: 4, scrollTop: 8, zoom: 150 });
    expect(w.tabs.find(t => t.id === "a")).toMatchObject({ track: 0, scrollTop: 0, zoom: 100 });
    expect(w.tabs.find(t => t.id === "b")).toMatchObject({ track: 0, scrollTop: 0, zoom: 100 });
    expect(w.tabs.find(t => t.id === "c")).toMatchObject({ track: 4, scrollTop: 8, zoom: 150 });
  });
});

describe("remember", () => {
  it("stores the place of a tab without changing the active one", () => {
    const w = remember(three(), "a", { track: 2, scrollTop: 70, zoom: 130 });
    expect(w.tabs[0]).toMatchObject({ track: 2, scrollTop: 70, zoom: 130 });
    expect(w.tabs[1]).toMatchObject({ track: 0, scrollTop: 0, zoom: 100 });
    expect(w.active).toBe("c");
  });
  it("an unknown tab changes nothing", () => {
    const w = three();
    expect(remember(w, "zzz", { track: 2, scrollTop: 70, zoom: 130 })).toBe(w);
  });
});

describe("closeTab", () => {
  it("closing a dirty tab asks first and does not close", () => {
    const w = openTab(empty, s("a", { dirty: true }));
    expect(closeTab(w, "a", false)).toEqual({ w, needsSave: true });
    expect(closeTab(w, "a", false).w).toBe(w);
    expect(closeTab(w, "a", true).w.tabs).toHaveLength(0);
    expect(closeTab(w, "a", true).needsSave).toBe(false);
  });
  it("a clean tab closes without asking", () => {
    const r = closeTab(three(), "b", false);
    expect(ids(r.w)).toEqual(["a", "c"]);
    expect(r.needsSave).toBe(false);
  });
  it("closing the active tab activates the one that took its place, or the one before when it was the last", () => {
    const w = three();
    expect(closeTab(activate(w, "b", { track: 0, scrollTop: 0, zoom: 100 }), "b", false).w.active).toBe("c");
    expect(closeTab(w, "c", false).w.active).toBe("b");
  });
  it("closing a tab that is not active keeps the active one", () => {
    const w = three();
    expect(closeTab(w, "a", false).w.active).toBe("c");
  });
  it("closing the only tab leaves no active one", () => {
    const r = closeTab(openTab(empty, s("a")), "a", false);
    expect(r.w).toEqual({ tabs: [], active: "" });
  });
  it("an unknown tab is not an error and asks nothing", () => {
    const w = three();
    expect(closeTab(w, "zzz", false)).toEqual({ w, needsSave: false });
  });
});

describe("moveTab", () => {
  it("reorders without losing state", () => {
    const w = openTab(openTab(openTab(empty, s("a", { zoom: 150, dirty: true })), s("b")), s("c"));
    const m = moveTab(w, "a", 2);
    expect(ids(m)).toEqual(["b", "c", "a"]);
    expect(m.tabs[2]).toMatchObject({ zoom: 150, dirty: true });
    expect(m.active).toBe(w.active);
  });
  it("moves a tab to the front", () => expect(ids(moveTab(three(), "c", 0))).toEqual(["c", "a", "b"]));
  it("a target past the end puts it last, one before the start puts it first", () => {
    expect(ids(moveTab(three(), "a", 99))).toEqual(["b", "c", "a"]);
    expect(ids(moveTab(three(), "c", -4))).toEqual(["c", "a", "b"]);
  });
  it("to its own place or an unknown tab changes nothing", () => {
    const w = three();
    expect(moveTab(w, "b", 1)).toBe(w);
    expect(moveTab(w, "zzz", 0)).toBe(w);
  });
  it("past either end of the strip it stays where it already is when it is already there", () => {
    const w = three();
    expect(moveTab(w, "c", 99)).toBe(w);
    expect(moveTab(w, "a", -4)).toBe(w);
  });
  it("a target that is not a number changes nothing", () => {
    const w = three();
    expect(moveTab(w, "a", Number.NaN)).toBe(w);
  });
});

describe("refreshTab", () => {
  it("updates what the strip shows, never the place the tab remembers", () => {
    const w = refreshTab(three(), "b", { title: "New", dirty: true, sync: "behind", pendingReview: 2, track: 9 } as never);
    expect(w.tabs[1]).toMatchObject({ title: "New", dirty: true, sync: "behind", pendingReview: 2, track: 0 });
  });
  it("a field that is not given stays as it was", () => {
    const w = refreshTab(openTab(empty, s("a", { title: "Keep", dirty: true, sync: "synced", pendingReview: 3 })), "a", { dirty: false });
    expect(w.tabs[0]).toMatchObject({ title: "Keep", dirty: false, sync: "synced", pendingReview: 3 });
  });
  it("each field alone is a change", () => {
    const w = three();
    for (const shown of [{ title: "X" }, { dirty: true }, { sync: "synced" as const }, { pendingReview: 4 }]) {
      const next = refreshTab(w, "b", shown);
      expect(next).not.toBe(w);
      expect(next.tabs[1]).toMatchObject(shown);
    }
  });
  it("gives back the same workspace when nothing changed", () => {
    const w = three();
    expect(refreshTab(w, "b", { title: "B", dirty: false, sync: "local", pendingReview: 0 })).toBe(w);
  });
  it("an unknown tab changes nothing", () => {
    const w = three();
    expect(refreshTab(w, "zzz", { title: "x" })).toBe(w);
  });
});

describe("tabLabel", () => {
  it("says what the strip shows, with no wording about repositories", () => {
    expect(tabLabel(s("a", { title: "Blue" }))).toBe("Blue");
    expect(tabLabel(s("a", { title: "Blue", dirty: true }))).toBe("Blue, unsaved changes");
    expect(tabLabel(s("a", { title: "Blue", sync: "behind" }))).toBe("Blue, the file changed outside Sashimi");
    expect(tabLabel(s("a", { title: "Blue", sync: "synced" }))).toBe("Blue, history kept in the file");
    expect(tabLabel(s("a", { title: "Blue", pendingReview: 2 }))).toBe("Blue, 2 to review");
    expect(tabLabel(s("a", { title: "Blue", dirty: true, pendingReview: 1 }))).toBe("Blue, unsaved changes, 1 to review");
  });
  it("an empty title still has a name", () => expect(tabLabel(s("a", { title: "" }))).toBe("Untitled"));
});

describe("the file a tab shows", () => {
  const tab = (id: string): Session => ({ id, title: id, dirty: false, sync: "local", pendingReview: 0, track: 0, scrollTop: 0, zoom: 100 });
  it("is updated with the rest of what the strip shows", () => {
    const w = openTab({ tabs: [], active: "" }, tab("a"));
    const next = refreshTab(w, "a", { path: "/m/a.score" });
    expect(next.tabs[0].path).toBe("/m/a.score");
    expect(refreshTab(next, "a", { path: "/m/a.score" })).toBe(next);
    expect(refreshTab(next, "a", { path: null }).tabs[0].path).toBeNull();
  });
});
