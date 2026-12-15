import { describe, expect, expectTypeOf, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { ensureIds } from "../model";
import { Change, diffSongs } from "./diff";
import { ACTIONS, Action, MODES, Policy, ROLES, Role, authorize, enforcementFor, validateIncoming } from "./permissions";

const review: Policy = { mode: "review-required", reviewers: ["rita@example.org"] }, direct: Policy = { mode: "direct", reviewers: [] };
const can = (role: Role, who: string, action: Action, policy: Policy) => authorize(role, who, action, policy).ok;
const musical = (): Change[] => {
  const a = songOf([[[[bt(4, "6/0"), bt(4), bt(4), bt(4)]]]]); ensureIds(a);
  const b = structuredClone(a); b.tracks[0].bars[0][0][0].notes[0].f = 5;
  return diffSongs(a, b);
};

describe("roles cover the whole composition", () => {
  it("has exactly four roles and no role or action names a section, a track or a measure", () => {
    expect([...ROLES].sort()).toEqual(["comment", "edit", "owner", "view"]);
    expectTypeOf<Role>().toEqualTypeOf<"view" | "comment" | "edit" | "owner">();
    expectTypeOf<Action>().toEqualTypeOf<"comment" | "propose" | "publish-primary" | "integrate-proposal" | "close-proposal" | "moderate">();
    expect([...ROLES, ...ACTIONS].filter(x => /section|track|bar|measure|range/.test(x))).toEqual([]);
    expect([...MODES].sort()).toEqual(["direct", "review-required"]);
  });
  it("a view role can do nothing but read", () => {
    for (const mode of [review, direct]) for (const a of ACTIONS) expect(can("view", "rita@example.org", a, mode)).toBe(false);
    expect(authorize("view", "x", "comment", review)).toMatchObject({ ok: false, why: expect.stringMatching(/view/i) });
  });
  it("a comment role may comment but not propose or publish", () => {
    for (const mode of [review, direct]) {
      expect(can("comment", "x", "comment", mode)).toBe(true);
      for (const a of ACTIONS.filter(a => a !== "comment")) expect(can("comment", "rita@example.org", a, mode)).toBe(false);
    }
    expect(authorize("comment", "x", "propose", review)).toMatchObject({ ok: false, why: expect.stringMatching(/comment/i) });
  });
  it("review required: an editor may propose, not publish, and only the owner or a listed editor integrates", () => {
    expect(can("edit", "ed", "comment", review)).toBe(true);
    expect(can("edit", "ed", "propose", review)).toBe(true);
    expect(can("edit", "ed", "publish-primary", review)).toBe(false);
    expect(can("edit", "ed", "integrate-proposal", review)).toBe(false);
    expect(can("edit", "ed", "close-proposal", review)).toBe(false);
    expect(can("edit", "rita@example.org", "integrate-proposal", review)).toBe(true);
    expect(can("edit", "rita@example.org", "close-proposal", review)).toBe(true);
    expect(can("owner", "olga", "integrate-proposal", review)).toBe(true);
    expect(can("owner", "olga", "publish-primary", review)).toBe(true);
  });
  it("a listed reviewer who can only comment cannot integrate", () => {
    expect(can("comment", "rita@example.org", "integrate-proposal", review)).toBe(false);
    expect(can("view", "rita@example.org", "integrate-proposal", review)).toBe(false);
  });
  it("direct collaboration: an editor may publish a primary version and integrate what was received", () => {
    expect(can("edit", "ed", "publish-primary", direct)).toBe(true);
    expect(can("edit", "ed", "propose", direct)).toBe(true);
    expect(can("edit", "ed", "integrate-proposal", direct)).toBe(true);
  });
  it("moderation is the owner's alone", () => {
    for (const mode of [review, direct]) { expect(can("owner", "olga", "moderate", mode)).toBe(true); expect(can("edit", "rita@example.org", "moderate", mode)).toBe(false); }
  });
  it("a refusal says why in plain words", () => {
    const r = authorize("edit", "ed", "publish-primary", review);
    expect(r.ok).toBe(false); expect(!r.ok && r.why).toMatch(/proposal/i);
    expect(!authorize("edit", "ed", "integrate-proposal", review).ok && authorize("edit", "ed", "integrate-proposal", review)).toMatchObject({ why: expect.stringMatching(/owner|reviewer/i) });
  });
});

describe("enforcement", () => {
  it("an arbitrary remote reports that the server cannot enforce roles, with the limitation text", () => {
    const e = enforcementFor({ kind: "arbitrary" });
    expect(e.serverSide).toBe(false); expect(e.note).toMatch(/this computer/i); expect(e.note).toMatch(/server/i);
  });
  it("a guided provider enforces on the server and has no limitation to report", () => {
    expect(enforcementFor({ kind: "guided", provider: "github" })).toEqual({ serverSide: true });
  });
});

describe("validateIncoming", () => {
  it("rejects musical changes from a comment role even when the package is otherwise valid", () => {
    const r = validateIncoming({ changes: musical(), comments: true }, "comment");
    expect(r.ok).toBe(false); expect(r.why).toMatch(/comment/i);
  });
  it("accepts a comments-only package from a comment role, and nothing from a view role", () => {
    expect(validateIncoming({ changes: [], comments: true }, "comment")).toEqual({ ok: true });
    expect(validateIncoming({ changes: [], comments: true }, "view").ok).toBe(false);
    expect(validateIncoming({ changes: [], comments: false }, "view").ok).toBe(false);
  });
  it("accepts musical changes from an editor and from the owner", () => {
    for (const role of ["edit", "owner"] as const) expect(validateIncoming({ changes: musical(), comments: true }, role)).toEqual({ ok: true });
  });
  it("an empty package carries nothing to reject", () => { expect(validateIncoming({ changes: [], comments: false }, "comment")).toEqual({ ok: true }); });
});
