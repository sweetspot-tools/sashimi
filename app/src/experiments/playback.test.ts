import { beforeEach, describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song } from "../model";
import { markSaved, refresh, resetExperiments, st, undo } from "../state";
import { ensureIds } from "./ids";
import { createAlternative, createGroup } from "./lifecycle";
import { applySwitch, switchPlan } from "./playback";
import { ex, runExperiment } from "./store";

const cell = (f = 0): Beat[][] => [[bt(4, `1/${f}`), bt(4), bt(4), bt(4)]];
let s: Song, gid: string, alt: string;
beforeEach(() => {
  s = songOf([Array.from({ length: 10 }, () => cell())]); ensureIds(s);
  st.song = s; st.undo = []; st.redo = []; st.anchor = null; st.structural = null; st.hint = "";
  resetExperiments(); refresh(true); markSaved();
  runExperiment("Crea", (o, e) => {
    const g = createGroup(e, o, { kind: "measures", fromBar: o.bars[3].id!, toBar: o.bars[5].id!, tracks: "all" });
    gid = g.groups[0].id;
    const r = createAlternative(g, o, gid); alt = r.id;
    r.exp.groups[0].alternatives[0].changes = [{ op: "cell", bar: o.bars[4].id!, track: o.tracks[0].id, cell: cell(9) }];
    r.exp.groups[0].active = "original";
    return { original: o, exp: r.exp };
  });
});

describe("switchPlan", () => {
  it("describes the song with the alternative active and the scope in bars of the song now playing", () => {
    const plan = switchPlan(gid, alt)!;
    expect(plan.scope).toEqual({ fromBar: 3, toBar: 5 });
    expect(plan.target.tracks[0].bars[4][0][0].notes[0].f).toBe(9);
    expect(ex.exp.groups[0].active).toBe("original"); // il piano non cambia nulla
  });
  it("is null for an unknown group", () => expect(switchPlan("nope", alt)).toBeNull());
});

describe("applySwitch", () => {
  it("activates the alternative in one undo step", () => {
    const n = st.undo.length;
    expect(applySwitch(gid, alt)).toBe(true);
    expect(ex.exp.groups[0].active).toBe(alt); expect(st.undo.length).toBe(n + 1);
    undo();
    expect(ex.exp.groups[0].active).toBe("original");
  });
});
