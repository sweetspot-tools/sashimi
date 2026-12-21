import { describe, expect, it } from "vitest";
import { Capabilities, DirectSession, EXTERNAL_CHOICES, SessionFlags, Target, activeAfter, afterSave, afterSaveAs, ensureExtension, isDirty, planCopy, planDirect, planSave } from "./save";
import { assemble } from "./loss";
import type { LossEntry } from "./loss";
import { bt, songOf } from "./fixtures";
import * as S from "./state";
import { st } from "./state";
import { SourceProfile } from "./score";

const caps = (over: Partial<Capabilities> = {}): Capabilities => ({ detect: true, read: true, preserveUnknown: false, writeSame: true, writeOtherVersion: false, lossAnalysis: true, validateByReread: true, ...over });
const flags = (over: Partial<SessionFlags> = {}): SessionFlags => ({ lossAccepted: false, externalChanged: false, lockedReadOnly: false, recoveryLevel: false, ...over });
const file = (over: Partial<SourceProfile> = {}): SourceProfile => ({ path: "/m/a.gp5", format: "gp5", version: "5.10", fingerprint: "00".repeat(32), identity: null, readOnly: false, ...over });
const reader = caps({ writeSame: false, lossAnalysis: false, validateByReread: false });

describe("planSave", () => {
  it("read_only_source_first_save_becomes_choose_target", () => {
    const p = planSave("save", file({ readOnly: true }), reader, false, flags());
    expect(p).toEqual({ kind: "chooseTarget", offer: ["score"] });
  });
  it("untitled_save_chooses_target", () => {
    expect(planSave("save", null, caps(), false, flags())).toEqual({ kind: "chooseTarget", offer: ["score"] });
  });
  it("save_writes_associated_format_when_writer_exists", () => {
    expect(planSave("save", file(), caps(), false, flags())).toEqual({ kind: "write", target: "source" });
  });
  it("first_lossy_save_requires_review", () => {
    expect(planSave("save", file(), caps(), true, flags())).toEqual({ kind: "reviewLoss" });
  });
  it("later_lossy_saves_after_acceptance_are_direct", () => {
    expect(planSave("save", file(), caps(), true, flags({ lossAccepted: true }))).toEqual({ kind: "write", target: "source" });
  });
  it("save_as_activates_written_profile", () => {
    const written = file({ path: "/m/b.score", format: "score", version: "1", identity: "d1" });
    expect(activeAfter("saveAs", file(), written)).toBe(written);
    expect(activeAfter("save", file(), written)).toBe(written);
    expect(planSave("saveAs", file(), caps(), false, flags())).toEqual({ kind: "chooseTarget", offer: ["score", "gp5"] });
  });
  it("save_copy_keeps_active_document", () => {
    const f = file();
    expect(activeAfter("saveCopy", f, file({ path: "/m/c.score", format: "score" }))).toBe(f);
    expect(activeAfter("saveCopy", null, file())).toBeNull();
  });
  it("external_change_suspends_save", () => {
    expect(planSave("save", file(), caps(), false, flags({ externalChanged: true }))).toEqual({ kind: "suspended", reason: "externalChange" });
    // a copy elsewhere is still allowed
    expect(planSave("saveCopy", file(), caps(), false, flags({ externalChanged: true })).kind).toBe("chooseTarget");
  });
  it("locked_read_only_suspends_save_but_not_a_copy", () => {
    expect(planSave("save", file(), caps(), false, flags({ lockedReadOnly: true }))).toEqual({ kind: "suspended", reason: "lockedReadOnly" });
    expect(planSave("saveAs", file(), caps(), false, flags({ lockedReadOnly: true })).kind).toBe("chooseTarget");
  });
  it("recovery_level_document_can_only_save_as", () => {
    expect(planSave("save", file(), caps(), false, flags({ recoveryLevel: true }))).toEqual({ kind: "suspended", reason: "recovery" });
    expect(planSave("saveAs", file(), caps(), false, flags({ recoveryLevel: true })).kind).toBe("chooseTarget");
  });
});

describe("ensureExtension", () => {
  it("ensure_extension_appends_when_missing", () => {
    expect(ensureExtension("Brano")).toBe("Brano.score");
    expect(ensureExtension("Mr. Brightside")).toBe("Mr. Brightside.score");
    expect(ensureExtension("a.gp5")).toBe("a.gp5.score");
  });
  it("ensure_extension_accepts_uppercase_score", () => {
    expect(ensureExtension("A.SCORE")).toBe("A.SCORE");
    expect(ensureExtension("a.Score")).toBe("a.Score");
  });
  it("ensure_extension_handles_spaces_and_non_ascii", () => {
    expect(ensureExtension("Così com'è")).toBe("Così com'è.score");
    expect(ensureExtension("  due  spazi  ")).toBe("due  spazi.score");
    expect(ensureExtension("曲")).toBe("曲.score");
  });
  it("uses another extension when asked, and never stacks an empty name", () => {
    expect(ensureExtension("x", ".scorep")).toBe("x.scorep");
    expect(ensureExtension("")).toBe("Senza titolo.score");
    expect(ensureExtension(".score")).toBe("Senza titolo.score");
  });
});

describe("isDirty", () => {
  const fresh = () => {
    st.song = songOf([[[[bt(4, "6/0"), bt(4, "5/2")]]]]);
    st.undo = []; st.redo = []; st.anchor = null; st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 };
    S.refresh(true); S.markSaved();
  };
  const bump = (to: number) => S.edit("nota", () => { st.song.tracks[0].bars[0][0][0].notes[0].f = to; });
  it("a document with nothing changed is not dirty", () => {
    fresh();
    expect(st.dirty).toBe(false);
    expect(isDirty(S.snap, S.snap)).toBe(false);
    expect(isDirty(S.snap, null)).toBe(false);
  });
  it("dirty_is_false_after_undo_to_saved_snapshot", () => {
    fresh();
    bump(3); S.markSaved();
    bump(7);
    expect(st.dirty).toBe(true);
    S.undo();
    expect(st.dirty).toBe(false);
    S.redo();
    expect(st.dirty).toBe(true);
  });
  it("dirty_is_true_after_new_edit_following_save", () => {
    fresh();
    bump(3); S.markSaved();
    expect(st.dirty).toBe(false);
    bump(4);
    expect(st.dirty).toBe(true);
    S.undo(); S.undo();
    expect(st.dirty).toBe(true); // before the saved point: different from what is on disk
  });
});

describe("external change", () => {
  it("external_change_offers_compare_merge_copy_or_reject", () => {
    expect(planSave("save", file(), caps(), false, flags({ externalChanged: true }))).toEqual({ kind: "suspended", reason: "externalChange" });
    expect(EXTERNAL_CHOICES.map(c => c[0])).toEqual(["compare", "merge", "copy", "reject"]);
  });
});

const entry = (over: Partial<LossEntry> = {}): LossEntry => ({ category: "omitted", feature: "bend", section: null, group: null, track: 0, bar: 0, count: 1, material: true, ...over });
const clean = assemble([]);
const material = assemble([entry()]);
const cosmetic = assemble([entry({ feature: "color", material: false })]);
const gp5: Target = { family: "gp5", version: "5.10", experimental: false };
const song = songOf([[[[bt(4, "6/0")]]]]);
const sess = (over: Partial<DirectSession> = {}): DirectSession => ({ target: gp5, sourceReadOnly: false, accepted: false, verified: null, ...over });

describe("direct save session policy", () => {
  it("lossless_save_writes_without_decision", () => {
    expect(planDirect(sess(), clean)).toEqual({ kind: "write" });
    expect(planDirect(sess(), cosmetic)).toEqual({ kind: "write" });
  });
  it("first_material_loss_decides", () => {
    expect(planDirect(sess(), material)).toEqual({ kind: "decide", report: material });
  });
  it("after_acceptance_saves_are_non_blocking", () => {
    const s = afterSave(sess(), song, true);
    expect(s.accepted).toBe(true);
    expect(planDirect(s, assemble([entry({ feature: "vibrato" })]))).toEqual({ kind: "write" });
  });
  it("a save without acceptance leaves the question open, and acceptance never un-happens", () => {
    const s = afterSave(sess(), song, false);
    expect(s.accepted).toBe(false);
    expect(planDirect(s, material).kind).toBe("decide");
    const t = afterSave(afterSave(sess(), song, true), song, false);
    expect(t.accepted).toBe(true);
    expect(t.verified).toBe(song);
  });
  it("read_only_source_turns_save_into_save_as", () => {
    expect(planDirect(sess({ sourceReadOnly: true }), clean)).toEqual({ kind: "saveAs" });
    expect(planDirect(sess({ sourceReadOnly: true, accepted: true }), material)).toEqual({ kind: "saveAs" });
  });
  it("a document without a target saves as", () => {
    expect(planDirect(sess({ target: null }), clean)).toEqual({ kind: "saveAs" });
  });
  it("experimental_target_is_never_implicit", () => {
    const exp: Target = { family: "gp5", version: "5.10", experimental: true };
    expect(planDirect(sess({ target: exp }), clean)).toEqual({ kind: "saveAs" });
    expect(planDirect(sess({ target: exp, accepted: true }), material)).toEqual({ kind: "saveAs" });
    const chosen = afterSaveAs(sess({ target: exp }), exp, song);
    expect(planDirect(chosen, clean)).toEqual({ kind: "write" });
    expect(planDirect(chosen, material).kind).toBe("decide");
  });
  it("save_copy_never_inherits_acceptance", () => {
    const s = afterSave(sess(), song, true);
    expect(s.accepted).toBe(true);
    expect(planCopy(material).kind).toBe("decide");
    expect(planCopy(clean).kind).toBe("write");
    expect(planCopy(cosmetic).kind).toBe("write");
    expect(planCopy.length).toBe(1);
  });
  it("save_as_changes_target_only_after_verification", () => {
    const before = sess({ sourceReadOnly: true, accepted: true });
    const to: Target = { family: "score", version: "1", experimental: false };
    const after = afterSaveAs(before, to, song);
    expect(after).toEqual({ target: to, sourceReadOnly: false, accepted: false, verified: song });
    expect(before.target).toBe(gp5);
    expect(before.accepted).toBe(true);
  });
  it("the reducers never change the session they are given", () => {
    const s = sess();
    const frozen = Object.freeze({ ...s });
    afterSave(frozen, song, true);
    afterSaveAs(frozen, gp5, song);
    expect(frozen).toEqual(s);
  });
});
