import { describe, expect, it, vi } from "vitest";
import shipped from "../../public/artists.json";
import { ArtistEntry, AffinityPort, affinity, asEntry, fold, loadIndex, search, suggestionsFor } from "./catalog";

const index: ArtistEntry[] = [
  { name: "Björk", genres: ["art pop", "electronic"] },
  { name: "Black Sabbath", genres: ["heavy metal"] },
  { name: "Sabbath Bloody Sabbath Tribute", genres: [] },
  { name: "The Beatles", genres: ["rock"] },
  { name: "Beach House", genres: ["dream pop"] },
  { name: "Massive Attack", genres: ["trip hop"] },
  { name: "Attack Attack!", genres: ["metalcore"] },
  { name: "Sigur Rós", genres: ["post-rock"] },
];

describe("catalog search", () => {
  it("search is accent and case insensitive", () => {
    expect(search(index, "bjork").map(a => a.name)).toEqual(["Björk"]);
    expect(search(index, "BJÖRK")[0].name).toBe("Björk");
    expect(search(index, "sigur ros")[0].name).toBe("Sigur Rós");
    expect(search(index, "sigur rós")[0].name).toBe("Sigur Rós");
  });
  it("prefix hits rank before substring hits", () => {
    expect(search(index, "attack").map(a => a.name)).toEqual(["Attack Attack!", "Massive Attack"]);
    expect(search(index, "sabbath").map(a => a.name)).toEqual(["Sabbath Bloody Sabbath Tribute", "Black Sabbath"]);
  });
  it("a hit on the start of a later word ranks between the two", () => {
    expect(search(index, "be").map(a => a.name)).toEqual(["Beach House", "The Beatles"]);
  });
  it("a word that starts with the search ranks before a name that merely contains it", () => {
    const list = [{ name: "Lisbeth", genres: [] }, { name: "The Beatles", genres: [] }, { name: "Beck", genres: [] }];
    expect(search(list, "be").map(a => a.name)).toEqual(["Beck", "The Beatles", "Lisbeth"]);
    expect(search(list, "sbet").map(a => a.name)).toEqual(["Lisbeth"]);
  });
  it("punctuation inside a name does not hide a hit", () => {
    expect(search([{ name: "AC/DC", genres: [] }], "acdc")).toHaveLength(1);
    expect(search([{ name: "AC/DC", genres: [] }], "ac/dc")).toHaveLength(1);
  });
  it("keeps the catalog order inside the same rank", () => {
    expect(search(index, "b").map(a => a.name)).toEqual(["Björk", "Black Sabbath", "Beach House", "Sabbath Bloody Sabbath Tribute", "The Beatles"]);
  });
  it("a limit cuts the list and the default is eight", () => {
    expect(search(index, "b", 2)).toHaveLength(2);
    const many = Array.from({ length: 30 }, (_, i) => ({ name: `Band ${i}`, genres: [] }));
    expect(search(many, "band")).toHaveLength(8);
  });
  it("an empty or blank query finds nothing", () => {
    expect(search(index, "")).toEqual([]);
    expect(search(index, "   ")).toEqual([]);
    expect(search([], "a")).toEqual([]);
  });
  it("punctuation and spacing do not hide a hit", () => {
    expect(search(index, "attack  attack").map(a => a.name)).toEqual(["Attack Attack!"]);
  });
  it("fold removes accents, case and extra spaces", () => {
    expect(fold("  Sigur   Rós ")).toBe("sigur ros");
  });
});

describe("free text and suggestions", () => {
  it("unknown artist is accepted as free text", () => {
    expect(asEntry("Mia Band")).toEqual({ name: "Mia Band", genres: [] });
    expect(asEntry("  Mia Band  ", index)).toEqual({ name: "Mia Band", genres: [] });
    expect(asEntry("   ")).toBeNull();
  });
  it("a name the catalog knows comes back with its spelling and genres", () => {
    expect(asEntry("bjork", index)).toEqual({ name: "Björk", genres: ["art pop", "electronic"] });
  });
  it("the entry returned is a copy, so editing it leaves the catalog alone", () => {
    const e = asEntry("bjork", index)!;
    e.genres.push("x");
    expect(index[0].genres).toEqual(["art pop", "electronic"]);
  });
  it("only an exact name counts as known", () => {
    expect(asEntry("bjo", index)).toEqual({ name: "bjo", genres: [] });
  });
  it("an entry offers the artist and its genres as catalog suggestions, to be confirmed", () => {
    expect(suggestionsFor(index[0])).toEqual([
      { source: "catalog", kind: "artist", name: "Björk" },
      { source: "catalog", kind: "genre", name: "art pop" },
      { source: "catalog", kind: "genre", name: "electronic" },
    ]);
  });
});

describe("affinity", () => {
  it("affinity absent means no network use", async () => {
    const fetchSpy = vi.fn(); vi.stubGlobal("fetch", fetchSpy);
    expect(await affinity(undefined, ["Björk"])).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("with a port it asks for names related to the artists", async () => {
    const port: AffinityPort = { related: vi.fn().mockResolvedValue(["Portishead", "Massive Attack"]) };
    expect(await affinity(port, ["Björk"])).toEqual(["Portishead", "Massive Attack"]);
    expect(port.related).toHaveBeenCalledWith(["Björk"]);
  });
  it("it asks nothing when there are no artists", async () => {
    const port: AffinityPort = { related: vi.fn() };
    expect(await affinity(port, [])).toEqual([]);
    expect(port.related).not.toHaveBeenCalled();
  });
  it("a failing port gives nothing instead of an error", async () => {
    expect(await affinity({ related: () => Promise.reject(new Error("offline")) }, ["x"])).toEqual([]);
  });
  it("related names already in the profile are not offered again", async () => {
    expect(await affinity({ related: async () => ["Portishead", "bjork"] }, ["Björk"])).toEqual(["Portishead"]);
  });
});

describe("shipped index", () => {
  it("is well formed and sorted, with no duplicates", () => {
    const list = shipped as ArtistEntry[];
    expect(list.length).toBeGreaterThan(100);
    expect(list.every(a => typeof a.name === "string" && a.name && Array.isArray(a.genres))).toBe(true);
    const keys = list.map(a => fold(a.name));
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual([...keys].sort((a, b) => a.localeCompare(b)));
    expect(search(list, "bjork")[0].name).toBe("Björk");
  });
  it("loadIndex reads it without a network call to anywhere but the app itself", async () => {
    const list = shipped;
    const fetchFn = vi.fn().mockResolvedValue({ ok: true, json: async () => list });
    expect(await loadIndex(fetchFn)).toEqual(list);
    expect(fetchFn).toHaveBeenCalledWith("/artists.json");
  });
  it("loadIndex returns an empty catalog when it cannot be read, so free text still works", async () => {
    expect(await loadIndex(vi.fn().mockRejectedValue(new Error("x")))).toEqual([]);
    expect(await loadIndex(vi.fn().mockResolvedValue({ ok: false, json: async () => [{ name: "x", genres: [] }] }))).toEqual([]);
    expect(await loadIndex(vi.fn().mockResolvedValue({ ok: true, json: async () => ({ length: 1, 0: { name: "x", genres: [] } }) }))).toEqual([]);
    expect(await loadIndex(vi.fn().mockResolvedValue({ ok: true, json: async () => [{ name: 1 }, { name: "ok", genres: ["g"] }, null] }))).toEqual([{ name: "ok", genres: ["g"] }]);
  });
});

describe("index build script", () => {
  it("merges duplicates ignoring case and accents, sorts, and skips comments and blank lines", async () => {
    const path = new URL("../../../scripts/build-artist-index.mjs", import.meta.url).href;
    const mod = await import(/* @vite-ignore */ path);
    const out = mod.build("# commento\n\nBjörk\tart pop;electronic\nbjork\telectronic;idm\nAbba\tpop\n  \nZ\n\tsenza nome\n");
    expect(mod.build("A\tx;x; x ;y\n")).toEqual([{ name: "A", genres: ["x", "y"] }]);
    expect(out).toEqual([{ name: "Abba", genres: ["pop"] }, { name: "Björk", genres: ["art pop", "electronic", "idm"] }, { name: "Z", genres: [] }]);
  });
});
