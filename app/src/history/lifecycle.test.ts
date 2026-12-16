import { beforeEach, describe, expect, it, vi } from "vitest";
import { bt, songOf } from "../fixtures";
import { ensureIds } from "../model";
import * as S from "../state";
import { prefs, st } from "../state";
import { beginHistory, closeHistory } from "./lifecycle";
import { docHistory, resetHistory } from "./session";

const messages: string[][] = [];
vi.mock("../dialogs", () => ({ message: (...a: string[]) => void messages.push(a), confirmDialog: () => {}, form: () => {}, h: (s: string) => s, dialogHost: () => ({}) }));

const open = () => {
  const s = songOf([[[[bt(4, "6/1"), bt(4), bt(4), bt(4)]], [[bt(4, "6/2"), bt(4), bt(4), bt(4)]]]]); ensureIds(s);
  st.song = s; st.undo = []; st.redo = []; st.anchor = null;
  S.resetExperiments(); S.refresh(true); S.markSaved();
};
const fret = (f: number, bar = 0) => S.edit("nota", () => { st.song.tracks[0].bars[bar][0][0].notes[0].f = f; });

beforeEach(() => { messages.length = 0; resetHistory(); open(); });

describe("document lifecycle", () => {
  it("opening records the state as the first version, with the author of the preferences", () => {
    beginHistory(1000);
    const list = docHistory().log.list();
    expect(list).toHaveLength(1);
    expect(list[0].author).toEqual(prefs.author);
    expect(list[0].song.tracks[0].bars[0][0][0].notes[0].f).toBe(1);
  });
  it("closing cleanly after edits makes one revision of the original, with the session time, and a second close makes none", () => {
    beginHistory(1000);
    fret(7);
    const r = closeHistory(1000 + 90_000);
    expect(r).toMatchObject({ kind: "auto", sessionMs: 90_000 });
    expect(r!.song.tracks[0].bars[0][0][0].notes[0].f).toBe(7);
    expect(docHistory().log.list()).toHaveLength(2);
    expect(closeHistory(1000 + 100_000)).toBeNull();
  });
  it("closing a document that was not changed makes nothing", () => {
    beginHistory(0);
    expect(closeHistory(5000)).toBeNull();
    expect(docHistory().log.list()).toHaveLength(1);
  });
  it("closing records the Original, never the working view of an active alternative", () => {
    beginHistory(0);
    S.ex.exp = { groups: [{ id: "g", name: "g", active: "alt", alts: [] } as never] };
    try {
      st.song = { ...structuredClone(st.song), title: "Working view" };
      expect(closeHistory(5000)).toBeNull();
      expect(docHistory().log.list()).toHaveLength(1);
    } finally { S.ex.exp = { groups: [] }; }
  });
  it("beginning a new document replaces the history of the old one", () => {
    beginHistory(0); fret(3); closeHistory(10);
    open(); beginHistory(20);
    expect(docHistory().log.list()).toHaveLength(1);
    expect(docHistory().proposals).toEqual([]);
  });
});

describe("applying a state to the open document", () => {
  it("replaces the music as one change that undo takes back", async () => {
    const { adopt } = await import("./reviewPanel");
    beginHistory(0);
    const target = structuredClone(S.originalNow()); target.tracks[0].bars[1][0][0].notes[0].f = 9;
    expect(adopt(target, "Applica")).toBe(true);
    expect(st.song.tracks[0].bars[1][0][0].notes[0].f).toBe(9);
    expect(st.undo.at(-1)!.label).toBe("Applica");
    S.undo();
    expect(st.song.tracks[0].bars[1][0][0].notes[0].f).toBe(2);
  });
  it("the document does not share its objects with the state it received, so editing never changes a revision", async () => {
    const { adopt } = await import("./reviewPanel");
    const target = structuredClone(S.originalNow()); target.tracks[0].bars[1][0][0].notes[0].f = 9;
    const frozen = JSON.stringify(target);
    adopt(target, "Applica");
    fret(5, 1);
    expect(JSON.stringify(target)).toBe(frozen);
  });
  it("says it did not happen when the editor refused the change, here a frozen section", async () => {
    const { adopt } = await import("./reviewPanel");
    S.edit("sezione", () => { Object.assign(st.song.bars[0], { section: "A", frozen: true }); });
    const target = structuredClone(S.originalNow()); target.tracks[0].bars[0][0][0].notes[0].f = 9;
    const before = JSON.stringify(S.originalNow());
    expect(adopt(target, "Applica")).toBe(false);
    expect(JSON.stringify(S.originalNow())).toBe(before);
  });
  it("keeps the identities of what it received, so comments and later changes still find their targets", async () => {
    const { adopt } = await import("./reviewPanel");
    const target = structuredClone(S.originalNow()); target.tracks[0].bars[1][0][0].notes[0].f = 9;
    const ids = JSON.stringify([target.bars.map(b => b.id), target.tracks.map(t => t.id), target.tracks[0].bars.flat(2).map(b => [b.id, b.notes.map(n => n.id)])]);
    adopt(target, "Applica");
    const got = S.originalNow();
    expect(JSON.stringify([got.bars.map(b => b.id), got.tracks.map(t => t.id), got.tracks[0].bars.flat(2).map(b => [b.id, b.notes.map(n => n.id)])])).toBe(ids);
  });
  it("is refused while an alternative is active, with a word to the user, and changes nothing", async () => {
    const { adopt } = await import("./reviewPanel");
    S.ex.exp = { groups: [{ id: "g", name: "g", active: "alt", alts: [] } as never] };
    try {
      const before = JSON.stringify(st.song);
      expect(adopt(structuredClone(st.song), "Applica")).toBe(false);
      expect(JSON.stringify(st.song)).toBe(before);
      expect(messages).toHaveLength(1);
    } finally { S.ex.exp = { groups: [] }; }
  });
});
