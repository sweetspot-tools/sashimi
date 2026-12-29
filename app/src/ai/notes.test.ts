import { describe, expect, it } from "vitest";
import { emptySong } from "../model";
import { restore, snapshot } from "../snapshot";
import { PRIORITY, ProjectRef, noteBlocks } from "./notes";

const A: ProjectRef = { id: "pa", name: "A", note: "a" }, B: ProjectRef = { id: "pb", name: "B", note: "b" };
const song = { title: "Brano", note: "s" };

describe("creative notes", () => {
  it("opened from project A selects only A note", () => {
    const b = noteBlocks(song, A, null, new Set());
    expect(b.map(x => x.source)).toEqual(["song", "project"]);
    expect(b.every(x => x.included)).toBe(true);
    expect(b[1].text).toBe("a");
    expect(b[1].label).toContain("«A»");
  });
  it("direct open excludes project note until chosen", () => {
    expect(noteBlocks(song, null, null, new Set()).map(x => x.source)).toEqual(["song"]);
    const b = noteBlocks(song, null, B, new Set());
    expect(b.find(x => x.source === "project")!.label).toContain("B");
    expect(b.find(x => x.source === "project")!.text).toBe("b");
  });
  it("a chosen project replaces the one that opened the song", () => {
    const b = noteBlocks(song, A, B, new Set());
    expect(b.filter(x => x.source === "project")).toHaveLength(1);
    expect(b.find(x => x.source === "project")!.text).toBe("b");
  });
  it("blocks are separate and excludable", () => {
    const b = noteBlocks(song, A, null, new Set(["song"]));
    expect(b.find(x => x.source === "song")!.included).toBe(false);
    expect(b.find(x => x.source === "project")!.included).toBe(true);
    const c = noteBlocks(song, A, null, new Set(["project"]));
    expect(c.find(x => x.source === "project")!.included).toBe(false);
    expect(c.find(x => x.source === "song")!.included).toBe(true);
  });
  it("empty note produces no block", () => {
    expect(noteBlocks({ title: "x" }, null, null, new Set())).toEqual([]);
    expect(noteBlocks({ title: "x", note: "   " }, { id: "p", name: "P", note: "" }, null, new Set())).toEqual([]);
  });
  it("the song block is named after the song", () => {
    expect(noteBlocks(song, null, null, new Set())[0].label).toContain("Brano");
  });
  it("priority is the request, then the song, then the project", () => {
    expect(PRIORITY).toEqual(["request", "song", "project"]);
  });
  it("does not mutate the references it is given", () => {
    const before = JSON.stringify([song, A]);
    noteBlocks(song, A, null, new Set(["song"]));
    expect(JSON.stringify([song, A])).toBe(before);
  });
});

describe("Song.note in snapshots", () => {
  it("is carried by snapshot and restore", () => {
    const s = emptySong(); s.note = "stile asciutto";
    const snap = snapshot(s, null);
    expect(snap.note).toBe("stile asciutto");
    expect(restore(snap, s).note).toBe("stile asciutto");
  });
  it("a changed note is a changed snapshot, and an unchanged one reuses the previous", () => {
    const s = emptySong(); s.note = "a";
    const first = snapshot(s, null);
    expect(snapshot(s, first)).toBe(first);
    s.note = "b";
    const second = snapshot(s, first);
    expect(second).not.toBe(first);
    expect(first.note).toBe("a");
  });
  it("an absent note stays absent", () => {
    const s = emptySong();
    expect("note" in snapshot(s, null)).toBe(false);
    s.note = "";
    expect("note" in snapshot(s, null)).toBe(false);
  });
  it("removing the note is a change", () => {
    const s = emptySong(); s.note = "a";
    const first = snapshot(s, null);
    delete s.note;
    expect(snapshot(s, first)).not.toBe(first);
    expect(restore(snapshot(s, first), s).note).toBeUndefined();
  });
});

import { parseScore, serializeScore } from "../score";
describe("Song.note in files", () => {
  it("survives a save and open", () => {
    const s = emptySong(); s.note = "basso asciutto";
    expect(parseScore(serializeScore(s)).note).toBe("basso asciutto");
  });
  it("a note that is not text does not stop the song from opening", () => {
    const s = emptySong();
    const raw = JSON.parse(serializeScore(s)); raw.note = { x: 1 };
    const back = parseScore(JSON.stringify(raw));
    expect(back.note).toBeUndefined();
    expect(back.bars.length).toBe(s.bars.length);
  });
});
