import { describe, expect, it } from "vitest";
import { Impact, Prepared, Visible, execute, reprepare, requiresPreview } from "./engine";
import { bt, songOf } from "./fixtures";

const calm: Impact = { tracks: [0], occurrences: 1, globalEvents: false, syncAnchors: false, implicitDetach: false, discards: false, lossy: false };
const seen: Visible = { tracks: [0, 1], occurrencesShown: false };
const prepared = (rev: number, impact: Impact = calm, run: Prepared["run"] = () => ({ ok: true, diagnostics: [] })): Prepared => ({ rev, impact, fingerprint: "f", label: "Prova", run });

describe("command engine", () => {
  it("rejects a command prepared for an older revision without mutation", () => {
    const song = songOf([[[[bt(4, "6/0")]]]]), before = structuredClone(song);
    let called = false;
    const r = execute(prepared(3, calm, s => { called = true; s.title = "cambiato"; return { ok: true, diagnostics: [] }; }), { rev: 4, song });
    expect(r).toMatchObject({ ok: false, stale: true });
    expect(called).toBe(false);
    expect(song).toEqual(before);
  });
  it("runs a command prepared for the current revision", () => {
    const song = songOf([[[[bt(4)]]]]);
    expect(execute(prepared(4, calm, s => { s.title = "nuovo"; return { ok: true, diagnostics: [] }; }), { rev: 4, song })).toMatchObject({ ok: true });
    expect(song.title).toBe("nuovo");
  });
  it("reprepare accepts identical fingerprint and impact", () => {
    expect(reprepare(prepared(3), prepared(4))).toBe("same");
  });
  it("reprepare demands a preview when impact.occurrences changed 1 to 3", () => {
    expect(reprepare(prepared(3), prepared(4, { ...calm, occurrences: 3 }))).toBe("needs-preview");
  });
  it("reprepare demands a preview when the fingerprint changed", () => {
    expect(reprepare(prepared(3), { ...prepared(4), fingerprint: "g" })).toBe("needs-preview");
  });
  it("requiresPreview is true for a track outside Visible.tracks", () => {
    expect(requiresPreview({ ...calm, tracks: [0, 2] }, seen)).toBe(true);
  });
  it("requiresPreview is false for an ordinary visible single-track edit", () => {
    expect(requiresPreview(calm, seen)).toBe(false);
  });
  it("requiresPreview is true for several occurrences unless they are shown", () => {
    expect(requiresPreview({ ...calm, occurrences: 3 }, seen)).toBe(true);
    expect(requiresPreview({ ...calm, occurrences: 3 }, { ...seen, occurrencesShown: true })).toBe(false);
  });
  it.each(["globalEvents", "syncAnchors", "implicitDetach", "discards", "lossy"] as const)("requiresPreview is true for %s", flag => {
    expect(requiresPreview({ ...calm, [flag]: true }, seen)).toBe(true);
    expect(requiresPreview({ ...calm, [flag]: true }, { tracks: [0, 1, 2], occurrencesShown: true })).toBe(true);
  });
  it("an interface cannot bypass: no parameter lowers a mandatory result", () => {
    expect(requiresPreview.length).toBe(2);
  });
});
