import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { ensureIds } from "../model";
import { ScorecPackage, buildPackage } from "./package";
import { RevisionLog } from "./revisions";
import { KnownIdentity, trustOf } from "./trust";

const ada = { name: "Ada", email: "ada@example.org" };
const KEY = "ab".repeat(32), OTHER = "cd".repeat(32);

function pkg(signature?: { key: string; sig: string }, author: { name: string; email?: string } = ada): ScorecPackage {
  const a = songOf([[[[bt(4, "6/0"), bt(4), bt(4), bt(4)]]]]); ensureIds(a);
  const b = structuredClone(a); b.tracks[0].bars[0][0][0].notes[0].f = 5;
  const log = new RevisionLog(); log.commit(a, "auto", author, 1); const r = log.commit(b, "auto", author, 2)!;
  return { ...buildPackage(a, [r], [], author, "doc-1"), ...(signature ? { signature } : {}) };
}
const known: KnownIdentity[] = [{ name: "Ada Lovelace", keys: [KEY] }, { name: "Bea", keys: ["ef".repeat(32)] }];
const FORBIDDEN = /hash|key|commit/i;

describe("trustOf", () => {
  it("trustOf returns declared for an unsigned package", () => {
    const t = trustOf(pkg(), known);
    expect(t.level).toBe("declared");
    expect(t.label).toMatch(/not verified/i);
    expect(t.label).toContain("Ada");
  });
  it("signed-known when the signature matches a local identity, with the name the reader gave that person", () => {
    const t = trustOf(pkg({ key: KEY, sig: "00".repeat(64) }), known);
    expect(t.level).toBe("signed-known");
    expect(t.label).toContain("Ada Lovelace");
    expect(t.signer).toBe("Ada Lovelace");
  });
  it("a signature by someone the reader does not know is still declared, and says so", () => {
    const t = trustOf(pkg({ key: OTHER, sig: "00".repeat(64) }), known);
    expect(t.level).toBe("declared");
    expect(t.label).toMatch(/do not know/i);
    expect(t.signer).toBeUndefined();
  });
  it("remote-verified when the remote identity equals the author", () => {
    expect(trustOf(pkg(), known, "ada@example.org")).toMatchObject({ level: "remote-verified" });
    expect(trustOf(pkg(undefined, { name: "Ada" }), known, "Ada")).toMatchObject({ level: "remote-verified" });
  });
  it("a remote identity that is someone else does not raise the level", () => {
    expect(trustOf(pkg(), known, "mallory@example.org").level).toBe("declared");
    expect(trustOf(pkg(undefined, { name: "Ada" }), known, "ada").level).toBe("declared");
  });
  it("the remote is the strongest level, then a known signature, then the declaration", () => {
    const signed = pkg({ key: KEY, sig: "00".repeat(64) });
    expect(trustOf(signed, known, "ada@example.org").level).toBe("remote-verified");
    expect(trustOf(signed, known, "mallory").level).toBe("signed-known");
    expect(trustOf(signed, [], undefined).level).toBe("declared");
  });
  it("the labels are ordinary words: no hash, key or commit", () => {
    for (const t of [trustOf(pkg(), known), trustOf(pkg({ key: KEY, sig: "00".repeat(64) }), known), trustOf(pkg({ key: OTHER, sig: "00".repeat(64) }), known), trustOf(pkg(), known, "ada@example.org")]) {
      expect(t.label).not.toMatch(FORBIDDEN);
    }
  });
});
