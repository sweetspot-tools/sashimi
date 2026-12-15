import { describe, expect, it } from "vitest";
import { ALL_CODES, diag } from "./diagnostics";
import { score1 } from "./fixtures";
import { makeIdGen } from "./ids";

describe("ids", () => {
  it("id generator is deterministic", () => {
    const a = makeIdGen("s"), b = makeIdGen("s");
    expect([a("m"), a("m")]).toEqual([b("m"), b("m")]);
  });
  it("ids of different kinds never collide", () => {
    const g = makeIdGen("s");
    expect(new Set([g("m"), g("n"), g("m"), g("n")]).size).toBe(4);
  });
});

describe("diagnostics", () => {
  it("PICKUP_UNPAIRED is a warning by default and an error when strict", () => {
    expect(diag("PICKUP_UNPAIRED", {}, [], { strict: false }).severity).toBe("warning");
    expect(diag("PICKUP_UNPAIRED", {}, [], { strict: true }).severity).toBe("error");
  });
  it("every code has a kind and at least one repair category", () => {
    for (const c of ALL_CODES) {
      const d = diag(c, {}, [], { strict: false });
      expect(d.repair.length).toBeGreaterThan(0);
      expect(d.kind).toBeTruthy();
    }
  });
  it("a diagnostic carries its location and identities", () => {
    const g = makeIdGen("t"), m = g("m");
    const d = diag("MEASURE_OVERFILLED", { measureId: m }, [m], { strict: false });
    expect(d.at.measureId).toBe(m);
    expect(d.ids).toEqual([m]);
  });
});

describe("fixtures", () => {
  it("score1 has one group with every track and one definition used once", () => {
    const s = score1();
    expect(s.groups).toHaveLength(1);
    expect(s.groups[0].trackIds).toEqual(s.tracks.map(t => t.id));
    expect(s.sections).toHaveLength(1);
    expect(s.arrangement).toHaveLength(1);
  });
});
