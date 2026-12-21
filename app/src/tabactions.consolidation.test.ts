import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { choiceDialog, confirmDialog } from "./dialogs";
import { askConsolidation, setConsolidationHost, type ConsolidationHost } from "./closecheck";
import { assemble } from "./loss";
import { openNew, resetTabs, setHooks, syncTab, tabs } from "./docs";
import { requestClose } from "./tabactions";
import { bt, songOf } from "./fixtures";
import { ensureIds } from "./model";
import * as S from "./state";
import { st } from "./state";
import { beginHistory } from "./history/lifecycle";
import type { DirectSession } from "./save";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: vi.fn(async () => null) }));
vi.mock("./dialogs", () => ({ message: () => {}, confirmDialog: vi.fn(), choiceDialog: vi.fn(), form: () => {}, h: (s: string) => s, dialogHost: () => ({}) }));

const rich = () => { const s = songOf([[[[bt(4, "6/0")]], [[{ d: 4, notes: [{ s: 4, f: 2, bend: 4 }] }]]]]); ensureIds(s); return s; };
const without = () => { const s = rich(); delete s.tracks[0].bars[1][0][0].notes[0].bend; return s; };
const settle = () => new Promise(r => setTimeout(r, 0));
const session = (): DirectSession => ({ target: { family: "gp5", version: "5.10", experimental: false }, sourceReadOnly: false, accepted: true, verified: without() });

let second = "", saved: string[] = [], saveWorks = true;
const host = (): ConsolidationHost => ({ find: id => (id === second ? { session: session(), song: rich() } : null), saveAsScore: async id => { saved.push(id); return saveWorks; } });

beforeEach(() => {
  vi.mocked(choiceDialog).mockReset(); vi.mocked(confirmDialog).mockReset();
  setHooks({ place: () => ({ track: 0, scrollTop: 0, zoom: 100 }), restore: () => {}, saving: () => false, stop: () => {} });
  st.song = rich(); st.undo = []; st.redo = []; st.file = null;
  S.refresh(true); S.markSaved(); beginHistory(1000);
  resetTabs();
  second = openNew();
  saved = []; saveWorks = true;
  setConsolidationHost(host());
});
afterEach(() => setConsolidationHost(null));

describe("closing a tab with an external session", () => {
  it("return keeps the tab", async () => {
    vi.mocked(choiceDialog).mockResolvedValue("return");
    requestClose(second);
    await settle();
    expect(tabs().tabs.map(t => t.id)).toContain(second);
    expect(saved).toEqual([]);
  });
  it("discard closes without a second question, also when the tab has unsaved changes", async () => {
    vi.mocked(choiceDialog).mockResolvedValue("discard");
    S.edit("nota", () => { st.song.tracks[0].bars[0][0][0].notes[0].f = 5; });
    syncTab();
    const n = tabs().tabs.length;
    requestClose(second);
    await settle();
    expect(tabs().tabs).toHaveLength(n - 1);
    expect(confirmDialog).not.toHaveBeenCalled();
  });
  it("saving as score closes the tab once it is written", async () => {
    vi.mocked(choiceDialog).mockResolvedValue("saveAsScore");
    requestClose(second);
    await settle();
    expect(saved).toEqual([second]);
    expect(tabs().tabs.map(t => t.id)).not.toContain(second);
  });
  it("a failed save keeps the tab open", async () => {
    saveWorks = false;
    vi.mocked(choiceDialog).mockResolvedValue("saveAsScore");
    requestClose(second);
    await settle();
    expect(tabs().tabs.map(t => t.id)).toContain(second);
  });
  it("a session whose file keeps everything falls back to the unsaved-changes question", async () => {
    setConsolidationHost({ find: id => (id === second ? { session: { ...session(), verified: rich() }, song: rich() } : null), saveAsScore: async () => true });
    S.edit("nota", () => { st.song.tracks[0].bars[0][0][0].notes[0].f = 5; });
    syncTab();
    requestClose(second);
    await settle();
    expect(choiceDialog).not.toHaveBeenCalled();
    expect(confirmDialog).toHaveBeenCalledTimes(1);
    expect(tabs().tabs.map(t => t.id)).toContain(second);
  });
  it("a tab without a session closes as before", async () => {
    const other = tabs().tabs[0].id;
    requestClose(other);
    await settle();
    expect(choiceDialog).not.toHaveBeenCalled();
    expect(tabs().tabs.map(t => t.id)).not.toContain(other);
  });
});

describe("the consolidation question", () => {
  it("offers saving first and as the default, discarding last, and Escape returns to the document", async () => {
    vi.mocked(choiceDialog).mockResolvedValue("return");
    const r = assemble([{ category: "omitted", feature: "bend", section: null, group: null, track: 0, bar: 1, count: 1, material: true }]);
    await askConsolidation(r);
    const [, body, actions, fallback] = vi.mocked(choiceDialog).mock.calls[0];
    expect(actions.map(a => a[0])).toEqual(["saveAsScore", "return", "discard"]);
    expect(actions.map(a => !!a[2])).toEqual([true, false, false]);
    expect(fallback).toBe("return");
    expect(body).toContain("bend");
  });
});
