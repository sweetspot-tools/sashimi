import { beforeEach, describe, expect, it } from "vitest";
import { bt, songOf } from "./fixtures";
import { fullSupport, analyzeLoss, TargetSupport } from "./loss";
import { LossChoice, lossRows } from "./lossdialog";
import { Note } from "./model";
import { SaveIo, SavedInfo, resetSession, runSave, session } from "./savefile";
import { SourceProfile } from "./score";
import * as S from "./state";
import { st } from "./state";

const bars = () => Array.from({ length: 4 }, () => [[bt(4, "6/0"), bt(4, "5/2")]]);
const withLoss = () => {
  const s = songOf([bars(), bars()]);
  s.tracks[1].bars[2][0][1].notes[0].bend = 2;           // omitted
  s.tracks[0].bars[1][0][0].notes[0].vibrato = "wide";    // omitted, earlier bar
  s.tracks[0].bars[3][0][0].notes[0].hopo = true;         // approximated
  s.tracks[0].strings = [64, 59, 55, 50, 45, 40, 35];
  s.tracks[0].bars[0][0][0].notes = [{ s: 6, f: 0 }];     // lost
  return s;
};
const target = (): TargetSupport => { const t = fullSupport("old"); (["bend", "vibrato", "hopo"] as (keyof Note)[]).forEach(k => t.notes.delete(k)); return { ...t, maxStrings: 6 }; };

describe("lossRows", () => {
  it("rows_are_navigable_to_first_occurrence", () => {
    const rows = lossRows(analyzeLoss(withLoss(), target()));
    const bend = rows.find(r => r.label.includes("bend"))!;
    expect(bend.goto).toEqual([1, 2]);
    expect(bend.where).toMatch(/batt\. 3/);
    expect(bend.where).toMatch(/traccia 2/);
  });
  it("rows_sorted_lost_before_approximated", () => {
    const rows = lossRows(analyzeLoss(withLoss(), target()));
    const order = rows.map(r => r.category);
    expect(order[0]).toBe("lost");
    expect(order.indexOf("lost")).toBeLessThan(order.indexOf("omitted"));
    expect(order.indexOf("omitted")).toBeLessThan(order.indexOf("approximated"));
  });
  it("one row per feature, counting every occurrence", () => {
    const s = withLoss();
    s.tracks[1].bars[3][0][0].notes[0].bend = 1;
    const rows = lossRows(analyzeLoss(s, target()));
    expect(rows.filter(r => r.label.includes("bend"))).toHaveLength(1);
    expect(rows.find(r => r.label.includes("bend"))!.count).toBe(2);
  });
  it("structure facts navigate to the bar on track 1", () => {
    const s = withLoss();
    s.bars[2].repeatStart = true;
    const t = fullSupport("t"); t.bars.delete("repeatStart");
    expect(lossRows(analyzeLoss(s, t))[0].goto).toEqual([0, 2]);
  });
});

const native: SourceProfile = { path: "/m/b.score", format: "score", version: "1", fingerprint: "22".repeat(32), identity: "doc-1", readOnly: false };
function io(choice: LossChoice) {
  const calls = { reviews: 0, saved: 0, chose: 0 };
  const sys: SaveIo = {
    choosePath: async () => { calls.chose++; return "/m/copy.score"; },
    save: async (a): Promise<SavedInfo> => { calls.saved++; return { path: a.path, fingerprint: "55".repeat(32), identity: a.identity ?? "n" }; },
    report: () => {},
    review: async () => { calls.reviews++; return choice; },
    target: () => target(),
  };
  return { sys, calls };
}
beforeEach(() => {
  resetSession();
  st.song = withLoss(); st.undo = []; st.redo = []; st.anchor = null;
  st.file = { name: "b.score", format: "x", issues: [], source: native };
  S.refresh(true); S.markSaved();
});

describe("runSave with loss review", () => {
  it("cancel writes nothing and asks again next time", async () => {
    const { sys, calls } = io("cancel");
    await runSave("save", sys); await runSave("save", sys);
    expect(calls).toEqual({ reviews: 2, saved: 0, chose: 0 });
    expect(session.lossAccepted).toBe(false);
  });
  it("accept_sets_session_flag_so_next_save_is_direct", async () => {
    const { sys, calls } = io("accept");
    await runSave("save", sys);
    expect(calls.reviews).toBe(1);
    expect(calls.saved).toBe(1);
    expect(session.lossAccepted).toBe(true);
    await runSave("save", sys);
    expect(calls.reviews).toBe(1);
    expect(calls.saved).toBe(2);
  });
  it("saveNative offers a native copy through Save As and does not accept the loss", async () => {
    const { sys, calls } = io("saveNative");
    await runSave("save", sys);
    expect(calls.chose).toBe(1);
    expect(calls.saved).toBe(1);
    expect(session.lossAccepted).toBe(false);
  });
  it("a lossless document saves without a review", async () => {
    st.song = songOf([bars()]); S.refresh(true); S.markSaved();
    const { sys, calls } = io("cancel");
    await runSave("save", sys);
    expect(calls).toEqual({ reviews: 0, saved: 1, chose: 0 });
  });
});

describe("goTo", () => {
  it("moves the cursor, clears the selection and clamps", () => {
    st.anchor = { bar: 0, beat: 0 };
    S.goTo(1, 3);
    expect(st.cur).toMatchObject({ track: 1, bar: 3, beat: 0, voice: 0 });
    expect(st.anchor).toBeNull();
    S.goTo(9, 99);
    expect(st.cur.track).toBe(1);
    expect(st.cur.bar).toBe(3);
  });
});
