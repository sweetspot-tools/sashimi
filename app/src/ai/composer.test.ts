import { describe, expect, it } from "vitest";
import { emptySong, newTrack, Song } from "../model";
import { addMessage, newConversation, setTrackFilter } from "./conversation";
import { chooseDestination, compose, openComposer, removeNewTrack, requestNewTrack, setMode, setPreset, setTime, summary, toggleExtra, toggleNote, toggleProfile, toggleTrack } from "./composer";
import { Destination } from "./connector";
import { Extra, Preset } from "./modes";
import { Position } from "./scope";

const song = (): Song => {
  const s = emptySong(); s.tracks = [newTrack("electric", "Chitarra", 16, "#000"), newTrack("bass", "Basso", 16, "#000"), newTrack("drums", "Batteria", 16, "#000")];
  while (s.bars.length < 16) s.bars.push({ ts: [4, 4], key: 0 });
  s.bars.length = 16; s.bars[0].section = "Strofa"; s.bars[8].section = "Ritornello"; s.title = "Brano"; s.note = "Suono secco";
  return s;
};
const local: Destination = { id: "main", label: "Modello locale", host: "localhost:11434", local: true };
const cloud: Destination = { id: "cloud", label: "Anthropic", host: "api.anthropic.com", local: false };
const caret: Position = { bar: 10, anchor: null, section: { from: 8, to: 15 } };
const selection: Position = { bar: 7, anchor: 4, section: { from: 0, to: 7 } };
const essential: Preset = { name: "Basso essenziale", mode: "arrange", instructions: "Poche note, sul tempo" };
const project = { id: "p1", name: "Album", note: "Mood scuro" };
const open = (pos = selection, dest = [local], c = newConversation(song()), o = {}) => openComposer(c, song(), pos, dest, o);

describe("openComposer", () => {
  it("four selected measures with Essential bass preset", () => {
    let s = open();
    s = setPreset(s, essential);
    expect(s.scope.time).toBe("selection");
    expect(s.scope.read).toEqual({ from: 4, to: 7 });
    expect(s.target.range).toEqual({ from: 4, to: 7 });
    expect(s.scope.tracks).toEqual([0, 1, 2]);
    expect(s.mode).toBe("arrange");
    expect(s.preset).toBe("Basso essenziale");
    expect(s.instruction).toBe("");
    const r = summary(s, song());
    expect(r.canSend).toBe(true);
    expect(r.blocking).toEqual([]);
  });
  it("a caret with no selection defaults to the current section", () => {
    const s = open(caret);
    expect(s.scope.time).toBe("section");
    expect(s.target.range).toEqual({ from: 8, to: 15 });
  });
  it("a single destination is chosen for the musician and shown; several are not guessed", () => {
    expect(open(selection, [local]).destination).toEqual(local);
    expect(open(selection, [local, cloud]).destination).toBeNull();
    expect(open(selection, []).destination).toBeNull();
  });
  it("the last destination used in this conversation comes back", () => {
    let c = newConversation(song());
    c = addMessage(c, { role: "user", text: "x", request: { mode: "arrange", instruction: "x", destination: "cloud", scope: { time: "section", read: { from: 0, to: 3 }, tracks: [0] }, target: { range: { from: 0, to: 3 }, tracks: [0] } } });
    expect(openComposer(c, song(), caret, [local, cloud]).destination).toEqual(cloud);
    expect(openComposer(c, song(), caret, [local]).destination).toEqual(local);
  });
  it("follow-up carries track filter but shows scope again", () => {
    let c = setTrackFilter(newConversation(song()), [0, 2]);
    c = { ...c, includeProfile: false, included: { project: true, song: false } };
    const first = openComposer(c, song(), selection, [local]);
    expect(first.scope.tracks).toEqual([0, 2]);
    expect(first.includeProfile).toBe(false);
    const second = openComposer(c, song(), caret, [local]);
    expect(second.scope.tracks).toEqual([0, 2]);
    expect(second.scope.time).toBe("section");
    expect(second.scope.read).toEqual({ from: 8, to: 15 });
    expect(second.target.range).toEqual({ from: 8, to: 15 });
  });
  it("notes follow the conversation's inclusion choices and the project that opened the song", () => {
    const c = { ...newConversation(song()), included: { project: false, song: true } };
    const s = openComposer(c, song(), caret, [local], { opener: project });
    expect(s.notes.map(n => [n.source, n.included])).toEqual([["song", true], ["project", false]]);
    expect(openComposer(newConversation(song()), song(), caret, [local]).notes.map(n => n.source)).toEqual(["song"]);
    expect(openComposer(newConversation(song()), song(), caret, [local], { opener: project, chosen: { id: "p2", name: "Altro", note: "Luminoso" } }).notes[1].text).toBe("Luminoso");
  });
  it("earlier material is listed only for what the displayed scope covers", () => {
    let c = newConversation(song());
    c = addMessage(c, { role: "user", text: "basso sul ritornello", request: { mode: "arrange", instruction: "x", destination: "main", scope: { time: "section", read: { from: 8, to: 15 }, tracks: [1] }, target: { range: { from: 8, to: 15 }, tracks: [1] } } });
    expect(openComposer(c, song(), caret, [local]).reused).toEqual(["basso sul ritornello"]);
    expect(openComposer(c, song(), { bar: 2, anchor: null, section: { from: 0, to: 7 } }, [local]).reused).toEqual([]);
  });
  it("earlier material follows the scope as it is changed before sending", () => {
    let c = newConversation(song());
    c = addMessage(c, { role: "user", text: "basso sul ritornello", request: { mode: "arrange", instruction: "x", destination: "main", scope: { time: "section", read: { from: 8, to: 15 }, tracks: [1] }, target: { range: { from: 8, to: 15 }, tracks: [1] } } });
    c = addMessage(c, { role: "assistant", text: "ecco il basso" });
    const s = openComposer(c, song(), caret, [local]);
    expect(s.reused).toEqual(["basso sul ritornello", "ecco il basso"]);
    const narrow = setTime(s, "measure", song(), caret, "read");
    expect(narrow.reused).toEqual([]);
    expect(setTime(narrow, "section", song(), caret, "read").reused).toEqual(["basso sul ritornello", "ecco il basso"]);
    const without = toggleTrack(s, 1);
    expect(without.reused).toEqual([]);
    expect(toggleTrack(without, 1).reused).toEqual(["basso sul ritornello", "ecco il basso"]);
    expect(summary(narrow, song()).lines.find(l => l.startsWith("Riuso:"))).toBe("Riuso: nessuno");
  });
  it("earlier material also follows the tracks in whole-song review", () => {
    let c = newConversation(song());
    c = addMessage(c, { role: "user", text: "tutto il brano", request: { mode: "arrange", instruction: "x", destination: "main", scope: { time: "song", read: { from: 0, to: 15 }, tracks: [0, 1] }, target: { range: { from: 0, to: 15 }, tracks: [0] } } });
    const w = openComposer(c, song(), caret, [local], { mode: "wholeSong" });
    expect(w.reused).toEqual(["tutto il brano"]);
    const off = toggleTrack(w, 1);
    expect(off.reused).toEqual([]);
    expect(toggleTrack(off, 1).reused).toEqual(["tutto il brano"]);
  });
  it("starts in the mode asked for and in Arrange otherwise", () => {
    expect(open().mode).toBe("arrange");
    expect(open(selection, [local], newConversation(song()), { mode: "correct" }).mode).toBe("correct");
  });
});

describe("summary", () => {
  it("summary lists destination target tracks range notes profile reused", () => {
    const c = addMessage(newConversation(song()), { role: "user", text: "prima", request: { mode: "arrange", instruction: "x", destination: "main", scope: { time: "selection", read: { from: 4, to: 7 }, tracks: [0] }, target: { range: { from: 4, to: 7 }, tracks: [0] } } });
    const s = open(selection, [local], c);
    const lines = summary(s, song()).lines;
    for (const label of ["Destinazione:", "Bersaglio:", "Tracce:", "Lettura:", "Note:", "Profilo:", "Riuso:"]) expect(lines.filter(l => l.startsWith(label))).toHaveLength(1);
    expect(lines.find(l => l.startsWith("Destinazione:"))).toBe("Destinazione: Modello locale, localhost:11434, su questo computer");
    expect(lines.find(l => l.startsWith("Bersaglio:"))).toBe("Bersaglio: Selezione, battute 5-8");
    expect(lines.find(l => l.startsWith("Tracce:"))).toBe("Tracce: Chitarra, Basso, Batteria");
    expect(lines.find(l => l.startsWith("Lettura:"))).toBe("Lettura: Selezione, battute 5-8");
    expect(lines.find(l => l.startsWith("Note:"))).toBe("Note: Nota del brano «Brano»");
    expect(lines.find(l => l.startsWith("Profilo:"))).toBe("Profilo: incluso");
    expect(lines.find(l => l.startsWith("Riuso:"))).toBe("Riuso: 1 messaggio di questa conversazione");
  });
  it("a cloud destination is said to leave this computer", () => {
    expect(summary(open(selection, [cloud]), song()).lines[0]).toBe("Destinazione: Anthropic, api.anthropic.com, fuori da questo computer");
  });
  it("no destination blocks send", () => {
    const r = summary(open(selection, []), song());
    expect(r.canSend).toBe(false);
    expect(r.blocking.some(b => b.includes("destinazione"))).toBe(true);
    expect(r.lines[0]).toBe("Destinazione: nessuna");
  });
  it("no track to edit blocks send", () => {
    let s = open();
    for (const i of [0, 1, 2]) s = toggleTrack(s, i);
    expect(s.scope.tracks).toEqual([]);
    expect(summary(s, song()).blocking.some(b => b.includes("traccia"))).toBe(true);
    expect(summary(s, song()).canSend).toBe(false);
  });
  it("excluded notes and profile are said to be left out", () => {
    let s = open(selection, [local], newConversation(song()), { opener: project });
    s = toggleNote(toggleProfile(s), "project");
    const lines = summary(s, song()).lines;
    expect(lines.find(l => l.startsWith("Note:"))).toBe("Note: Nota del brano «Brano»; esclusa Nota del progetto «Album»");
    expect(lines.find(l => l.startsWith("Profilo:"))).toBe("Profilo: escluso");
  });
  it("no notes and no profile on the song are said plainly", () => {
    const s = openComposer(newConversation(song()), { ...song(), note: undefined }, selection, [local]);
    expect(summary(s, song()).lines.find(l => l.startsWith("Note:"))).toBe("Note: nessuna");
  });
  it("new track without time range blocks send", () => {
    let s = requestNewTrack(open(), "bass", "Basso nuovo", null);
    const r = summary(s, song());
    expect(r.canSend).toBe(false);
    expect(r.blocking.some(b => b.includes("traccia nuova"))).toBe(true);
    s = requestNewTrack(s, "bass", "Basso nuovo", { from: 4, to: 7 });
    expect(summary(s, song()).canSend).toBe(true);
    expect(summary(s, song()).lines.find(l => l.startsWith("Traccia nuova:"))).toBe("Traccia nuova: Basso nuovo (basso), battute 5-8");
  });
  it("each new track problem says what it is", () => {
    expect(summary(requestNewTrack(open(), "bass", "Basso", null), song()).blocking).toEqual(["La traccia nuova non ha un intervallo di tempo: indicalo prima di inviare"]);
    expect(summary(requestNewTrack(open(), "bass", " ", { from: 4, to: 7 }), song()).blocking).toEqual(["La traccia nuova non ha un nome"]);
    expect(summary(requestNewTrack(open(), "bass", "B", { from: 0, to: 7 }), song()).blocking).toEqual(["L'intervallo della traccia nuova deve stare dentro il bersaglio"]);
  });
  it("when what is read differs from the target, the target line names only its bars", () => {
    const s = setTime(open(), "song", song(), selection, "read");
    expect(summary(s, song()).lines.find(l => l.startsWith("Bersaglio:"))).toBe("Bersaglio: battute 5-8");
    expect(summary(s, song()).lines.find(l => l.startsWith("Lettura:"))).toBe("Lettura: Intero brano, battute 1-16");
  });
  it("a new track range outside the target blocks send", () => {
    const s = requestNewTrack(open(), "bass", "Basso", { from: 0, to: 20 });
    expect(summary(s, song()).canSend).toBe(false);
  });
  it("a new track without a name blocks send, and removing the request clears it", () => {
    let s = requestNewTrack(open(), "bass", "   ", { from: 4, to: 7 });
    expect(summary(s, song()).canSend).toBe(false);
    s = removeNewTrack(s);
    expect(s.target.newTrack).toBeUndefined();
    expect(summary(s, song()).canSend).toBe(true);
  });
  it("unapproved extra context blocks nothing but is not sent", () => {
    const extra: Extra = { id: "e1", label: "Armonia", evidence: { range: { from: 4, to: 7 }, tracks: [0], authored: ["Am"], inferred: [] }, approved: false };
    let s = { ...open(), extra: [extra] };
    expect(summary(s, song()).canSend).toBe(true);
    expect(summary(s, song()).lines).toContain("Contesto aggiuntivo: Armonia (non inviato)");
    expect(JSON.stringify(compose(s, song(), [], undefined).context)).not.toContain("Am");
    s = toggleExtra(s, "e1");
    expect(summary(s, song()).lines).toContain("Contesto aggiuntivo: Armonia (approvato)");
    expect(JSON.stringify(compose(s, song(), [], undefined).context)).toContain("Am");
  });
});

describe("changing the request", () => {
  it("a preset sets the mode it derives from, and changing mode drops a preset of another mode", () => {
    let s = setPreset(open(), { name: "Correggi note", mode: "correct", instructions: "x" });
    expect(s.mode).toBe("correct");
    s = setMode(s, "arrange");
    expect(s.preset).toBeUndefined();
    s = setPreset(s, essential);
    s = setMode(s, "arrange");
    expect(s.preset).toBe("Basso essenziale");
    expect(setPreset(s, undefined).preset).toBeUndefined();
  });
  it("choosing Whole song as read context keeps the original edit target", () => {
    const s = setTime(open(), "song", song(), selection, "read");
    expect(s.scope.read).toEqual({ from: 0, to: 15 });
    expect(s.scope.time).toBe("song");
    expect(s.target.range).toEqual({ from: 4, to: 7 });
  });
  it("choosing a time for the target changes the target and, with it, what is read", () => {
    const s = setTime(open(caret), "measure", song(), caret, "target");
    expect(s.target.range).toEqual({ from: 10, to: 10 });
    expect(s.scope.read).toEqual({ from: 10, to: 10 });
    expect(s.scope.time).toBe("measure");
  });
  it("the whole song as the target is the whole song", () => {
    const s = setTime(open(caret), "song", song(), caret, "target");
    expect(s.target.range).toEqual({ from: 0, to: 15 });
    expect(s.scope.read).toEqual({ from: 0, to: 15 });
  });
  it("selection time with no selection falls on the caret bar", () => {
    const s = setTime(open(caret), "selection", song(), caret, "target");
    expect(s.target.range).toEqual({ from: 10, to: 10 });
  });
  it("a new track request follows the target range it is inside, and is dropped if the target moves away from it", () => {
    let s = requestNewTrack(open(), "bass", "Basso", { from: 4, to: 7 });
    s = setTime(s, "song", song(), selection, "read");
    expect(s.target.newTrack).toBeDefined();
    s = setTime(s, "measure", song(), { ...selection, bar: 12 }, "target");
    expect(s.target.newTrack).toBeUndefined();
  });
  it("tracks toggle on and off, keep their order, and leave the target in step", () => {
    let s = open();
    s = toggleTrack(s, 1);
    expect(s.scope.tracks).toEqual([0, 2]);
    expect(s.target.tracks).toEqual([0, 2]);
    s = toggleTrack(s, 1);
    expect(s.scope.tracks).toEqual([0, 1, 2]);
    expect(s.target.tracks).toEqual([0, 1, 2]);
    expect(toggleTrack(s, 9)).toEqual(s);
  });
  it("destination is chosen from the list only", () => {
    const s = open(selection, [local, cloud]);
    expect(chooseDestination(s, "cloud", [local, cloud]).destination).toEqual(cloud);
    expect(chooseDestination(s, "nope", [local, cloud]).destination).toBeNull();
  });
  it("transitions return new states and leave the old one alone", () => {
    const s = open(), before = JSON.stringify(s);
    toggleTrack(s, 0); toggleProfile(s); setMode(s, "correct"); setTime(s, "song", song(), selection, "read"); requestNewTrack(s, "bass", "x", { from: 4, to: 5 });
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe("compose", () => {
  it("builds the request from the shown state: preset by name, included notes, profile only when included", () => {
    let s = setPreset(open(selection, [local], newConversation(song()), { opener: project }), essential);
    s = { ...s, instruction: "  più morbido " };
    const profile = { genres: ["rock"], artists: [], notes: undefined };
    const r = compose(s, song(), [essential], profile);
    expect(r.mode).toBe("arrange");
    expect(r.preset?.name).toBe("Basso essenziale");
    expect(r.instruction).toBe("più morbido");
    expect(r.notes.map(n => n.source)).toEqual(["song", "project"]);
    expect(r.profile).toEqual(profile);
    expect(compose(toggleProfile(s), song(), [essential], profile).profile).toBeUndefined();
    expect(compose(s, song(), [essential], undefined).profile).toBeUndefined();
  });
  it("a preset that no longer exists is left out rather than invented", () => {
    const s = { ...open(), preset: "Sparito" };
    expect(compose(s, song(), [], undefined).preset).toBeUndefined();
  });
  it("refuses to compose a request that cannot be sent", () => {
    expect(() => compose(open(selection, []), song(), [], undefined)).toThrow(/destinazione/);
  });
  it("an empty profile is not reported as included", () => {
    const line = (st: ReturnType<typeof open>) => summary(st, song()).lines.find(l => l.startsWith("Profilo:"));
    expect(line(open(selection, [local], newConversation(song()), { hasProfile: false }))).toBe("Profilo: nessuno scritto");
    expect(line(open(selection, [local], newConversation(song()), { hasProfile: true }))).toBe("Profilo: incluso");
    expect(line(open())).toBe("Profilo: incluso");
    const off = { ...newConversation(song()), includeProfile: false };
    expect(line(open(selection, [local], off, { hasProfile: false }))).toBe("Profilo: escluso");
  });
});

describe("notes shown before sending", () => {
  it("the text of a note is shown, cut when long, so nothing is sent unseen", async () => {
    const { noteShown } = await import("./composer");
    expect(noteShown({ source: "song", label: "Nota del brano «B»", text: "Suono secco", included: true })).toBe("Suono secco");
    const long = noteShown({ source: "song", label: "x", text: "a".repeat(500), included: true });
    expect(long.length).toBe(201);
    expect(long.endsWith("…")).toBe(true);
    expect(noteShown({ source: "song", label: "x", text: "uno\ndue", included: true })).toBe("uno due");
  });
});
