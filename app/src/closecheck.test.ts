import { describe, expect, it, vi } from "vitest";
import { Consolidation, ConsolidationHost, closeCheck, hasConsolidation, setConsolidationHost, settleClose } from "./closecheck";
import { compareSongs } from "./lossdiff";
import type { DirectSession, Target } from "./save";
import { bt, songOf } from "./fixtures";
import type { Beat, Note, Song } from "./model";

const one = (d: Beat["d"], s: number, f: number, note: Partial<Note> = {}): Beat => ({ d, notes: [{ s, f, ...note }] });
const gp5: Target = { family: "gp5", version: "5.10", experimental: false };
const rich = (): Song => songOf([[[[bt(4, "6/0")]], [[one(4, 4, 2, { bend: 4 })]]]]);
const without = (s: Song): Song => { const c = structuredClone(s); delete c.tracks[0].bars[1][0][0].notes[0].bend; return c; };
const sess = (verified: Song | null, over: Partial<DirectSession> = {}): DirectSession => ({ target: gp5, sourceReadOnly: false, accepted: true, verified, ...over });

describe("closeCheck", () => {
  it("only_close_events_run_the_check", () => {
    const s = rich(), spy = vi.fn(compareSongs);
    for (const ev of ["openOther", "switchTab", "save", "compare", "navigate"] as const) {
      expect(closeCheck(ev, sess(without(s)), s, spy)).toEqual({ kind: "close" });
    }
    expect(spy).not.toHaveBeenCalled();
    closeCheck("closeTab", sess(without(s)), s, spy);
    closeCheck("closeApp", sess(without(s)), s, spy);
    expect(spy).toHaveBeenCalledTimes(2);
  });
  it("closing_clean_session_closes", () => {
    const s = rich();
    expect(closeCheck("closeTab", sess(structuredClone(s)), s)).toEqual({ kind: "close" });
    expect(closeCheck("closeApp", sess(structuredClone(s)), s)).toEqual({ kind: "close" });
  });
  it("a session without a file written and verified, or without a target, closes", () => {
    const s = rich();
    expect(closeCheck("closeTab", sess(null), s)).toEqual({ kind: "close" });
    expect(closeCheck("closeTab", null, s)).toEqual({ kind: "close" });
    expect(closeCheck("closeTab", sess(without(s), { target: null }), s)).toEqual({ kind: "close" });
  });
  it("closing_rich_session_offers_three_options", () => {
    const s = rich();
    const o = closeCheck("closeTab", sess(without(s)), s);
    expect(o.kind).toBe("offer");
    if (o.kind !== "offer") return;
    expect(o.options).toEqual(["saveAsScore", "return", "discard"]);
    expect(o.report.entries.map(e => e.feature)).toEqual(["bend"]);
  });
  it("report_includes_already_accepted_differences", () => {
    const s = rich();
    const o = closeCheck("closeApp", sess(without(s), { accepted: true }), s);
    expect(o.kind === "offer" && o.report.entries.some(e => e.feature === "bend")).toBe(true);
  });
  it("a difference that is not material does not offer anything", () => {
    const s = rich(), v = structuredClone(s);
    v.tracks[0].color = "#000000";
    expect(closeCheck("closeTab", sess(v), s)).toEqual({ kind: "close" });
  });
  it("discard_is_explicit", () => {
    const s = rich();
    const o = closeCheck("closeTab", sess(without(s)), s);
    expect(o.kind === "offer" && o.options.indexOf("discard")).toBe(2);
    expect(o.kind === "offer" && o.options[0]).toBe("saveAsScore");
  });
});

describe("settleClose", () => {
  const host = (s: Song, v: Song | null, saved = true): ConsolidationHost & { calls: string[] } => {
    const calls: string[] = [];
    return { calls, find: id => (id === "t1" ? { session: sess(v), song: s } : null), saveAsScore: async id => { calls.push(`save ${id}`); return saved; } };
  };
  const ask = (c: Consolidation) => vi.fn(async () => c);
  const s = rich();
  it("closes when no host knows the tab", async () => {
    setConsolidationHost(null);
    expect(await settleClose("closeTab", "t1", ask("return"))).toBe("close");
    expect(hasConsolidation("t1")).toBe(false);
  });
  it("closes without asking when the file lacks nothing", async () => {
    setConsolidationHost(host(s, structuredClone(s)));
    const a = ask("return");
    expect(await settleClose("closeTab", "t1", a)).toBe("close");
    expect(a).not.toHaveBeenCalled();
    expect(await settleClose("closeTab", "other", a)).toBe("close");
    expect(hasConsolidation("t1")).toBe(true);
    expect(hasConsolidation("other")).toBe(false);
  });
  it("return keeps the tab open", async () => {
    const h = host(s, without(s));
    setConsolidationHost(h);
    expect(await settleClose("closeApp", "t1", ask("return"))).toBe("stay");
    expect(h.calls).toEqual([]);
  });
  it("discard closes and writes nothing", async () => {
    const h = host(s, without(s));
    setConsolidationHost(h);
    expect(await settleClose("closeTab", "t1", ask("discard"))).toBe("discarded");
    expect(h.calls).toEqual([]);
  });
  it("saving as score closes only if the save worked", async () => {
    setConsolidationHost(host(s, without(s), true));
    expect(await settleClose("closeTab", "t1", ask("saveAsScore"))).toBe("consolidated");
    const h = host(s, without(s), false);
    setConsolidationHost(h);
    expect(await settleClose("closeTab", "t1", ask("saveAsScore"))).toBe("stay");
    expect(h.calls).toEqual(["save t1"]);
    setConsolidationHost(null);
  });
});
