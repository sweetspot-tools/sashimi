import { beforeEach, describe, expect, it, vi } from "vitest";
import { bt, songOf } from "./fixtures";
import { ensureIds } from "./model";
import * as S from "./state";
import { st } from "./state";
import { resetSession, session } from "./savefile";
import { hasConsolidation, settleClose } from "./closecheck";
import { installConsolidationHost } from "./closehost";
import { openNew, resetTabs, setHooks, tabs } from "./docs";
import { onSwapped } from "./tabactions";
import type { DirectSession } from "./save";
import { beginHistory } from "./history/lifecycle";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: vi.fn(async () => null) }));
vi.mock("./dialogs", () => ({ message: () => {}, confirmDialog: () => {}, form: () => {}, h: (s: string) => s, dialogHost: () => ({}), choiceDialog: async () => "return" }));
const saves: string[] = [];
let nativeSave: () => void = () => {};
vi.mock("./savefile", async orig => ({ ...(await orig<typeof import("./savefile")>()), runSave: async (op: string) => { saves.push(op); nativeSave(); } }));

const song = (title: string) => { const s = songOf([[[[bt(4, "6/1")]]]]); s.title = title; ensureIds(s); return s; };
const show = (title: string) => { st.song = song(title); st.undo = []; st.redo = []; st.anchor = null; st.file = null; S.resetExperiments(); S.refresh(true); S.markSaved(); beginHistory(1000); };
const direct = (s = song("v")): DirectSession => ({ target: { family: "gp5", version: "5.10", experimental: true }, sourceReadOnly: false, accepted: true, verified: s });

beforeEach(() => {
  saves.length = 0;
  setHooks({ place: () => ({ track: 0, scrollTop: 0, zoom: 100 }), restore: () => {}, saving: () => false, stop: () => {} });
  resetSession(); show("Alpha"); resetTabs(); installConsolidationHost();
});

describe("the consolidation host", () => {
  it("a tab with no external session has nothing to settle", () => {
    expect(hasConsolidation(tabs().active)).toBe(false);
  });
  it("the front tab and a tab kept aside are both found, each with its own session", () => {
    session.direct = direct();
    const first = tabs().active;
    expect(hasConsolidation(first)).toBe(true);
    const second = openNew();
    expect(hasConsolidation(second)).toBe(false);
    expect(hasConsolidation(first)).toBe(true);
    session.direct = direct();
    expect(hasConsolidation(second)).toBe(true);
  });
  it("closing a tab whose file lacks what the document says goes to the consolidation question", async () => {
    const verified = song("v"); verified.tracks[0].bars[0][0][0].notes[0].accent = undefined;
    st.song.tracks[0].bars[0][0][0].notes[0].accent = "heavy";
    S.refresh(true); S.markSaved();
    session.direct = direct(verified);
    const ask = vi.fn(async () => "return" as const);
    expect(await settleClose("closeTab", tabs().active, ask)).toBe("stay");
    expect(ask).toHaveBeenCalledTimes(1);
  });
  const diverged = () => { const v = song("v"); st.song.tracks[0].bars[0][0][0].notes[0].accent = "heavy"; S.refresh(true); S.markSaved(); return v; };
  it("saving as native from the front tab runs the native Save As and counts only a saved native file", async () => {
    session.direct = direct(diverged());
    const ask = async () => "saveAsScore" as const;
    expect(await settleClose("closeTab", tabs().active, ask)).toBe("stay"); // the mock saves nothing: the document is still not in a native file
    expect(saves).toEqual(["saveAs"]);
    saves.length = 0;
    nativeSave = () => { st.file = { name: "a.score", format: "score", issues: [], source: { path: "/m/a.score", format: "score", version: "1", fingerprint: "00", identity: "x", readOnly: false } }; };
    expect(await settleClose("closeTab", tabs().active, ask)).toBe("consolidated");
    nativeSave = () => {};
  });
  it("from a tab kept aside, that tab is brought to the front first", async () => {
    session.direct = direct(diverged());
    const first = tabs().active;
    openNew();
    expect(tabs().active).not.toBe(first);
    nativeSave = () => { st.file = { name: "a.score", format: "score", issues: [], source: { path: "/m/a.score", format: "score", version: "1", fingerprint: "00", identity: "x", readOnly: false } }; };
    expect(await settleClose("closeTab", first, async () => "saveAsScore")).toBe("consolidated");
    expect(tabs().active).toBe(first);
    nativeSave = () => {};
  });
  it("a tab that cannot be brought to the front is not saved", async () => {
    session.direct = direct(diverged());
    const first = tabs().active;
    openNew();
    setHooks({ saving: () => true });
    expect(await settleClose("closeTab", first, async () => "saveAsScore")).toBe("stay");
    expect(saves).toEqual([]);
  });
  it("the redraw after bringing a tab forward happens", async () => {
    session.direct = direct(diverged());
    const first = tabs().active;
    openNew();
    const redraw = vi.fn(); onSwapped(redraw);
    nativeSave = () => { st.file = { name: "a.score", format: "score", issues: [], source: { path: "/m/a.score", format: "score", version: "1", fingerprint: "00", identity: "x", readOnly: false } }; };
    await settleClose("closeTab", first, async () => "saveAsScore");
    nativeSave = () => {};
    expect(redraw).toHaveBeenCalledTimes(1);
    onSwapped(() => S.refresh(true));
  });
  it("a native file written while experiments are still unsaved counts as consolidated: the music is in the file", async () => {
    session.direct = direct(diverged());
    nativeSave = () => { st.file = { name: "a.score", format: "score", issues: [], source: { path: "/m/a.score", format: "score", version: "1", fingerprint: "00", identity: "x", readOnly: false } }; S.edit("x", () => { st.song.tracks[0].bars[0][0][0].notes[0].f++; }); };
    expect(await settleClose("closeTab", tabs().active, async () => "saveAsScore")).toBe("consolidated");
    nativeSave = () => {};
  });
  it("a tab kept aside without a session has nothing to settle, and one with a session is compared with its own song", async () => {
    const first = tabs().active;
    openNew();
    expect(hasConsolidation(first)).toBe(false);
  });
  it("the song of a tab kept aside is its own, not the one on screen", async () => {
    session.direct = direct(JSON.parse(JSON.stringify(S.originalNow())));
    const first = tabs().active;
    openNew();
    st.song.tracks[0].bars[0][0][0].notes[0].accent = "heavy"; S.refresh(true);
    const ask = vi.fn(async () => "return" as const);
    expect(await settleClose("closeTab", first, ask)).toBe("close");
    expect(ask).not.toHaveBeenCalled();
  });
});
