import { describe, expect, it } from "vitest";
import { GM_BANK, type LocalSounds, type SoundIntent, categoryOf, isDownloadable, resolveSound } from "./sound";
import { GM_PROGRAM } from "./midirender";
import { type Track, newTrack } from "./model";

const i = (bank: string, preset: string, category = "guitar"): SoundIntent => ({ bank, preset, category });
const t = (kind: Track["kind"] = "electric", instrument?: string): Track => ({ ...newTrack(kind, "T", 1, "#000"), ...(instrument ? { instrument } : {}) });
const L = (o: { installed?: string[]; personal?: Record<string, SoundIntent>; catalog?: string[] }): LocalSounds => ({ installed: new Set(o.installed ?? []), personal: o.personal ?? {}, catalog: new Set(o.catalog ?? []) });

describe("resolveSound", () => {
  it("composition assignment wins when the bank is installed", () => {
    const r = resolveSound(i("A", "p1"), t(), L({ installed: ["A"] }));
    expect(r.layer).toBe("composition");
    expect(r.use).toEqual(i("A", "p1"));
    expect(r.missing).toBeUndefined();
  });
  it("a missing bank falls back to the personal mapping, then to GM", () => {
    expect(resolveSound(i("X", "p"), t(), L({ personal: { electric: i("B", "q") }, installed: ["B"] })).layer).toBe("personal");
    expect(resolveSound(i("X", "p"), t(), L({})).layer).toBe("gm");
  });
  it("opening never throws for a missing bank and reports it once", () => {
    expect(resolveSound(i("X", "p"), t(), L({})).missing).toEqual({ bank: "X", downloadable: false });
  });
  it("a missing bank of the curated catalog is reported as downloadable", () => {
    expect(resolveSound(i("gm-lite", "p"), t(), L({ catalog: ["gm-lite"] })).missing).toEqual({ bank: "gm-lite", downloadable: true });
  });
  it("a track with no intent resolves to the GM emergency program for its kind", () => {
    const r = resolveSound(undefined, t("bass"), L({}));
    expect(r.use.preset).toBe("gm:33");
    expect(r.use.bank).toBe(GM_BANK);
    expect(r.layer).toBe("gm");
    expect(r.missing).toBeUndefined();
  });
  it("every kind and catalog instrument has a program", () => {
    for (const kind of ["electric", "acoustic", "bass", "keys", "drums"] as const) expect(resolveSound(undefined, t(kind), L({})).use.preset).toBe(`gm:${GM_PROGRAM[kind]}`);
    expect(resolveSound(undefined, t("acoustic", "banjo"), L({})).use.preset).toBe(`gm:${GM_PROGRAM.banjo}`);
    expect(resolveSound(undefined, t("acoustic", "unknown thing"), L({})).use.preset).toBe(`gm:${GM_PROGRAM.acoustic}`);
  });
  it("the built-in General MIDI bank is always there, even if nobody installed it", () => {
    const r = resolveSound(i(GM_BANK, "gm:40"), t(), L({}));
    expect(r.layer).toBe("composition");
    expect(r.missing).toBeUndefined();
  });
  it("a personal mapping is looked up by instrument first, then by family", () => {
    const local = L({ installed: ["B", "C"], personal: { electric: i("B", "one"), guitar: i("C", "two") } });
    expect(resolveSound(undefined, t("electric"), local).use.preset).toBe("one");
    expect(resolveSound(undefined, t("acoustic"), local).use.preset).toBe("two");
    expect(resolveSound(undefined, t("bass"), local).layer).toBe("gm");
    expect(resolveSound(undefined, t("acoustic", "banjo"), L({ installed: ["C"], personal: { plucked: i("C", "pl") } })).use.preset).toBe("pl");
  });
  it("a mapping for the exact instrument beats the kind and the family", () => {
    const local = L({ installed: ["B"], personal: { banjo: i("B", "b"), acoustic: i("B", "k"), plucked: i("B", "f") } });
    expect(resolveSound(undefined, t("acoustic", "banjo"), local).use.preset).toBe("b");
    expect(resolveSound(undefined, t("acoustic", "ukulele"), local).use.preset).toBe("k");
    expect(resolveSound(undefined, t("acoustic", "banjo"), L({ installed: ["B"], personal: { acoustic: i("B", "k"), plucked: i("B", "f") } })).use.preset).toBe("k");
  });
  it("a personal mapping that is not well formed is skipped, even for the built-in bank", () => {
    const r = resolveSound(undefined, t(), L({ personal: { electric: { bank: GM_BANK } as SoundIntent, guitar: { bank: GM_BANK, preset: 7 } as unknown as SoundIntent } }));
    expect(r.layer).toBe("gm");
    expect(r.use.preset).toBe(`gm:${GM_PROGRAM.electric}`);
  });
  it("the personal result is a copy too", () => {
    const mine = i("B", "q"), r = resolveSound(undefined, t(), L({ installed: ["B"], personal: { electric: mine } }));
    r.use.preset = "changed";
    expect(mine.preset).toBe("q");
  });
  it("a personal mapping whose bank is not installed is skipped", () => {
    const r = resolveSound(undefined, t(), L({ personal: { electric: i("B", "q") } }));
    expect(r.layer).toBe("gm");
    expect(r.missing).toBeUndefined();
  });
  it("a missing composition bank with a usable personal mapping still reports the missing bank", () => {
    const r = resolveSound(i("x1", "p"), t(), L({ installed: ["B"], personal: { electric: i("B", "q") }, catalog: ["x1"] }));
    expect(r.layer).toBe("personal");
    expect(r.missing).toEqual({ bank: "x1", downloadable: true });
  });
  it("the fallback keeps the author's category", () => {
    expect(resolveSound(i("X", "p", "lead"), t(), L({})).use.category).toBe("lead");
    expect(resolveSound(undefined, t("keys"), L({})).use.category).toBe(categoryOf(t("keys")));
  });
  it("categories group the tracks the way a player thinks", () => {
    expect(["electric", "acoustic"].map(k => categoryOf(t(k as Track["kind"])))).toEqual(["guitar", "guitar"]);
    expect([categoryOf(t("bass")), categoryOf(t("keys")), categoryOf(t("drums"))]).toEqual(["bass", "keys", "drums"]);
    expect(categoryOf(t("acoustic", "ukulele"))).toBe("plucked");
  });
  it("the result is a copy: changing it does not touch the stored intent", () => {
    const stored = i("A", "p1"), r = resolveSound(stored, t(), L({ installed: ["A"] }));
    r.use.preset = "changed";
    expect(stored.preset).toBe("p1");
  });
  it("an intent that is not well formed is treated as no intent", () => {
    const bad = [{ bank: 5, preset: "p", category: "c" }, { bank: "", preset: "p", category: "c" }, { bank: "A", preset: 1, category: "c" }, null, "A", {}] as unknown[];
    for (const x of bad) {
      const r = resolveSound(x as SoundIntent, t("bass"), L({}));
      expect(r.layer).toBe("gm");
      expect(r.missing).toBeUndefined();
    }
  });
  it("a track kind named like an object property finds no personal mapping", () => {
    for (const kind of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
      const tr = { ...t(), kind } as unknown as Track;
      const r = resolveSound(undefined, tr, L({}));
      expect(r.layer).toBe("gm");
      expect(r.use.preset).toBe("gm:0");
    }
  });
  it("a bank named like an object property is just a missing bank", () => {
    expect(resolveSound(i("__proto__", "p"), t(), L({})).missing).toEqual({ bank: "__proto__", downloadable: false });
  });
});

describe("isDownloadable", () => {
  it("only curated catalog ids are downloadable, never a url", () => {
    expect(isDownloadable("https://evil.example/x.sf2", new Set(["gm-lite"]))).toBe(false);
    expect(isDownloadable("gm-lite", new Set(["gm-lite"]))).toBe(true);
  });
  it("an id that is not in the catalog is not downloadable", () => expect(isDownloadable("other", new Set(["gm-lite"]))).toBe(false));
  it("a url is refused even if the catalog was polluted with it", () => {
    for (const bad of ["https://evil.example/x.sf2", "http://a", "//evil/x", "file:///etc/passwd", "a/b", "..", "../x", "a b", "", "A\u0000", "x".repeat(65), "-x", "gm:lite"]) expect(isDownloadable(bad, new Set([bad]))).toBe(false);
  });
  it("accepts plain ids with dots, dashes and underscores", () => {
    for (const ok of ["gm-lite", "fluid_r3.sf2", "a", "bank2", "x".repeat(64)]) expect(isDownloadable(ok, new Set([ok]))).toBe(true);
  });
  it("is case sensitive", () => expect(isDownloadable("GM-lite", new Set(["gm-lite"]))).toBe(false));
});
