import { describe, expect, it } from "vitest";
import { emptySong, newTrack } from "../model";
import { addMessage, addRevision, audition, carryForward, filterFor, newConversation, reusedFor, revisionBase, setTrackFilter } from "./conversation";
import { buildPreview, Preview } from "./preview";
import { Scope } from "./scope";

const song = () => { const s = emptySong(); s.tracks = [newTrack("electric", "G", 8, "#000"), newTrack("bass", "B", 8, "#000"), newTrack("drums", "D", 8, "#000")]; return s; };
const prev = (name: string, revises?: string): Preview => buildPreview(song(), { name, ops: [] }, { T1: 0 }, name, revises);
const sc = (from: number, to: number, tracks: number[]): Scope => ({ time: "section", read: { from, to }, tracks });
const asked = (text: string, scope: Scope) => ({ role: "user" as const, text, request: { mode: "arrange" as const, instruction: text, destination: "locale", scope, target: { range: scope.read, tracks: scope.tracks } } });

describe("conversation lineage", () => {
  it("a new conversation selects every track and includes both notes and the profile", () => {
    const c = newConversation(song());
    expect(c.trackFilter).toEqual([0, 1, 2]);
    expect(c.included).toEqual({ project: true, song: true });
    expect(c.includeProfile).toBe(true);
    expect(c.messages).toEqual([]);
    expect(c.auditioning).toBeNull();
    expect(newConversation(song()).id).not.toBe(c.id);
  });
  it("revision keeps both versions and records the base", () => {
    let c = newConversation(song());
    const a = prev("A"), b = prev("B");
    c = addRevision(c, a);
    c = addRevision(c, b);
    expect(c.previews).toHaveLength(2);
    expect(c.previews[1].revises).toBe(a.id);
    expect(c.previews[0].revises).toBeUndefined();
    expect(c.previews[0]).toEqual(a);
  });
  it("revision defaults to the auditioned version", () => {
    let c = addRevision(addRevision(newConversation(song()), prev("A")), prev("B"));
    const [p1, p2] = c.previews;
    expect(c.auditioning).toBe(p2.id);
    expect(revisionBase(c)).toBe(p2.id);
    expect(revisionBase(c, p1.id)).toBe(p1.id);
    c = audition(c, p1.id);
    expect(revisionBase(c)).toBe(p1.id);
    const third = prev("C");
    c = addRevision(c, third);
    expect(c.previews[2].revises).toBe(p1.id);
  });
  it("explicit base picks another named preview; an unknown id falls back", () => {
    let c = addRevision(newConversation(song()), prev("A"));
    const id = c.previews[0].id;
    expect(revisionBase(c, "nope")).toBe(id);
    c = { ...c, auditioning: null };
    expect(revisionBase(c)).toBeNull();
    expect(revisionBase(c, "nope")).toBeNull();
    const x = prev("X", "nope");
    expect(addRevision(c, x).previews[1].revises).toBeUndefined();
  });
  it("a preview that names an existing base keeps it", () => {
    const c0 = addRevision(addRevision(newConversation(song()), prev("A")), prev("B"));
    const first = c0.previews[0];
    expect(addRevision(c0, prev("C", first.id)).previews[2].revises).toBe(first.id);
  });
  it("the first preview has no base", () => {
    expect("revises" in addRevision(newConversation(song()), prev("A")).previews[0]).toBe(false);
  });
  it("the same preview twice is refused", () => {
    const a = prev("A"), c = addRevision(newConversation(song()), a);
    expect(() => addRevision(c, a)).toThrow(/già/);
  });
  it("does not change the conversation it receives", () => {
    const c = newConversation(song()), before = JSON.stringify(c);
    addRevision(c, prev("A")); addMessage(c, { role: "user", text: "x" }); setTrackFilter(c, [1]); audition(c, null);
    expect(JSON.stringify(c)).toBe(before);
  });
  it("auditioning an unknown preview changes nothing", () => {
    const c = addRevision(newConversation(song()), prev("A"));
    expect(audition(c, "zzz")).toBe(c);
    expect(audition(c, null).auditioning).toBeNull();
  });
});

describe("carried-forward choices", () => {
  it("track filter persists across follow-ups", () => {
    let c = setTrackFilter(newConversation(song()), [2, 0, 2]);
    c = { ...c, includeProfile: false, included: { project: false, song: true } };
    const f = carryForward(addRevision(addMessage(c, { role: "user", text: "ancora" }), prev("A")));
    expect(f).toEqual({ trackFilter: [0, 2], includeProfile: false, included: { project: false, song: true } });
  });
  it("what is carried is a copy", () => {
    const c = newConversation(song()), f = carryForward(c);
    f.trackFilter.push(9); f.included.song = false;
    expect(c.trackFilter).toEqual([0, 1, 2]);
    expect(c.included.song).toBe(true);
  });
  it("messages get ids and keep their order", () => {
    const c = addMessage(addMessage(newConversation(song()), { role: "user", text: "a" }), { role: "assistant", text: "b", preview: "p" });
    expect(c.messages.map(m => m.text)).toEqual(["a", "b"]);
    expect(new Set(c.messages.map(m => m.id)).size).toBe(2);
    expect(addMessage(c, { id: "fixed", role: "user", text: "c" }).messages[2].id).toBe("fixed");
  });
});

describe("reuse of earlier turns", () => {
  const convo = () => {
    let c = newConversation(song());
    c = addMessage(c, asked("basso sul ritornello", sc(4, 7, [1])));
    c = addMessage(c, { role: "assistant", text: "ecco il basso" });
    c = addMessage(c, asked("tutta la chitarra", sc(0, 7, [0, 1])));
    c = addMessage(c, { role: "assistant", text: "ecco la chitarra" });
    return c;
  };
  it("only the displayed scope is reused", () => {
    const c = convo();
    expect(reusedFor(c, sc(4, 7, [1]))).toEqual(["basso sul ritornello", "ecco il basso"]);
    expect(reusedFor(c, sc(0, 7, [0, 1]))).toEqual(["basso sul ritornello", "ecco il basso", "tutta la chitarra", "ecco la chitarra"]);
  });
  it("a request that reaches outside the bars shown is left out", () => {
    expect(reusedFor(convo(), sc(5, 7, [1]))).toEqual([]);
    expect(reusedFor(convo(), sc(4, 6, [1]))).toEqual([]);
  });
  it("a request that read tracks not shown is left out", () => {
    expect(reusedFor(convo(), sc(0, 7, [1]))).toEqual(["basso sul ritornello", "ecco il basso"]);
    expect(reusedFor(convo(), sc(0, 7, [2]))).toEqual([]);
  });
  it("messages without a recorded request are never reused", () => {
    const c = addMessage(newConversation(song()), { role: "user", text: "libero" });
    expect(reusedFor(c, sc(0, 7, [0, 1, 2]))).toEqual([]);
  });
  it("a user message whose answer never came is reused alone", () => {
    const c = addMessage(newConversation(song()), asked("solo domanda", sc(0, 3, [0])));
    expect(reusedFor(c, sc(0, 7, [0]))).toEqual(["solo domanda"]);
  });
});

describe("the track filter follows the tracks, not their positions", () => {
  const withIds = () => { const s = song(); s.tracks.forEach((t, i) => (t.id = `t${i}`)); return s; };
  it("after tracks are reordered the same tracks are chosen", () => {
    const s = withIds(), c = setTrackFilter(newConversation(s), [0, 2], s);
    const now = withIds(); now.tracks.reverse();
    expect(filterFor(c, s)).toEqual([0, 2]);
    expect(filterFor(c, now)).toEqual([0, 2]);
    const moved = withIds(); moved.tracks = [moved.tracks[1], moved.tracks[0], moved.tracks[2]];
    expect(filterFor(c, moved)).toEqual([1, 2]);
  });
  it("a track that was removed drops out, and one added later is not chosen", () => {
    const s = withIds(), c = setTrackFilter(newConversation(s), [0, 1, 2], s);
    const now = withIds(); now.tracks.splice(1, 1); now.tracks.push({ ...now.tracks[0], id: "extra" });
    expect(filterFor(c, now)).toEqual([0, 1]);
  });
  it("without identities the positions are used as before", () => {
    const s = song(); s.tracks.forEach(t => (t.id = ""));
    const c = setTrackFilter(newConversation(s), [2, 0], s);
    expect(c.trackIds).toBeUndefined();
    expect(filterFor(c, s)).toEqual([0, 2]);
    expect(filterFor(setTrackFilter(c, [1]), s)).toEqual([1]);
  });
  it("choosing again replaces the identities and carry-forward keeps them", () => {
    const s = withIds(), c = setTrackFilter(setTrackFilter(newConversation(s), [0], s), [1, 2], s);
    expect(c.trackIds).toEqual(["t1", "t2"]);
    expect(carryForward(c).trackIds).toEqual(["t1", "t2"]);
  });
});
