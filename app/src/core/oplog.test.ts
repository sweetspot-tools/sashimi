import { describe, expect, it } from "vitest";
import { build, score1 } from "./fixtures";
import type { Id } from "./ids";
import { redo, run, undo, type LogEntry } from "./oplog";

const A = "g:A" as Id, B = "g:B" as Id;
const go = (s: Parameters<typeof run>[0], op: Parameters<typeof run>[1], log: LogEntry[] = []) => {
  const r = run(s, op, "ana", log);
  if (!r.ok) throw new Error(r.error.code);
  return r.value;
};

describe("operation log", () => {
  it("freeze is logged with author and is one undo step", () => {
    const s = score1(), { score, log } = go(s, { kind: "freeze", args: { sectionId: s.sections[0].id } });
    expect(score.sections[0].state).toBe("frozen");
    expect(log[0]).toMatchObject({ op: { kind: "freeze" }, author: "ana" });
    expect(undo(log)!.score.sections[0].state).toBe("editable");
  });

  it("a rejected frozen edit appends nothing to the log", () => {
    const s = score1(), id = s.sections[0].id, { score, log } = go(s, { kind: "freeze", args: { sectionId: id } });
    const r = run(score, { kind: "edit", args: { sectionId: id, kind: "note", apply: (d: unknown) => d } }, "bo", log);
    expect(r.ok).toBe(false);
    expect(log).toHaveLength(1);
  });

  it("an op touching two linked occurrences and two groups undoes in one step", () => {
    const s = build([{ [A]: { bars: [[4, 4]] }, [B]: { bars: [[4, 4]] } }]);
    s.arrangement.push({ id: "i:linked" as Id, defId: s.sections[0].id });
    const edit = { sectionId: s.sections[0].id, kind: "note" as const, apply: (d: typeof s.sections[0]) => ({ ...d, name: "Nuovo" }) };
    const { score, log } = go(s, { kind: "edit", args: edit });
    expect(score.sections[0].name).toBe("Nuovo");
    expect(log[0].touched).toEqual(expect.arrayContaining(["i:0", "i:linked"]));
    const back = undo(log)!;
    expect(back.score).toEqual(s);
    expect(back.log.filter(e => !e.undone)).toHaveLength(0);
  });

  it("entries address entities by stable id, not by index", () => {
    const s = build([{ [A]: { bars: [[4, 4]] } }, { [A]: { bars: [[4, 4]] } }]);
    const { log } = go(s, { kind: "move", args: { instanceId: "i:0", toIndex: 1 } });
    expect(log[0].touched).toContain("i:0");
    expect(JSON.stringify(log[0].op)).not.toContain("undefined");
  });

  it("undo then redo returns a deep-equal score", () => {
    const s = build([{ [A]: { bars: [[4, 4]] } }, { [A]: { bars: [[4, 4]] } }]);
    const one = go(s, { kind: "swap", args: { a: "i:0", b: "i:1" } }), u = undo(one.log)!, r = redo(u.log)!;
    expect(u.score).toEqual(s);
    expect(r.score).toEqual(one.score);
    expect(r.log[0].undone).toBeUndefined();
    expect(redo(r.log)).toBeNull();
    expect(undo([])).toBeNull();
  });

  it("a new operation after an undo drops the undone entries", () => {
    const s = build([{ [A]: { bars: [[4, 4]] } }, { [A]: { bars: [[4, 4]] } }]);
    const one = go(s, { kind: "swap", args: { a: "i:0", b: "i:1" } }), u = undo(one.log)!;
    const two = go(s, { kind: "deleteInstance", args: { instanceId: "i:1" } }, u.log);
    expect(two.log).toHaveLength(1);
    expect(two.log[0].op.kind).toBe("deleteInstance");
  });

  it("an unknown operation is rejected", () => {
    const r = run(score1(), { kind: "nope" as never, args: {} }, "ana", []);
    expect(r.ok).toBe(false);
  });
  it("touched holds only entity ids, not the edit kind", () => {
    const s = score1(), id = s.sections[0].id;
    const { log } = go(s, { kind: "edit", args: { sectionId: id, kind: "note", apply: (d: unknown) => d } });
    expect(log[0].touched).toContain(id);
    expect(log[0].touched).not.toContain("note");
  });

  it("the log keeps at most the given number of entries, dropping the oldest", () => {
    const s = build([{ [A]: { bars: [[4, 4]] } }, { [A]: { bars: [[4, 4]] } }]);
    let cur = s, log: LogEntry[] = [];
    for (let k = 0; k < 3; k++) { const r = run(cur, { kind: "swap", args: { a: "i:0", b: "i:1" } }, "ana", log, 2); if (!r.ok) throw new Error("x"); cur = r.value.score; log = r.value.log; }
    expect(log).toHaveLength(2);
    expect(log[1].revision).toBe(cur.revision);
  });
});
