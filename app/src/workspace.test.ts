import { describe, expect, it } from "vitest";
import { bt } from "./fixtures";
import { DEFAULT_PREFS, RESERVED_KEYS, STRIP, TAB_IDS, afterStop, applyProfile, beatAt, bindKey, effectiveKey, hintTabs, moveTab, normalizePrefs, propertiesTab, setShow, showOf, sidebarTab, supportsOf, visibleTabs, withTabHidden, clampScale, fixedSystems, overviewPx, reindexTrack, resizeOverview, trackDropIndex, scorePalette, scoreZoom, sideMode, stepOverview, structureCommands, returnToShared, toggleOverview } from "./workspace";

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
    const q = normalizePrefs({ theme: "sepia", panel: "x", view: "all", entryStep: "jump", dimVoices: "yes", sidebarOpen: 1, overviewOpen: "no" });
    expect(q).toEqual(DEFAULT_PREFS);
  });
  it("the old simulated page view is gone: a stored layout is dropped", () => {
    expect("layout" in normalizePrefs({ layout: "page" })).toBe(false);
  });
  it("keeps what is valid, author and language included", () => {
    const raw = { profile: "horizontal", tab: "review", sidebarOpen: false, sidebar: 300, zoom: 130, view: "score", theme: "dark", panel: "keyboard", overview: 200, overviewOpen: false, uiScale: 1.3, scoreDark: true, side: "left", allowIndependent: true, collapsedGroups: ["g1"], lanesOpen: ["tempo"], entryStep: "next", dimVoices: false, topHidden: ["a"], pinned: ["tie"], hidden: ["x"], closed: ["g"], rows: [["a", "b"], ["c"]], tools: { g: ["a", "b"] }, trackShow: { t1: "tab", t2: "staff" }, tabOrder: ["review", "track"], tabHidden: ["notation"], keys: { copy: "Ctrl+Alt+c" }, guide: { open: true, x: 10, y: 20, w: 400, h: 200, view: "keyboard", mode: "audition", chord: true }, dismissedProposals: ["tp-1"], locale: "it", author: { name: "Ada", email: "ada@example.org" }, experimentalWriters: true, developerMode: true };
    expect(normalizePrefs(raw)).toEqual(raw);
  });
  it("the guide panel is read defensively and defaults to closed", () => {
    expect(normalizePrefs({}).guide).toEqual(DEFAULT_PREFS.guide);
    expect(normalizePrefs({ guide: "x" }).guide.open).toBe(false);
    expect(normalizePrefs({ guide: { open: true, w: 1 } }).guide).toMatchObject({ open: true, w: 320 });
  });
  it("dismissed proposals are a short list of ids, nothing else", () => {
    expect(normalizePrefs({}).dismissedProposals).toEqual([]);
    expect(normalizePrefs({ dismissedProposals: ["a", 3, null, "b"] }).dismissedProposals).toEqual(["a", "b"]);
    expect(normalizePrefs({ dismissedProposals: "x" }).dismissedProposals).toEqual([]);
    const many = Array.from({ length: 500 }, (_, i) => `tp-${i}`);
    expect(normalizePrefs({ dismissedProposals: many }).dismissedProposals).toEqual(many.slice(-200));
    expect(normalizePrefs({ dismissedProposals: ["x".repeat(500)] }).dismissedProposals).toEqual([]);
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

describe("sidebar tabs", () => {
  it("lists Notation, Track, Composition, Review in order", () => {
    expect([...TAB_IDS]).toEqual(["notation", "track", "composition", "review"]);
    expect(visibleTabs(DEFAULT_PREFS)).toEqual(["notation", "track", "composition", "review"]);
  });
  it("the horizontal profile drops Notation but keeps the rest", () => {
    expect(visibleTabs(applyProfile(DEFAULT_PREFS, "horizontal"))).toEqual(["track", "composition", "review"]);
  });
  it("honors the order and the hidden tabs of the user", () => {
    expect(visibleTabs({ ...DEFAULT_PREFS, tabOrder: ["review", "track"], tabHidden: ["notation"] })).toEqual(["review", "track", "composition"]);
  });
  it("a tab missing from the saved order comes after the listed ones, in its default place", () => {
    expect(visibleTabs({ ...DEFAULT_PREFS, tabOrder: ["composition"] })).toEqual(["composition", "notation", "track", "review"]);
  });
  it("is never empty", () => {
    expect(visibleTabs({ ...DEFAULT_PREFS, tabHidden: [...TAB_IDS] })).toEqual(["notation"]);
    expect(visibleTabs({ ...applyProfile(DEFAULT_PREFS, "horizontal"), tabHidden: [...TAB_IDS] })).toEqual(["track"]);
  });
  it("the selected tab does not follow the cursor", () => {
    const p = { ...DEFAULT_PREFS, tab: "review" };
    expect(sidebarTab(p, { onTempo: true })).toBe("review");
    expect(sidebarTab(p, { onError: true })).toBe("review");
  });
  it("a hidden or unknown selected tab falls back to the first visible one", () => {
    expect(sidebarTab({ ...DEFAULT_PREFS, tab: "track", tabHidden: ["track"] }, {})).toBe("notation");
    expect(sidebarTab({ ...DEFAULT_PREFS, tab: "nothing" }, {})).toBe("notation");
    expect(sidebarTab({ ...applyProfile(DEFAULT_PREFS, "horizontal"), tab: "notation" }, {})).toBe("track");
  });
  it("hintTabs flags tabs without switching", () => {
    expect(hintTabs({ hasTempo: true, hasComment: false, hasError: true })).toEqual(["composition", "review"]);
    expect(hintTabs({ hasTempo: false, hasComment: true, hasError: true })).toEqual(["review"]);
    expect(hintTabs({ hasTempo: false, hasComment: false, hasError: false })).toEqual([]);
  });
  it("the tab that is open gets no indicator", () => {
    expect(hintTabs({ hasTempo: true, hasComment: true, hasError: false }, "review")).toEqual(["composition"]);
  });
  it("Show properties opens the tab of what is at the cursor, and Track when there is nothing special", () => {
    expect(propertiesTab({ hasTempo: true, hasComment: true, hasError: true })).toBe("composition");
    expect(propertiesTab({ hasTempo: false, hasComment: true, hasError: false })).toBe("review");
    expect(propertiesTab({ hasTempo: false, hasComment: false, hasError: true })).toBe("review");
    expect(propertiesTab({ hasTempo: false, hasComment: false, hasError: false })).toBe("track");
  });
  it("the saved tab song becomes composition, and lists keep only tabs that exist", () => {
    expect(normalizePrefs({ tab: "song" }).tab).toBe("composition");
    const q = normalizePrefs({ tabOrder: ["song", "review", "nope", "review", 3], tabHidden: ["song", "x"] });
    expect(q.tabOrder).toEqual(["composition", "review"]);
    expect(q.tabHidden).toEqual(["composition"]);
    expect(DEFAULT_PREFS.tabOrder).toEqual([]);
    expect(DEFAULT_PREFS.tabHidden).toEqual([]);
  });
});

describe("configurable shortcuts", () => {
  const defaults: Record<string, string | undefined> = { copy: "Ctrl+c", cut: "Ctrl+x", play: " ", free: undefined };
  it("a command has its default key until the user binds another", () => {
    expect(effectiveKey(DEFAULT_PREFS, "copy", defaults)).toBe("Ctrl+c");
    expect(effectiveKey({ ...DEFAULT_PREFS, keys: { copy: "Ctrl+Alt+c" } }, "copy", defaults)).toBe("Ctrl+Alt+c");
    expect(effectiveKey({ ...DEFAULT_PREFS, keys: { copy: "" } }, "copy", defaults)).toBeUndefined();
    expect(effectiveKey(DEFAULT_PREFS, "free", defaults)).toBeUndefined();
  });
  it("binds a free key", () => {
    const r = bindKey(DEFAULT_PREFS, "free", "Ctrl+j", defaults);
    expect("conflict" in r).toBe(false);
    expect((r as typeof DEFAULT_PREFS).keys).toEqual({ free: "Ctrl+j" });
  });
  it("refuses a key another command has, whatever the case, and says which", () => {
    expect(bindKey(DEFAULT_PREFS, "free", "ctrl+C", defaults)).toEqual({ conflict: "copy" });
    expect(bindKey({ ...DEFAULT_PREFS, keys: { free: "Ctrl+j" } }, "copy", "Ctrl+J", defaults)).toEqual({ conflict: "free" });
  });
  it("a key the user took away from a command is free for another", () => {
    const p = { ...DEFAULT_PREFS, keys: { copy: "" } };
    expect("conflict" in bindKey(p, "free", "Ctrl+c", defaults)).toBe(false);
  });
  it("refuses the keys the score handles itself", () => {
    expect(RESERVED_KEYS.length).toBeGreaterThan(5);
    expect(bindKey(DEFAULT_PREFS, "free", "ArrowLeft", defaults)).toEqual({ conflict: "ArrowLeft" });
    expect(bindKey(DEFAULT_PREFS, "free", "5", defaults)).toEqual({ conflict: "5" });
  });
  it("Ctrl or Alt makes a key different from the one the score uses", () => {
    expect("conflict" in bindKey(DEFAULT_PREFS, "free", "Ctrl+ArrowLeft", defaults)).toBe(false);
    expect("conflict" in bindKey(DEFAULT_PREFS, "free", "Alt+5", defaults)).toBe(false);
    expect(bindKey(DEFAULT_PREFS, "free", "Shift+ArrowLeft", defaults)).toEqual({ conflict: "ArrowLeft" });
  });
  it("binding the key a command already has changes nothing, and an empty key unbinds", () => {
    expect(bindKey(DEFAULT_PREFS, "copy", "Ctrl+c", defaults)).toEqual(DEFAULT_PREFS);
    expect((bindKey(DEFAULT_PREFS, "copy", "", defaults) as typeof DEFAULT_PREFS).keys).toEqual({ copy: "" });
  });
  it("binding back to the default drops the override, and the result is a new object", () => {
    const p = { ...DEFAULT_PREFS, keys: { copy: "Ctrl+Alt+c" } };
    const q = bindKey(p, "copy", "Ctrl+c", defaults) as typeof DEFAULT_PREFS;
    expect(q.keys).toEqual({});
    expect(p.keys).toEqual({ copy: "Ctrl+Alt+c" });
  });
  it("the saved bindings are read defensively", () => {
    expect(normalizePrefs({ keys: { a: "Ctrl+a", b: 3, c: "x".repeat(100) } }).keys).toEqual({ a: "Ctrl+a" });
    expect(normalizePrefs({ keys: "no" }).keys).toEqual({});
  });
});

describe("arranging the sidebar tabs", () => {
  it("moveTab swaps a tab with its neighbour in the order that is shown", () => {
    expect(moveTab(DEFAULT_PREFS, "review", -1).tabOrder).toEqual(["notation", "track", "review", "composition"]);
    expect(moveTab(DEFAULT_PREFS, "notation", 1).tabOrder).toEqual(["track", "notation", "composition", "review"]);
  });
  it("moving past an end changes nothing", () => {
    expect(moveTab(DEFAULT_PREFS, "notation", -1)).toBe(DEFAULT_PREFS);
    expect(moveTab(DEFAULT_PREFS, "review", 1)).toBe(DEFAULT_PREFS);
    expect(moveTab(DEFAULT_PREFS, "nothing", 1)).toBe(DEFAULT_PREFS);
  });
  it("a hidden tab keeps its place in the order and moves with the others", () => {
    const p = { ...DEFAULT_PREFS, tabHidden: ["track"] };
    expect(moveTab(p, "composition", -1).tabOrder).toEqual(["notation", "composition", "track", "review"]);
  });
  it("a comment alone flags the Review tab", () => {
    expect(hintTabs({ hasTempo: false, hasComment: true, hasError: false })).toEqual(["review"]);
  });
  it("withTabHidden ignores a tab that does not exist", () => {
    expect(withTabHidden(DEFAULT_PREFS, "nope", true)).toBe(DEFAULT_PREFS);
  });
  it("withTabHidden keeps tabs hidden before", () => {
    const two = withTabHidden(withTabHidden(DEFAULT_PREFS, "track", true), "review", true);
    expect(two.tabHidden).toEqual(["track", "review"]);
  });
  it("withTabHidden hides and shows, and the last visible tab cannot be hidden", () => {
    const h1 = withTabHidden(DEFAULT_PREFS, "track", true);
    expect(h1.tabHidden).toEqual(["track"]);
    expect(withTabHidden(h1, "track", false).tabHidden).toEqual([]);
    expect(withTabHidden(h1, "track", true)).toBe(h1);
    const one = { ...DEFAULT_PREFS, tabHidden: ["notation", "track", "composition"] };
    expect(withTabHidden(one, "review", true)).toBe(one);
  });
  it("a tab the profile does not have is skipped, so a move is always seen", () => {
    const side = applyProfile(DEFAULT_PREFS, "horizontal");
    expect(moveTab(side, "track", -1)).toBe(side);
    expect(moveTab(side, "notation", 1)).toBe(side);
    expect(visibleTabs(moveTab(side, "composition", -1))).toEqual(["composition", "track", "review"]);
  });
  it("does not change the preferences it is given", () => {
    const p = structuredClone(DEFAULT_PREFS);
    moveTab(p, "review", -1); withTabHidden(p, "track", true);
    expect(p).toEqual(DEFAULT_PREFS);
  });
});

describe("overview size", () => {
  it("dragging below 50px collapses to the strip", () => {
    expect(resizeOverview(172, 130, 900)).toEqual({ open: false, height: 80 });
    expect(overviewPx({ overview: 172, overviewOpen: false })).toBe(STRIP);
    expect(STRIP).toBe(30);
  });
  it("an open overview takes its remembered height", () => {
    expect(overviewPx({ overview: 172, overviewOpen: true })).toBe(172);
  });
  it("a remembered height of 0 still leaves the strip", () => {
    expect(overviewPx({ overview: 0, overviewOpen: false })).toBe(STRIP);
    expect(overviewPx({ overview: 0, overviewOpen: true })).toBe(80);
  });
  it("height is clamped to 80 and half the viewport", () => {
    expect(resizeOverview(172, -2000, 900).height).toBe(450);
    expect(resizeOverview(172, 10, 900).open).toBe(true);
    expect(resizeOverview(172, 10, 900).height).toBe(162);
    expect(resizeOverview(172, 70, 900)).toEqual({ open: true, height: 102 });
    expect(resizeOverview(172, 92, 900)).toEqual({ open: true, height: 80 });
  });
  it("exactly 50px is still collapsed", () => {
    expect(resizeOverview(172, 122, 900).open).toBe(false);
    expect(resizeOverview(172, 121, 900).open).toBe(true);
  });
  it("a short window never forces a height under 80", () => {
    expect(resizeOverview(172, 0, 100).height).toBe(80);
  });
  it("arrow keys step 16px", () => {
    expect(stepOverview({ overview: 100, overviewOpen: true }, "up", 900)).toEqual({ open: true, height: 116 });
    expect(stepOverview({ overview: 80, overviewOpen: true }, "down", 900)).toEqual({ open: true, height: 80 });
    expect(stepOverview({ overview: 172, overviewOpen: true }, "down", 900)).toEqual({ open: true, height: 156 });
    expect(stepOverview({ overview: 172, overviewOpen: true }, "up", 900)).toEqual({ open: true, height: 188 });
  });
  it("down never collapses an open overview, and on the strip it stays there", () => {
    expect(stepOverview({ overview: 80, overviewOpen: true }, "down", 900)).toEqual({ open: true, height: 80 });
    expect(stepOverview({ overview: 172, overviewOpen: false }, "down", 900)).toEqual({ open: false, height: 172 });
  });
  it("a height under the minimum is lifted, not collapsed, by a step down", () => {
    expect(stepOverview({ overview: 60, overviewOpen: true }, "down", 900)).toEqual({ open: true, height: 80 });
  });
  it("up on the strip opens it at the remembered height", () => {
    expect(stepOverview({ overview: 172, overviewOpen: false }, "up", 900)).toEqual({ open: true, height: 172 });
  });
  it("Enter toggles and keeps the height", () => {
    expect(toggleOverview({ overview: 172, overviewOpen: true })).toEqual({ open: false, height: 172 });
    expect(toggleOverview({ overview: 172, overviewOpen: false })).toEqual({ open: true, height: 172 });
  });
});

describe("track reordering", () => {
  it("dropping in a gap lands the track at that gap, counted after it leaves", () => {
    expect(trackDropIndex(1, 0)).toBe(0);
    expect(trackDropIndex(1, 3)).toBe(2);
    expect(trackDropIndex(0, 4)).toBe(3);
    expect(trackDropIndex(3, 0)).toBe(0);
  });
  it("dropping next to itself changes nothing", () => {
    expect(trackDropIndex(2, 2)).toBe(2);
    expect(trackDropIndex(2, 3)).toBe(2);
  });
  it("the track that moves keeps its identity for the cursor", () => {
    expect(reindexTrack(1, 1, 3)).toBe(3);
    expect(reindexTrack(3, 3, 0)).toBe(0);
  });
  it("tracks passed over shift by one", () => {
    expect(reindexTrack(2, 1, 3)).toBe(1);
    expect(reindexTrack(3, 1, 3)).toBe(2);
    expect(reindexTrack(0, 3, 1)).toBe(0);
    expect(reindexTrack(1, 3, 0)).toBe(2);
    expect(reindexTrack(2, 3, 0)).toBe(3);
    expect(reindexTrack(1, 3, 1)).toBe(2);
  });
  it("tracks outside the move stay", () => {
    expect(reindexTrack(0, 1, 3)).toBe(0);
    expect(reindexTrack(4, 1, 3)).toBe(4);
    expect(reindexTrack(4, 3, 1)).toBe(4);
    expect(reindexTrack(0, 3, 1)).toBe(0);
  });
});

describe("fixedSystems", () => {
  type B = { repeatStart?: boolean; repeatEnd?: number; ending?: number[] };
  const bars = (n: number): B[] => Array.from({ length: n }, () => ({}));
  it("covers every bar once", () => {
    expect(fixedSystems(bars(10), 4)).toEqual([[0, 3], [4, 7], [8, 9]]);
    expect(fixedSystems(bars(8), 4)).toEqual([[0, 3], [4, 7]]);
    expect(fixedSystems(bars(1), 4)).toEqual([[0, 0]]);
  });
  it("does not split an ending bracket from its repeat", () => {
    const b = bars(8); b[2].repeatEnd = 2; b[3].ending = [1]; b[4].ending = [2];
    const r = fixedSystems(b, 3);
    expect(r.every(([a]) => !(a > 3 && a <= 4))).toBe(true);
    expect(r).toEqual([[0, 2], [3, 5], [6, 7]]);
  });
  it("a system grows to take the whole ending group", () => {
    const b = bars(8); b[2].ending = [1]; b[3].ending = [2]; b[4].ending = [3];
    expect(fixedSystems(b, 3)).toEqual([[0, 4], [5, 7]]);
    expect(fixedSystems(b, 1)).toEqual([[0, 0], [1, 1], [2, 4], [5, 5], [6, 6], [7, 7]]);
  });
  it("an ending group at the very end closes the last system", () => {
    const b = bars(6); b[4].ending = [1]; b[5].ending = [2];
    expect(fixedSystems(b, 5)).toEqual([[0, 5]]);
  });
  it("bars with an empty list of endings are plain bars", () => {
    const b = bars(4); b[1].ending = []; b[2].ending = [];
    expect(fixedSystems(b, 2)).toEqual([[0, 1], [2, 3]]);
  });
  it("two separate ending groups do not merge", () => {
    const b = bars(10); b[1].ending = [1]; b[2].ending = [2]; b[6].ending = [1]; b[7].ending = [2];
    expect(fixedSystems(b, 2)).toEqual([[0, 2], [3, 4], [5, 7], [8, 9]]);
  });
  it("0, undefined, negative and non-finite mean automatic", () => {
    expect(fixedSystems(bars(5), 0)).toEqual([[0, 4]]);
    expect(fixedSystems(bars(5), -3)).toEqual([[0, 4]]);
    expect(fixedSystems(bars(5), Number.NaN)).toEqual([[0, 4]]);
    expect(fixedSystems(bars(5), Infinity)).toEqual([[0, 4]]);
  });
  it("a fraction counts as its whole part, and under one is automatic", () => {
    expect(fixedSystems(bars(5), 2.9)).toEqual([[0, 1], [2, 3], [4, 4]]);
    expect(fixedSystems(bars(5), 0.5)).toEqual([[0, 4]]);
  });
  it("no bars, no systems", () => {
    expect(fixedSystems([], 4)).toEqual([]);
    expect(fixedSystems([], 0)).toEqual([]);
  });
});

describe("interface scale, dark score and side panel", () => {
  it("the score stays light under a dark interface", () => {
    expect(scorePalette("dark", true, false).paper).toBe("#fffdf8");
    expect(scorePalette("auto", true, false).paper).toBe("#fffdf8");
    expect(scorePalette("light", false, false).paper).toBe("#fffdf8");
  });
  it("the dark score is its own choice, whatever the interface theme", () => {
    const d = scorePalette("dark", true, true), l = scorePalette("light", false, true);
    expect(d.paper).not.toBe("#fffdf8");
    expect(l).toEqual(d);
    expect(d.ink).not.toBe(scorePalette("dark", true, false).ink);
  });
  it("three scales are independent: the interface scale is clamped to 0.8..2 in steps of 0.1", () => {
    expect(clampScale(5)).toBe(2);
    expect(clampScale(0.1)).toBe(0.8);
    expect(clampScale(1.04)).toBe(1);
    expect(clampScale(1.06)).toBe(1.1);
    expect(clampScale(2)).toBe(2);
    expect(clampScale(0.8)).toBe(0.8);
    expect(clampScale(Number.NaN)).toBe(1);
    expect(clampScale(-3)).toBe(0.8);
  });
  it("the score zoom divides out the interface scale so the notation keeps its size", () => {
    expect(scoreZoom(100, 1)).toBe(1);
    expect(scoreZoom(150, 1.5)).toBe(1);
    expect(scoreZoom(100, 2)).toBe(0.5);
  });
  it("narrow windows overlay the sidebar", () => {
    expect(sideMode(900, 262)).toBe("dock");
    expect(sideMode(700, 262)).toBe("overlay");
    expect(sideMode(782, 262)).toBe("dock");
    expect(sideMode(781, 262)).toBe("overlay");
  });
  it("the new preferences have safe defaults and are normalized", () => {
    expect(DEFAULT_PREFS.uiScale).toBe(1);
    expect(DEFAULT_PREFS.scoreDark).toBe(false);
    expect(DEFAULT_PREFS.side).toBe("right");
    const p = normalizePrefs({ uiScale: 9, scoreDark: "yes", side: "top" });
    expect(p.uiScale).toBe(2);
    expect(p.scoreDark).toBe(false);
    expect(p.side).toBe("right");
    expect(normalizePrefs({ uiScale: 1.3, scoreDark: true, side: "left" })).toMatchObject({ uiScale: 1.3, scoreDark: true, side: "left" });
  });
});

describe("independent structure rules", () => {
  const g = (id: string, ts: [number, number], bars: number) => ({ id, ts, bars });
  it("new compositions are shared and cannot detach with the setting off", () => {
    expect(structureCommands(false, {})).toEqual({ canEnable: false, canDetach: false, canReturn: false, editable: true });
  });
  it("with the setting on a shared composition can enable, not yet detach or return", () => {
    expect(structureCommands(true, {})).toEqual({ canEnable: true, canDetach: false, canReturn: false, editable: true });
    expect(structureCommands(true, { structure: "shared" })).toEqual({ canEnable: true, canDetach: false, canReturn: false, editable: true });
  });
  it("with the setting on an independent composition can detach and return, not enable again", () => {
    expect(structureCommands(true, { structure: "independent" })).toEqual({ canEnable: false, canDetach: true, canReturn: true, editable: true });
  });
  it("existing independent groups stay editable with the setting off", () => {
    expect(structureCommands(false, { structure: "independent" })).toMatchObject({ editable: true, canDetach: false, canEnable: false, canReturn: true });
  });
  it("returning needs a preview when groups differ", () => {
    expect(returnToShared([g("a", [4, 4], 8), g("b", [3, 4], 8)])).toMatchObject({ immediate: false });
    expect(returnToShared([g("a", [4, 4], 8), g("b", [4, 4], 8)])).toEqual({ immediate: true });
    expect(returnToShared([g("a", [4, 4], 8), g("b", [4, 4], 6)])).toMatchObject({ immediate: false });
  });
  it("a different note value under the same top number differs too", () => {
    expect(returnToShared([g("a", [4, 4], 8), g("b", [4, 8], 8)])).toEqual({ immediate: false, preview: ["b: time signature 4/8 becomes 4/4, its notes are re-barred"] });
  });
  it("the shared length is the longest group, even when the first is shorter", () => {
    expect(returnToShared([g("a", [4, 4], 6), g("b", [4, 4], 8)])).toEqual({ immediate: false, preview: ["a: 2 empty bars are added to reach 8"] });
  });
  it("one group or none returns at once", () => {
    expect(returnToShared([])).toEqual({ immediate: true });
    expect(returnToShared([g("a", [4, 4], 8)])).toEqual({ immediate: true });
  });
  it("the preview names each change and never drops material", () => {
    const r = returnToShared([g("a", [4, 4], 8), g("b", [3, 4], 8), g("c", [4, 4], 6)]);
    expect(r.immediate).toBe(false);
    if (r.immediate) return;
    expect(r.preview).toEqual([
      "b: time signature 3/4 becomes 4/4, its notes are re-barred",
      "c: 2 empty bars are added to reach 8",
    ]);
    expect(r.preview.join(" ")).not.toMatch(/remov|delet|drop|discard/i);
  });
  it("remembers which groups are collapsed, as clean ids", () => {
    expect(DEFAULT_PREFS.collapsedGroups).toEqual([]);
    expect(normalizePrefs({ collapsedGroups: ["a", "b", "a", "", 4, "x".repeat(101)] }).collapsedGroups).toEqual(["a", "b"]);
    expect(normalizePrefs({ collapsedGroups: "a" }).collapsedGroups).toEqual([]);
    expect(normalizePrefs({ collapsedGroups: Array.from({ length: 600 }, (_, i) => `g${i}`) }).collapsedGroups).toHaveLength(500);
  });
  it("the setting is personal and off by default", () => {
    expect(DEFAULT_PREFS.allowIndependent).toBe(false);
    expect(normalizePrefs({ allowIndependent: true }).allowIndependent).toBe(true);
    expect(normalizePrefs({ allowIndependent: "yes" }).allowIndependent).toBe(false);
    expect(normalizePrefs({}).allowIndependent).toBe(false);
  });
  it("the advanced adapter preferences are personal, off by default and only a real boolean turns them on", () => {
    expect(DEFAULT_PREFS.experimentalWriters).toBe(false);
    expect(DEFAULT_PREFS.developerMode).toBe(false);
    expect(normalizePrefs({ experimentalWriters: true, developerMode: true })).toMatchObject({ experimentalWriters: true, developerMode: true });
    expect(normalizePrefs({ experimentalWriters: "yes", developerMode: 1 })).toMatchObject({ experimentalWriters: false, developerMode: false });
    expect(normalizePrefs({ experimentalWriters: true }).developerMode).toBe(false);
    expect(normalizePrefs({ developerMode: true }).experimentalWriters).toBe(false);
  });
});
