import { describe, expect, it } from "vitest";
import { adapterUsable, advancedVisible } from "./trust";

const env = { developerMode: false, experimentalWriters: false, schema: 1 };
const a = (o: Partial<Parameters<typeof adapterUsable>[0]> = {}) => ({ id: "x.y", trust: "official" as const, experimental: false, schema: [1, 1] as [number, number], ...o });

describe("adapter trust rules", () => {
  it("official_always_ok", () => {
    expect(adapterUsable(a(), env)).toEqual({ ok: true });
    expect(adapterUsable(a({ trust: "official", experimental: true }), { ...env, experimentalWriters: true })).toEqual({ ok: true });
  });
  it("unsigned_requires_developer_mode", () => {
    const r = adapterUsable(a({ trust: "unsigned" }), env);
    expect(r).toEqual({ ok: false, reason: expect.stringContaining("modalità sviluppatore") });
    expect(adapterUsable(a({ trust: "unsigned" }), { ...env, developerMode: true })).toEqual({ ok: true });
    // the experimental preference does not stand in for developer mode
    expect(adapterUsable(a({ trust: "unsigned" }), { ...env, experimentalWriters: true }).ok).toBe(false);
  });
  it("signed is usable without developer mode", () => {
    expect(adapterUsable(a({ trust: "signed" }), env)).toEqual({ ok: true });
  });
  it("experimental_hidden_without_preference", () => {
    const r = adapterUsable(a({ trust: "signed", experimental: true }), env);
    expect(r).toEqual({ ok: false, reason: expect.stringContaining("sperimentale") });
    expect(adapterUsable(a({ trust: "signed", experimental: true }), { ...env, experimentalWriters: true })).toEqual({ ok: true });
    // developer mode does not turn experimental on by itself
    expect(adapterUsable(a({ trust: "signed", experimental: true }), { ...env, developerMode: true }).ok).toBe(false);
  });
  it("schema_out_of_range_disables_without_throwing", () => {
    expect(adapterUsable(a({ schema: [2, 3] }), env)).toEqual({ ok: false, reason: expect.stringContaining("schema 2..=3") });
    expect(adapterUsable(a({ schema: [0, 0] }), env).ok).toBe(false);
    expect(adapterUsable(a({ schema: [1, 3] }), env).ok).toBe(true);
    expect(adapterUsable(a({ schema: [0, 1] }), env).ok).toBe(true);
    // official does not bypass the schema range
    expect(adapterUsable(a({ trust: "official", schema: [5, 6] }), env).ok).toBe(false);
    expect(() => adapterUsable({ id: "z", trust: "unsigned", experimental: false, schema: [] as unknown as [number, number] }, env)).not.toThrow();
    expect(adapterUsable({ id: "z", trust: "official", experimental: false, schema: [] as unknown as [number, number] }, env).ok).toBe(false);
  });
  it("an unsigned experimental adapter needs both preferences", () => {
    const u = a({ trust: "unsigned", experimental: true });
    expect(adapterUsable(u, { ...env, developerMode: true })).toEqual({ ok: false, reason: expect.stringContaining("sperimentale") });
    expect(adapterUsable(u, { ...env, experimentalWriters: true }).ok).toBe(false);
    expect(adapterUsable(u, { ...env, developerMode: true, experimentalWriters: true })).toEqual({ ok: true });
  });
  it("a manifest with no schema at all is disabled, not thrown", () => {
    for (const schema of [null, undefined, "1", 1, [1], [1, 1, 1]]) {
      expect(() => adapterUsable(a({ schema: schema as never }), env)).not.toThrow();
      expect(adapterUsable(a({ schema: schema as never }), env)).toEqual({ ok: false, reason: expect.stringContaining("sconosciuto") });
    }
  });
  it("the reason names the adapter", () => {
    expect(adapterUsable(a({ id: "acme.gp9", schema: [9, 9] }), env)).toEqual({ ok: false, reason: expect.stringContaining("acme.gp9") });
  });
  it("an unknown trust value is treated as unsigned", () => {
    expect(adapterUsable(a({ trust: "weird" as never }), env).ok).toBe(false);
  });
  it("the first failing rule wins: schema before trust before experimental", () => {
    const r = adapterUsable(a({ trust: "unsigned", experimental: true, schema: [9, 9] }), env);
    expect(r.ok === false && r.reason).toMatch(/schema/);
    const t = adapterUsable(a({ trust: "unsigned", experimental: true }), env);
    expect(t.ok === false && t.reason).toMatch(/modalità sviluppatore/);
  });
});

describe("what the interface shows", () => {
  it("experimental writers are listed only when the preference is on", () => {
    expect(advancedVisible({ experimental: true }, env)).toBe(false);
    expect(advancedVisible({ experimental: true }, { ...env, experimentalWriters: true })).toBe(true);
    expect(advancedVisible({ experimental: false }, env)).toBe(true);
  });
});
