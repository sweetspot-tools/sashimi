import { beforeEach, describe, expect, it, vi } from "vitest";
const mem: Record<string, string> = {};
vi.stubGlobal("localStorage", { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; }, removeItem: (k: string) => { delete mem[k]; } });
const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a), isTauri: () => false }));
import { Profile, Suggestion, addArtist, clearField, confirm, loadProfile, normalize, reset, saveProfile, setGenres, setNotes, skipOnboarding, toBlock, unavailableImport } from "./profile";

const sug = (kind: Suggestion["kind"], name: string, source: Suggestion["source"] = "catalog"): Suggestion => ({ source, kind, name });
const five: Suggestion[] = [sug("artist", "Radiohead"), sug("artist", "Portishead"), sug("genre", "trip hop"), sug("artist", "Massive Attack"), sug("genre", "ambient")];
beforeEach(() => { for (const k of Object.keys(mem)) delete mem[k]; invoke.mockClear(); });

describe("profile", () => {
  it("only confirmed suggestions join", () => {
    const p = confirm(reset(), [five[0], five[2]]);
    expect(p.artists.map(a => a.name)).toEqual(["Radiohead"]);
    expect(p.genres).toEqual(["trip hop"]);
    expect(confirm(reset(), [five[0], five[3]]).artists).toHaveLength(2);
    expect(confirm(reset(), [])).toEqual(reset());
  });
  it("repeat import does not duplicate, whatever the case or spacing", () => {
    let p = confirm(reset(), five);
    p = confirm(p, [sug("artist", " radiohead ", "folder"), sug("genre", "Trip Hop", "streaming")]);
    expect(p.artists.map(a => a.name)).toEqual(["Radiohead", "Portishead", "Massive Attack"]);
    expect(p.genres).toEqual(["trip hop", "ambient"]);
  });
  it("a suggestion never changes what the musician already wrote", () => {
    const own: Profile = { genres: ["jazz"], artists: [{ name: "Radiohead", why: "il basso" }], notes: "Niente batteria" };
    const p = confirm(own, [sug("artist", "radiohead")]);
    expect(p).toEqual(own);
    expect(confirm(own, [sug("genre", "folk")]).notes).toBe("Niente batteria");
  });
  it("reset empties genres, artists and notes", () => {
    expect(reset()).toEqual({ genres: [], artists: [], notes: "" });
    const a = reset(); a.genres.push("x");
    expect(reset().genres).toEqual([]);
  });
  it("each field can be cleared on its own", () => {
    const p: Profile = { genres: ["a"], artists: [{ name: "b" }], notes: "c" };
    expect(clearField(p, "genres")).toEqual({ ...p, genres: [] });
    expect(clearField(p, "artists")).toEqual({ ...p, artists: [] });
    expect(clearField(p, "notes")).toEqual({ ...p, notes: "" });
    expect(p.genres).toEqual(["a"]);
  });
  it("profile excluded per conversation", () => {
    const p: Profile = { genres: ["rock"], artists: [{ name: "Nirvana", why: "suono sporco" }], notes: "Accordatura bassa" };
    expect(toBlock(p, false)).toBeUndefined();
    expect(toBlock(p, true)).toEqual({ genres: ["rock"], artists: [{ name: "Nirvana", why: "suono sporco" }], notes: "Accordatura bassa" });
  });
  it("an empty profile sends nothing even when included", () => {
    expect(toBlock(reset(), true)).toBeUndefined();
    expect(toBlock({ genres: [], artists: [], notes: "   " }, true)).toBeUndefined();
  });
  it("blank notes are left out of the block and the block is a copy", () => {
    const p: Profile = { genres: ["rock"], artists: [], notes: " " };
    const b = toBlock(p, true)!;
    expect(b).toEqual({ genres: ["rock"], artists: [] });
    b.genres.push("x");
    expect(p.genres).toEqual(["rock"]);
  });
  it("typed fields are trimmed, deduplicated and bounded", () => {
    expect(setGenres(reset(), [" rock ", "Rock", "", "pop"]).genres).toEqual(["rock", "pop"]);
    expect(setGenres(reset(), Array.from({ length: 40 }, (_, i) => `g${i}`)).genres).toHaveLength(20);
    expect(setGenres(reset(), ["x".repeat(200)]).genres[0]).toHaveLength(80);
    expect(setNotes(reset(), "y".repeat(5000)).notes).toHaveLength(1000);
    const a = addArtist(reset(), " Bjork ", "z".repeat(500));
    expect(a.artists[0]).toEqual({ name: "Bjork", why: "z".repeat(200) });
    expect(addArtist(reset(), "  ").artists).toEqual([]);
    expect(addArtist(a, "bjork", "altro").artists).toHaveLength(1);
    let many = reset();
    for (let i = 0; i < 40; i++) many = addArtist(many, `a${i}`);
    expect(many.artists).toHaveLength(30);
  });
  it("normalize repairs whatever was stored", () => {
    expect(normalize(null)).toEqual(reset());
    expect(normalize("x")).toEqual(reset());
    expect(normalize({ genres: "rock", artists: [{ name: 3 }, null, { name: "ok", why: 4 }], notes: 7 })).toEqual({ genres: [], artists: [{ name: "ok" }], notes: "" });
  });
  it("normalize keeps a stored reason for an artist", () => {
    expect(normalize({ artists: [{ name: "X", why: "il suono" }] }).artists).toEqual([{ name: "X", why: "il suono" }]);
  });
  it("what looks like a credential is not kept", () => {
    expect(setNotes(reset(), "uso api_key=abcdef123456 sempre").notes).not.toContain("abcdef123456");
    expect(addArtist(reset(), "Bearer abcdefghijkl").artists[0].name).not.toContain("abcdefghijkl");
  });
  it("streaming import is unavailable until a supported connection exists", async () => {
    expect(unavailableImport.available()).toBe(false);
    await expect(unavailableImport.fetch()).rejects.toThrow(/connessione/);
  });
});

describe("profile persistence", () => {
  it("nothing stored means an empty profile that has not been offered yet", async () => {
    expect(await loadProfile()).toEqual({ profile: reset(), onboarded: false });
  });
  it("saves and loads the profile next to conversations without disturbing them", async () => {
    mem["sashimi.assist"] = JSON.stringify({ version: 1, native: { a: [] }, external: [] });
    await saveProfile({ genres: ["rock"], artists: [{ name: "X" }], notes: "n" }, true);
    expect(await loadProfile()).toEqual({ profile: { genres: ["rock"], artists: [{ name: "X" }], notes: "n" }, onboarded: true });
    expect(JSON.parse(mem["sashimi.assist"]).native).toEqual({ a: [] });
  });
  it("skipping onboarding leaves an empty profile and no network call", async () => {
    const fetchSpy = vi.fn(); vi.stubGlobal("fetch", fetchSpy);
    const fetchPort = vi.fn();
    await skipOnboarding();
    expect(await loadProfile()).toEqual({ profile: reset(), onboarded: true });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(fetchPort).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });
  it("skipping later never erases a profile that was already written", async () => {
    await saveProfile({ genres: ["rock"], artists: [], notes: "" }, false);
    await skipOnboarding();
    expect((await loadProfile()).profile.genres).toEqual(["rock"]);
  });
  it("remembering a conversation keeps the profile and the onboarding flag", async () => {
    const { remember } = await import("./store");
    await saveProfile({ genres: ["rock"], artists: [], notes: "" }, true);
    const { loadStore } = await import("./store");
    const next = remember(await loadStore(), { kind: "native", id: "a" }, []);
    expect(next.profile).toBeTruthy();
    expect(next.onboarded).toBe(true);
  });
  it("what is saved never holds a credential", async () => {
    await saveProfile({ genres: [], artists: [], notes: "token: abcdefghijkl" }, true);
    expect(mem["sashimi.assist"]).not.toContain("abcdefghijkl");
  });
});
