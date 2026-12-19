import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { bt, songOf } from "./fixtures";
import { ensureIds } from "./model";
import * as S from "./state";
import { st } from "./state";
import { session } from "./savefile";
import { docKey } from "./recoverysession";
import { docHistory } from "./history/session";
import { beginHistory } from "./history/lifecycle";
import { anyDirty, closeAll, closeDoc, isPristine, moveDoc, openNew, showOpen, resetTabs, setHooks, switchTo, syncTab, tabs } from "./docs";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: vi.fn(async () => null) }));
vi.mock("./dialogs", () => ({ message: () => {}, confirmDialog: () => {}, form: () => {}, h: (s: string) => s, dialogHost: () => ({}) }));

const song = (title: string, f = 1) => { const s = songOf([[[[bt(4, `6/${f}`), bt(4), bt(4), bt(4)]], [[bt(4), bt(4), bt(4), bt(4)]]]]); s.title = title; ensureIds(s); return s; };
const show = (title: string) => {
  st.song = song(title); st.undo = []; st.redo = []; st.anchor = null; st.file = null; st.mode = "written"; st.perSystem = 0; st.perfCell = null; st.structural = null; st.gap = null; st.only = null;
  S.resetExperiments(); S.refresh(true); S.markSaved(); beginHistory(1000);
};
const fret = (f: number) => S.edit("nota", () => { st.song.tracks[0].bars[0][0][0].notes[0].f = f; });
const titles = () => tabs().tabs.map(t => t.title);
let place = { track: 0, scrollTop: 0, zoom: 100 }, restored: unknown[] = [], saving = false, stopped = 0;

beforeEach(() => {
  vi.mocked(invoke).mockClear();
  restored = []; saving = false; stopped = 0; place = { track: 0, scrollTop: 0, zoom: 100 };
  setHooks({ place: () => ({ ...place }), restore: p => void restored.push(p), saving: () => saving, stop: () => void stopped++ });
  show("Alpha");
  resetTabs();
});

describe("the tabs of the open documents", () => {
  it("start with one tab for the document on screen", () => {
    expect(titles()).toEqual(["Alpha"]);
    expect(tabs().active).toBe(tabs().tabs[0].id);
  });

  it("a new document opens in a tab of its own and the first one is kept", () => {
    const first = st.song;
    const id = openNew();
    expect(id).not.toBe("");
    expect(tabs().active).toBe(id);
    expect(tabs().tabs).toHaveLength(2);
    expect(st.song).not.toBe(first);
    expect(switchTo(tabs().tabs[0].id)).toBe(true);
    expect(st.song).toBe(first);
  });

  it("an edit in one tab marks that tab only", () => {
    const a = tabs().tabs[0].id;
    fret(5);
    syncTab();
    expect(tabs().tabs[0].dirty).toBe(true);
    const b = openNew();
    show("Beta");
    syncTab();
    expect(tabs().tabs.map(t => [t.id, t.dirty])).toEqual([[a, true], [b, false]]);
    expect(anyDirty()).toBe(true);
    switchTo(a);
    expect(st.dirty).toBe(true);
    expect(tabs().tabs.find(t => t.id === b)!.dirty).toBe(false);
  });

  it("asking whether anything is unsaved looks at the document in front too", () => {
    expect(anyDirty()).toBe(false);
    fret(5);
    expect(anyDirty()).toBe(true);
  });

  it("the title of a tab follows the song", () => {
    st.song.title = "Renamed";
    expect(syncTab()).toBe(true);
    expect(titles()).toEqual(["Renamed"]);
    expect(syncTab()).toBe(false);
  });

  it("each tab keeps its own history and flags", () => {
    docHistory().enableVersioning();
    session.externalChanged = true;
    syncTab();
    expect(tabs().tabs[0]).toMatchObject({ sync: "behind" });
    const a = tabs().tabs[0].id;
    openNew();
    show("Beta");
    syncTab();
    expect(tabs().tabs[1]).toMatchObject({ sync: "local", pendingReview: 0 });
    switchTo(a);
    expect(docHistory().versioned).toBe(true);
    expect(session.externalChanged).toBe(true);
  });

  it("the place that is left is remembered and the place that comes back is restored", () => {
    const a = tabs().tabs[0].id;
    place = { track: 1, scrollTop: 400, zoom: 140 };
    openNew();
    show("Beta");
    expect(tabs().tabs[0]).toMatchObject({ track: 1, scrollTop: 400, zoom: 140 });
    place = { track: 0, scrollTop: 25, zoom: 90 };
    switchTo(a);
    expect(restored.at(-1)).toMatchObject({ track: 1, scrollTop: 400, zoom: 140 });
    expect(tabs().tabs[1]).toMatchObject({ scrollTop: 25, zoom: 90 });
  });

  it("changing tab stops the music", () => {
    const a = tabs().tabs[0].id;
    openNew();
    expect(stopped).toBe(1);
    switchTo(a);
    expect(stopped).toBe(2);
  });

  it("nothing changes while a save is running", () => {
    saving = true;
    expect(openNew()).toBe("");
    expect(tabs().tabs).toHaveLength(1);
    saving = false;
    const a = tabs().tabs[0].id;
    openNew();
    saving = true;
    expect(switchTo(a)).toBe(false);
    expect(closeDoc(tabs().active)).toBe(false);
    expect(tabs().tabs).toHaveLength(2);
  });

  it("switching to the tab that is already active, or to one that is not there, does nothing", () => {
    const a = tabs().tabs[0].id;
    expect(switchTo(a)).toBe(false);
    expect(switchTo("zzz")).toBe(false);
    expect(stopped).toBe(0);
  });

  it("a tab shows the history kept in a file only when the document has both", () => {
    docHistory().enableVersioning();
    syncTab();
    expect(tabs().tabs[0].sync).toBe("local");
    st.file = { name: "a.score", format: "score", issues: [], source: { format: "score" } as never };
    syncTab();
    expect(tabs().tabs[0].sync).toBe("synced");
    st.file = { name: "a.gp", format: "gp", issues: [], source: { format: "gp" } as never };
    syncTab();
    expect(tabs().tabs[0].sync).toBe("local");
    docHistory().versioned = false;
    st.file = { name: "a.score", format: "score", issues: [], source: { format: "score" } as never };
    syncTab();
    expect(tabs().tabs[0].sync).toBe("local");
  });

  it("a tab counts the proposals that are still open", () => {
    docHistory().proposals.push({ closed: false } as never, { closed: true } as never, { closed: false } as never);
    syncTab();
    expect(tabs().tabs[0].pendingReview).toBe(2);
  });

  it("after a restart the old documents are gone", () => {
    openNew();
    show("Beta");
    const keep = st.song;
    resetTabs();
    expect(tabs().tabs).toHaveLength(1);
    expect(switchTo("doc1")).toBe(false);
    expect(switchTo("doc2")).toBe(false);
    expect(st.song).toBe(keep);
  });

  it("a swap writes nothing", () => {
    const a = tabs().tabs[0].id;
    vi.mocked(invoke).mockClear();
    openNew();
    switchTo(a);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("moving a tab", () => {
  it("changes the order of the strip and leaves the documents and the active tab as they are", () => {
    const a = tabs().tabs[0].id, b = openNew();
    show("Beta");
    const c = openNew();
    show("Gamma");
    syncTab();
    moveDoc(c, 0);
    expect(titles()).toEqual(["Gamma", "Alpha", "Beta"]);
    expect(tabs().active).toBe(c);
    expect(st.song.title).toBe("Gamma");
    expect(switchTo(a)).toBe(true);
    expect(st.song.title).toBe("Alpha");
    expect(tabs().tabs.map(t => t.id)).toEqual([c, a, b]);
    moveDoc(c, 2);
    expect(tabs().tabs.map(t => t.id)).toEqual([a, b, c]);
  });
});

describe("a file that is already open", () => {
  it("is not open when no tab shows it", () => {
    nativeFile("/m/a.score");
    expect(showOpen("/m/other.score")).toBe(false);
    expect(tabs().tabs).toHaveLength(1);
  });
  it("is brought in front when it sits in another tab", () => {
    nativeFile("/m/a.score");
    const a = tabs().tabs[0].id, first = st.song;
    openNew();
    show("Beta");
    nativeFile("/m/b.score");
    expect(showOpen("/m/a.score")).toBe(true);
    expect(tabs().active).toBe(a);
    expect(st.song).toBe(first);
    expect(tabs().tabs).toHaveLength(2);
  });
  it("stays as it is when it is already in front", () => {
    nativeFile("/m/a.score");
    const a = tabs().active;
    expect(showOpen("/m/a.score")).toBe(true);
    expect(tabs().active).toBe(a);
  });
  it("does not switch while a save runs", () => {
    nativeFile("/m/a.score");
    openNew();
    show("Beta");
    saving = true;
    expect(() => showOpen("/m/a.score")).toThrow();
  });
});

describe("a pristine document", () => {
  it("is one that is untitled, untouched and has no file", () => {
    expect(isPristine()).toBe(true);
  });
  it("is not one that has an edit", () => {
    fret(6);
    expect(isPristine()).toBe(false);
  });
  it("is not one that has a file", () => {
    st.file = { name: "a.score", format: "score", issues: [], source: null };
    expect(isPristine()).toBe(false);
  });
  it("is not one that is not alone", () => {
    openNew();
    show("Beta");
    expect(isPristine()).toBe(false);
  });
  it("is not one whose title was changed", () => {
    st.song.title = "Changed";
    S.refresh(true);
    expect(st.undo).toHaveLength(0);
    expect(isPristine()).toBe(false);
  });
  it("is not one that has steps even when they are saved", () => {
    fret(6);
    S.markSaved();
    expect(st.dirty).toBe(false);
    expect(isPristine()).toBe(false);
  });
  it("is not one with a step that was undone", () => {
    fret(6);
    S.undo();
    expect(isPristine()).toBe(false);
  });
});

describe("closing a document", () => {
  it("takes it away, tells the recovery and activates the next tab", () => {
    const a = tabs().tabs[0].id, keyA = docKey();
    const b = openNew();
    show("Beta");
    const second = st.song;
    expect(closeDoc(a)).toBe(true);
    expect(titles()).toEqual(["Beta"]);
    expect(tabs().active).toBe(b);
    expect(st.song).toBe(second);
    expect(vi.mocked(invoke).mock.calls.some(c => c[0] === "recovery_closed" && (c[1] as { key: string }).key === keyA)).toBe(true);
  });

  it("hands the history of the closed document to its file", () => {
    fret(8);
    const first = docHistory();
    expect(first.log.list()).toHaveLength(1);
    openNew();
    show("Beta");
    closeDoc(tabs().tabs[0].id);
    expect(first.log.list().length).toBeGreaterThan(1);
  });

  it("closing the active tab shows the one that took its place", () => {
    const a = tabs().tabs[0].id;
    const first = st.song;
    openNew();
    show("Beta");
    closeDoc(tabs().active);
    expect(tabs().active).toBe(a);
    expect(st.song).toBe(first);
  });

  it("the last tab closed leaves a fresh document in a fresh tab", () => {
    const a = tabs().tabs[0].id;
    closeDoc(a);
    expect(tabs().tabs).toHaveLength(1);
    expect(tabs().active).not.toBe(a);
    expect(st.file).toBeNull();
    expect(st.dirty).toBe(false);
    expect(isPristine()).toBe(true);
  });

  it("shows the fresh tab from the start when the last one is closed", () => {
    place = { track: 3, scrollTop: 9, zoom: 150 };
    restored = [];
    closeDoc(tabs().active);
    expect(restored).toHaveLength(1);
    expect(restored[0]).toMatchObject({ track: 0, scrollTop: 0 });
  });

  it("restores the place of the tab that is shown", () => {
    place = { track: 1, scrollTop: 77, zoom: 120 };
    const a = tabs().tabs[0].id;
    openNew();
    show("Beta");
    restored = [];
    closeDoc(tabs().active);
    expect(tabs().active).toBe(a);
    expect(restored.at(-1)).toMatchObject({ track: 1, scrollTop: 77, zoom: 120 });
  });

  it("closing a tab that is not active leaves the active one in view", () => {
    const a = tabs().tabs[0].id;
    openNew();
    show("Beta");
    openNew();
    show("Gamma");
    const c = tabs().active;
    place = { track: 2, scrollTop: 55, zoom: 140 };
    restored = [];
    closeDoc(a);
    expect(titles()).toEqual(["Beta", "Gamma"]);
    expect(tabs().active).toBe(c);
    expect(st.song.title).toBe("Gamma");
    expect(restored.at(-1)).toMatchObject({ track: 2, scrollTop: 55, zoom: 140 });
  });

  it("closing the first tab while the second is shown keeps the second", () => {
    openNew();
    show("Beta");
    const b = tabs().active;
    openNew();
    show("Gamma");
    expect(switchTo(b)).toBe(true);
    closeDoc(tabs().tabs[0].id);
    expect(tabs().active).toBe(b);
    expect(st.song.title).toBe("Beta");
  });
});

const nativeFile = (path: string) => { st.file = { name: path, format: "Sashimi (.score)", issues: [], source: { path, format: "score", version: "1", fingerprint: "00", identity: null, readOnly: false } }; };
const lockCalls = () => vi.mocked(invoke).mock.calls.filter(c => c[0] === "lock_acquire").map(c => c[1]);

describe("the file locks of the open documents", () => {
  it("switching tabs takes and drops no lock: every open document keeps its own", () => {
    nativeFile("/m/a.score");
    const a = tabs().tabs[0].id;
    openNew();
    show("Beta");
    vi.mocked(invoke).mockClear();
    expect(switchTo(a)).toBe(true);
    expect(switchTo(tabs().tabs[1].id)).toBe(true);
    expect(lockCalls()).toEqual([]);
  });

  it("closing a document lets go of its file only", () => {
    nativeFile("/m/a.score");
    openNew();
    show("Beta");
    nativeFile("/m/b.score");
    vi.mocked(invoke).mockClear();
    closeDoc(tabs().active);
    expect(lockCalls()).toEqual([{ path: null, release: "/m/b.score" }]);
  });

  it("closing a document with no native file touches no lock", () => {
    openNew();
    show("Beta");
    vi.mocked(invoke).mockClear();
    closeDoc(tabs().active);
    expect(lockCalls()).toEqual([]);
  });
});

describe("the recovery of a document that goes to the background", () => {
  const captures = () => vi.mocked(invoke).mock.calls.filter(c => c[0] === "recovery_capture").map(c => (c[1] as { key: string }).key);
  it("captures a document with unsaved work when it is parked, under its own key", () => {
    fret(5);
    const key = docKey();
    vi.mocked(invoke).mockClear();
    openNew();
    expect(captures()).toEqual([key]);
  });
  it("does so when switching away too", () => {
    const a = tabs().tabs[0].id;
    openNew();
    show("Beta");
    fret(6);
    const keyB = docKey();
    vi.mocked(invoke).mockClear();
    expect(switchTo(a)).toBe(true);
    expect(captures()).toEqual([keyB]);
  });
  it("leaves a clean document alone", () => {
    vi.mocked(invoke).mockClear();
    openNew();
    expect(captures()).toEqual([]);
  });
});

describe("closing everything", () => {
  it("closes the recovery of every document, each under its own key", async () => {
    const keys = [docKey()];
    openNew();
    show("Beta");
    keys.push(docKey());
    openNew();
    show("Gamma");
    keys.push(docKey());
    expect(new Set(keys).size).toBe(3);
    vi.mocked(invoke).mockClear();
    await closeAll();
    const closed = vi.mocked(invoke).mock.calls.filter(c => c[0] === "recovery_closed").map(c => (c[1] as { key: string }).key);
    expect(closed.sort()).toEqual([...keys].sort());
  });

  it("hands the history of every document to its file, the one in front included", async () => {
    fret(8);
    const first = docHistory();
    openNew();
    show("Beta");
    fret(9);
    const second = docHistory();
    await closeAll();
    expect(first.log.list().length).toBeGreaterThan(1);
    expect(second.log.list().length).toBeGreaterThan(1);
  });
});
