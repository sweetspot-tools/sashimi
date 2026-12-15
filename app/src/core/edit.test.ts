import { describe, expect, it } from "vitest";
import { deleteInstance, detachFully, duplicateAsVariation, linkedDuplicate, moveInstance, swapInstances } from "./arrangement";
import { applyEdit, setSectionState, type Edit } from "./edit";
import { score1 } from "./fixtures";
import type { Id, Result, Score } from "./types";

const ok = <T,>(r: Result<T>): T => { if (!r.ok) throw new Error(r.error.message); return r.value; };
const KINDS: Edit["kind"][] = ["note", "rest", "technique", "marker", "measure", "meter", "repeat", "ending", "segment"];
/** Una sezione usata due volte, bloccata. */
function frozenTwice(): { s: Score; sectionId: Id; a: Id; b: Id } {
  const base = score1(), a = base.arrangement[0].id, sectionId = base.sections[0].id;
  const twice = ok(linkedDuplicate(base, a, 1));
  return { s: ok(setSectionState(twice, sectionId, "frozen")), sectionId, a, b: twice.arrangement[1].id };
}

describe("frozen sections", () => {
  const { s, sectionId, a, b } = frozenTwice();
  it.each(KINDS)("frozen rejects %s edits and leaves the score untouched", kind => {
    const before = JSON.stringify(s);
    const r = applyEdit(s, { sectionId, kind, apply: d => ({ ...d, name: "x" }) });
    expect(r).toMatchObject({ ok: false, error: { code: "SECTION_FROZEN", message: "section must first be unlocked" } });
    expect(JSON.stringify(s)).toBe(before);
  });
  it("every linked occurrence presents the same frozen state", () => {
    const states = s.arrangement.map(i => s.sections.find(d => d.id === i.defId)!.state);
    expect(states).toEqual(["frozen", "frozen"]);
  });
  it("arrangement ops still work on a frozen occurrence", () => {
    for (const r of [moveInstance(s, a, 1), swapInstances(s, a, b), linkedDuplicate(s, a, 2), deleteInstance(s, a)]) expect(r.ok).toBe(true);
  });
  it("freeze then unfreeze restores editability", () => {
    const open = ok(setSectionState(s, sectionId, "editable")), r = applyEdit(open, { sectionId, kind: "note", apply: d => ({ ...d, name: "y" }) });
    expect(ok(r).sections[0].name).toBe("y");
  });
  it("variation and full detach of a frozen section start editable", () => {
    for (const r of [duplicateAsVariation(s, a, 1), detachFully(s, a)]) {
      const v = ok(r), d = v.sections.at(-1)!;
      expect(d.id).not.toBe(sectionId);
      expect(applyEdit(v, { sectionId: d.id, kind: "note", apply: x => x }).ok).toBe(true);
    }
    expect(s.sections[0].state).toBe("frozen");
  });
  it("a successful edit bumps the definition revision", () => {
    const open = ok(setSectionState(s, sectionId, "editable")), r = ok(applyEdit(open, { sectionId, kind: "marker", apply: d => d }));
    expect(r.sections[0].revision).toBe(open.sections[0].revision + 1);
  });
  it("an unknown section is an error", () => expect(applyEdit(s, { sectionId: "nope" as Id, kind: "note", apply: d => d })).toMatchObject({ ok: false, error: { code: "SECTION_UNKNOWN" } }));
});
