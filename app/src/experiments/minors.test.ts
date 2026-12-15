// I minor rimandati dalla revisione finale del piano 004, ognuno visto fallire prima della correzione.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import newscoreText from "../newscore.ts?raw";
import { bt, songOf } from "../fixtures";
import { Beat, Song } from "../model";
import { recovery } from "../recoverysession";
import { markSaved, onAsk, refresh, resetExperiments, runPrepared, st } from "../state";
import { ensureIds } from "./ids";
import { createAlternative, createGroup, setActive } from "./lifecycle";
import { step } from "./selector";
import { runExperiment } from "./store";
import type { Scope } from "./types";

const cell = (f = 0): Beat[][] => [[bt(4, `1/${f}`), bt(4), bt(4), bt(4)]];
const make = (): Song => { const s = songOf([Array.from({ length: 10 }, () => cell()), Array.from({ length: 10 }, () => cell())]); ensureIds(s); return s; };
const rng = (s: Song, a: number, b: number, tracks: Scope["tracks"] = "all"): Scope => ({ kind: "measures", fromBar: s.bars[a].id!, toBar: s.bars[b].id!, tracks });

describe("step starts from the queued alternative", () => {
  it("two presses during playback move on from the queued one", () => {
    const s = make(); let e = createGroup({ groups: [] }, s, rng(s, 2, 4));
    const gid = e.groups[0].id, a = createAlternative(e, s, gid), b = createAlternative(a.exp, s, gid, "original");
    const exp = setActive(b.exp, gid, a.id);
    expect(step(exp, gid, 1)).toBe(b.id);          // senza coda: da A a B
    expect(step(exp, gid, 1, b.id)).toBe("original"); // con B in coda: da B a Originale
    expect(step(exp, gid, -1, b.id)).toBe(a.id);
  });
});

describe("recovery and presets read the Original", () => {
  beforeEach(() => {
    const s = make(); st.song = s; st.undo = []; st.redo = []; st.anchor = null; st.structural = null; st.hint = "";
    resetExperiments(); refresh(true); markSaved(); onAsk(() => {});
    runExperiment("Crea", (o, e) => {
      const g = createGroup(e, o, rng(o, 2, 4)), r = createAlternative(g, o, g.groups[0].id);
      r.exp.groups[0].alternatives[0].changes = [{ op: "cell", bar: o.bars[3].id!, track: o.tracks[0].id, cell: cell(9) }];
      return { original: o, exp: r.exp };
    });
  });
  it("captureNow writes the Original, not the working view", async () => {
    expect(st.song.tracks[0].bars[3][0][0].notes[0].f).toBe(9);
    const seen: string[] = [];
    await recovery.captureNow({ capture: async (_k, current) => { seen.push(current); }, saved: async () => {}, closed: async () => {} });
    expect(seen).toHaveLength(1);
    expect(JSON.parse(seen[0]).tracks[0].bars[3][0][0].notes[0].f).toBe(0);
  });
  it("the preset command does not read st.song", () => {
    expect(newscoreText).not.toMatch(/blank\(st\.song/);
  });
  it("runPrepared is not ok while an extension question is open", () => {
    // un ambito su una sola traccia: cambiare il metro di una battuta tocca la sincronia e chiede di estendere
    st.song = make(); resetExperiments(); refresh(true); markSaved();
    runExperiment("Crea", (o, e) => {
      const g = createGroup(e, o, rng(o, 2, 4, [o.tracks[0].id])), r = createAlternative(g, o, g.groups[0].id);
      r.exp.groups[0].alternatives[0].changes = [{ op: "cell", bar: o.bars[3].id!, track: o.tracks[0].id, cell: cell(9) }];
      return { original: o, exp: r.exp };
    });
    const asked: string[] = [];
    onAsk(title => { asked.push(title); });
    const res = runPrepared({
      rev: st.rev, label: "Metro", fingerprint: "m",
      impact: { tracks: [0, 1], occurrences: 1, globalEvents: true, syncAnchors: false, implicitDetach: false, discards: false, lossy: false },
      run: song => { song.bars[3].ts = [3, 4]; return { ok: true, diagnostics: [] }; },
    });
    expect(asked).toEqual(["Estendi l'esperimento"]);
    expect(res.ok).toBe(false);
  });
});
afterEach(() => { vi.restoreAllMocks(); });
