import { beforeEach, describe, expect, it } from "vitest";
import { bt, songOf } from "./fixtures";
import { Level, Selection, escalate, reduce, resolveScope, selectStructuralMeasure } from "./selection";
import { refresh, st, typedSelection } from "./state";

const three = songOf([[[[bt(4)]]], [[[bt(4)]]], [[[bt(4)]]]]);
const sel = (level: Level): Selection => ({ level, from: { bar: 0, tick: 0 }, to: { bar: 0, tick: 20160 }, scope: { kind: "current" } });

describe("track scope", () => {
  it("current gives the current track", () => expect(resolveScope(three, { kind: "current" }, 1)).toEqual([1]));
  it("an explicit list stays as given", () => expect(resolveScope(three, { kind: "tracks", tracks: [0, 2] }, 1)).toEqual([0, 2]));
  it("group and all give every track, the prototype has one group", () => {
    expect(resolveScope(three, { kind: "group" }, 1)).toEqual([0, 1, 2]);
    expect(resolveScope(three, { kind: "all" }, 1)).toEqual([0, 1, 2]);
  });
});

describe("escalation", () => {
  it("escalate never returns measure, however often it is called", () => {
    let s = sel("note");
    for (let i = 0; i < 10; i++) { s = escalate(s); expect(s.level).not.toBe("measure"); }
    expect(s.level).toBe("score");
  });
  it("a plain range does not become a structural measure by escalation", () => {
    expect(escalate(sel("range")).level).not.toBe("measure");
  });
  it("selectStructuralMeasure is the only way to level measure", () => {
    const s = selectStructuralMeasure(2, 2, { kind: "all" });
    expect(s.level).toBe("measure");
    expect(s.from.bar).toBe(2);
  });
  it("reduce undoes escalate from note up to track-measure", () => {
    for (const l of ["note", "beat", "voice"] as Level[]) expect(reduce(escalate(sel(l))).level).toBe(l);
  });
  it("the same range under scope current and all has equal from and to", () => {
    const a = sel("range"), b = { ...a, scope: { kind: "all" } as const };
    expect(escalate(a).from).toEqual(escalate(b).from);
    expect(escalate(a).to).toEqual(escalate(b).to);
  });
});

describe("typed selection of the cursor", () => {
  beforeEach(() => {
    st.song = songOf([[[[bt(4, "6/0"), bt(4), bt(4), bt(4)]]]]); st.undo = []; st.anchor = null;
    st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 }; refresh(true);
  });
  it("a caret on a note is level note", () => expect(typedSelection().level).toBe("note"));
  it("a caret on an empty beat is level beat", () => { st.cur.beat = 1; expect(typedSelection().level).toBe("beat"); });
  it("selecting every beat of a bar stays level range, never measure", () => {
    st.anchor = { bar: 0, beat: 0 }; st.cur.beat = 3;
    const s = typedSelection();
    expect(s.level).toBe("range");
    expect(s.from).toEqual({ bar: 0, tick: 0 });
    expect(s.to).toEqual({ bar: 0, tick: 80640 });
  });
});
