import { describe, expect, it } from "vitest";
import { bt } from "./fixtures";
import { DEFAULT_PREFS, afterStop, applyProfile, beatAt, normalizePrefs, setShow, showOf, supportsOf } from "./workspace";

describe("applyProfile", () => {
  it("changes only profile and sidebarOpen", () => {
    const p = { ...DEFAULT_PREFS, zoom: 130, view: "score" as const, tab: "review", overview: 200, pinned: ["tie"] };
    const q = applyProfile(p, "horizontal");
    expect(q.profile).toBe("horizontal");
    expect({ ...q, profile: p.profile, sidebarOpen: p.sidebarOpen }).toEqual(p);
  });
  it("the Modern profile opens the sidebar and the horizontal one closes it", () => {
    expect(applyProfile(DEFAULT_PREFS, "sidebar").sidebarOpen).toBe(true);
    expect(applyProfile(DEFAULT_PREFS, "horizontal").sidebarOpen).toBe(false);
  });
  it("does not change the preferences it is given", () => {
    const p = structuredClone(DEFAULT_PREFS);
    applyProfile(p, "horizontal");
    expect(p).toEqual(DEFAULT_PREFS);
  });
});

describe("afterStop", () => {
  const cur = { track: 1, bar: 4, voice: 0, beat: 2, s: 3 };
  it("keeps the editing cursor unless the user transfers it", () => {
    expect(afterStop(cur, { bar: 9, tick: 0 }, false)).toEqual(cur);
    expect(afterStop(cur, { bar: 9, tick: 0 }, true)).toMatchObject({ bar: 9, track: 1 });
  });
  it("with nothing playing the cursor stays even when the user asks to transfer", () => {
    expect(afterStop(cur, null, true)).toEqual(cur);
  });
  it("a transfer lands on the beat the music stopped in when it is told how to find it", () => {
    expect(afterStop(cur, { bar: 9, tick: 5000 }, true, (bar, tick) => (bar === 9 ? Math.floor(tick / 2000) : 0))).toEqual({ ...cur, bar: 9, beat: 2 });
    expect(afterStop(cur, { bar: 9, tick: 5000 }, true)).toEqual({ ...cur, bar: 9, beat: 0 });
  });
  it("does not change the cursor it is given", () => {
    const c = { ...cur };
    afterStop(c, { bar: 9, tick: 0 }, true);
    expect(c).toEqual(cur);
  });
});

describe("normalizePrefs", () => {
  it("clamps and falls back", () => {
    expect(normalizePrefs({ zoom: 900, profile: "x" })).toMatchObject({ zoom: 200, profile: "sidebar" });
    expect(normalizePrefs({ zoom: -5 }).zoom).toBe(50);
    expect(normalizePrefs({ zoom: "big" }).zoom).toBe(DEFAULT_PREFS.zoom);
    expect(normalizePrefs({ overview: 3 }).overview).toBe(80);
    expect(normalizePrefs({ sidebar: 5000 }).sidebar).toBe(600);
    expect(normalizePrefs({ sidebar: 10 }).sidebar).toBe(180);
    expect(normalizePrefs("garbage")).toEqual(DEFAULT_PREFS);
    expect(normalizePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(normalizePrefs([1, 2])).toEqual(DEFAULT_PREFS);
  });
  it("a value that is not one of the allowed ones falls back to the default", () => {
    const q = normalizePrefs({ theme: "sepia", panel: "x", layout: "tall", view: "all", entryStep: "jump", dimVoices: "yes", sidebarOpen: 1, overviewOpen: "no" });
    expect(q).toEqual(DEFAULT_PREFS);
  });
  it("keeps what is valid, author and language included", () => {
    const raw = { profile: "horizontal", tab: "review", sidebarOpen: false, sidebar: 300, zoom: 130, view: "score", theme: "dark", panel: "keyboard", overview: 200, overviewOpen: false, layout: "page", entryStep: "next", dimVoices: false, topHidden: ["a"], pinned: ["tie"], hidden: ["x"], closed: ["g"], rows: [["a", "b"], ["c"]], tools: { g: ["a", "b"] }, trackShow: { t1: "tab", t2: "staff" }, locale: "it", author: { name: "Ada", email: "ada@example.org" } };
    expect(normalizePrefs(raw)).toEqual(raw);
  });
  it("is stable: normalizing its own result changes nothing", () => {
    const once = normalizePrefs({ zoom: 900, author: { name: "  " }, pinned: [1, "a"], locale: "fr" });
    expect(normalizePrefs(once)).toEqual(once);
  });
  it("drops keys it does not know", () => {
    expect(Object.keys(normalizePrefs({ zoom: 120, evil: 1, __proto__: { x: 1 } }))).toEqual(Object.keys(DEFAULT_PREFS));
  });
  it("list fields keep only strings and rows only lists of strings", () => {
    const q = normalizePrefs({ pinned: ["a", 3, null, "b"], rows: [["a", 1], "x", ["b"]], tools: { g: ["a", 2], h: "no" }, topHidden: "z" });
    expect(q.pinned).toEqual(["a", "b"]);
    expect(q.rows).toEqual([["a"], ["b"]]);
    expect(q.tools).toEqual({ g: ["a"] });
    expect(q.topHidden).toEqual([]);
  });
  it("the author keeps a name; a missing or blank one falls back, and an e-mail is kept only as text", () => {
    expect(normalizePrefs({ author: { name: "" } }).author).toEqual(DEFAULT_PREFS.author);
    expect(normalizePrefs({ author: "Ada" }).author).toEqual(DEFAULT_PREFS.author);
    expect(normalizePrefs({ author: { name: "Ada", email: 5 } }).author).toEqual({ name: "Ada" });
  });
  it("a blank e-mail is dropped and an author name is cut at a length the history accepts", () => {
    expect(normalizePrefs({ author: { name: "Ada", email: "  " } }).author).toEqual({ name: "Ada" });
    expect(normalizePrefs({ author: { name: "x".repeat(5000) } }).author.name).toHaveLength(1000);
  });
  it("numbers that are not finite fall back to the default and an empty tab does too", () => {
    expect(normalizePrefs({ zoom: Infinity, sidebar: NaN }).zoom).toBe(DEFAULT_PREFS.zoom);
    expect(normalizePrefs({ sidebar: NaN }).sidebar).toBe(DEFAULT_PREFS.sidebar);
    expect(normalizePrefs({ tab: "" }).tab).toBe(DEFAULT_PREFS.tab);
  });
  it("the language is one the application knows, or follows the system", () => {
    expect(normalizePrefs({ locale: "en" }).locale).toBe("en");
    expect(normalizePrefs({ locale: "klingon" }).locale).toBe(DEFAULT_PREFS.locale);
  });
  it("returns lists that are not shared with the defaults", () => {
    const q = normalizePrefs({});
    q.pinned.push("x"); q.author.name = "Z";
    expect(DEFAULT_PREFS.pinned).toEqual([]);
    expect(DEFAULT_PREFS.author.name).toBe("Me");
  });
});

describe("beatAt", () => {
  const voice = [bt(4), bt(8), bt(8), bt(4)]; // starts at 0, 20160, 30240, 40320
  it("finds the beat a point falls in", () => {
    expect([0, 100, 20159, 20160, 30239, 30240, 40319, 40320, 60479].map(t => beatAt(voice, t))).toEqual([0, 0, 0, 1, 1, 2, 2, 3, 3]);
  });
  it("a point past the end is in the last beat and an empty voice has beat 0", () => {
    expect(beatAt(voice, 999999)).toBe(3);
    expect(beatAt([], 50)).toBe(0);
  });
  it("counts dots and tuplets as the music does", () => {
    const dotted = { ...bt(4), dots: 1 as const };
    expect(beatAt([dotted, bt(8)], 30239)).toBe(0);
    expect(beatAt([dotted, bt(8)], 30240)).toBe(1);
  });
});

describe("what a track shows is a personal choice", () => {
  const ALL = ["both", "staff", "tab"] as const;
  it("falls back to both for a fretted track and staff for keys", () => {
    expect(showOf(DEFAULT_PREFS, "g1", [...ALL])).toBe("both");
    expect(showOf(DEFAULT_PREFS, "p1", ["staff"])).toBe("staff");
  });
  it("ignores a stored choice the track does not support", () => {
    const p = { ...DEFAULT_PREFS, trackShow: { p1: "tab" as const } };
    expect(showOf(p, "p1", ["staff"])).toBe("staff");
  });
  it("without a choice, both comes first when the track can show it, otherwise the first it supports", () => {
    expect(showOf(DEFAULT_PREFS, "x", ["tab", "both"])).toBe("both");
    expect(showOf(DEFAULT_PREFS, "x", ["tab", "staff"])).toBe("tab");
    expect(showOf(DEFAULT_PREFS, "x", [])).toBe("both");
  });
  it("uses the stored choice when the track supports it", () => {
    const p = { ...DEFAULT_PREFS, trackShow: { g1: "tab" as const } };
    expect(showOf(p, "g1", [...ALL])).toBe("tab");
  });
  it("what the document says is only where a track starts: a stored choice wins and an unsupported one is ignored", () => {
    expect(showOf(DEFAULT_PREFS, "g1", [...ALL], "staff")).toBe("staff");
    expect(showOf({ ...DEFAULT_PREFS, trackShow: { g1: "tab" } }, "g1", [...ALL], "staff")).toBe("tab");
    expect(showOf(DEFAULT_PREFS, "p1", ["staff"], "tab")).toBe("staff");
  });
  it("setShow keeps the choice for that track only and does not change the preferences it is given", () => {
    const p = structuredClone(DEFAULT_PREFS);
    const q = setShow(p, "g1", "tab", [...ALL]);
    expect(q.trackShow).toEqual({ g1: "tab" });
    expect(p).toEqual(DEFAULT_PREFS);
    expect(setShow(q, "g2", "staff", [...ALL]).trackShow).toEqual({ g1: "tab", g2: "staff" });
  });
  it("setShow refuses a choice the track does not support", () => {
    expect(setShow(DEFAULT_PREFS, "p1", "tab", ["staff"])).toBe(DEFAULT_PREFS);
  });
  it("what a track supports comes from its kind unless the document says otherwise", () => {
    expect(supportsOf({ kind: "keys" })).toEqual(["staff"]);
    expect(supportsOf({ kind: "electric" })).toEqual(["both", "staff", "tab"]);
    expect(supportsOf({ kind: "keys", supports: ["both", "tab"] })).toEqual(["both", "tab"]);
    expect(supportsOf({ kind: "bass", supports: [] })).toEqual(["both", "staff", "tab"]);
  });
  it("the stored choices are read defensively and are part of the defaults", () => {
    expect(DEFAULT_PREFS.trackShow).toEqual({});
    expect(normalizePrefs({ trackShow: { a: "tab", b: "huge", c: 3 } }).trackShow).toEqual({ a: "tab" });
    expect(normalizePrefs({ trackShow: [1] }).trackShow).toEqual({});
    const many = Object.fromEntries(Array.from({ length: 1500 }, (_, i) => [`t${i}`, "tab"]));
    expect(Object.keys(normalizePrefs({ trackShow: many }).trackShow)).toHaveLength(1000);
  });
});
