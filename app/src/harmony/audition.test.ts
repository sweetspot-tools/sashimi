import { beforeEach, describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { AuditionSink, ClearReason, createAudition } from "./audition";

let sink: AuditionSink & { sounded: number[][]; released: number };
beforeEach(() => {
  sink = { sounded: [], released: 0, sound(m) { this.sounded.push([...m]); }, release() { this.released++; } };
});

describe("audition set", () => {
  it("toggling builds a set and sounds all of it", () => {
    const a = createAudition(sink);
    a.toggle(60); a.toggle(61);
    expect(sink.sounded.at(-1)).toEqual([60, 61]);
    expect(a.set).toEqual([60, 61]);
  });
  it("toggling a selected pitch removes it and sounds the rest", () => {
    const a = createAudition(sink);
    a.toggle(60); a.toggle(64); a.toggle(60);
    expect(a.set).toEqual([64]);
    expect(sink.sounded.at(-1)).toEqual([64]);
  });
  it("removing the last pitch sounds nothing and stops the voices", () => {
    const a = createAudition(sink);
    a.toggle(60);
    const n = sink.sounded.length;
    expect(a.toggle(60)).toEqual([]);
    expect(sink.sounded).toHaveLength(n);
    expect(sink.released).toBe(1);
  });
  it("toggle returns the set now selected, in the order of selection", () => {
    const a = createAudition(sink);
    expect(a.toggle(64)).toEqual([64]);
    expect(a.toggle(60)).toEqual([64, 60]);
    expect(a.toggle(67)).toEqual([64, 60, 67]);
  });
  it("release stops voices at once and keeps the set", () => {
    const a = createAudition(sink);
    a.toggle(60); a.release();
    expect(sink.released).toBe(1);
    expect(a.set).toEqual([60]);
  });
  it.each(["panel-closed", "insert-mode", "track-changed", "document-changed", "audio-unavailable", "panic"] as ClearReason[])("%s clears the set and releases", r => {
    const a = createAudition(sink);
    a.toggle(60); a.clear(r);
    expect(a.set).toEqual([]);
    expect(sink.released).toBeGreaterThan(0);
  });
  it("clearing an empty set still releases, so a stuck voice is always silenced", () => {
    const a = createAudition(sink);
    a.clear("panic");
    expect(sink.released).toBe(1);
  });
  it("a sink failure still clears the set", () => {
    let released = 0;
    const bad = createAudition({ sound() { throw new Error("device"); }, release() { released++; } });
    expect(() => bad.toggle(60)).not.toThrow();
    expect(bad.set).toEqual([]);
    expect(released).toBeGreaterThan(0);
  });
  it("a release failure does not leave the set filled or throw", () => {
    const a = createAudition({ sound() {}, release() { throw new Error("device"); } });
    a.toggle(60);
    expect(() => a.clear("panic")).not.toThrow();
    expect(a.set).toEqual([]);
    expect(() => a.release()).not.toThrow();
  });
  it("a failing release inside a failing sound still clears", () => {
    const bad = createAudition({ sound() { throw new Error("a"); }, release() { throw new Error("b"); } });
    expect(() => bad.toggle(60)).not.toThrow();
    expect(bad.set).toEqual([]);
  });
  it("the set it exposes cannot be used to change it", () => {
    const a = createAudition(sink);
    a.toggle(60);
    const before = a.set;
    a.toggle(62);
    expect(before).toEqual([60]);
    expect(a.set).toEqual([60, 62]);
  });
  it("what the sink was given is its own copy", () => {
    const given: number[][] = [];
    const a = createAudition({ sound(m) { given.push(m); }, release() {} });
    a.toggle(60);
    given[0].push(99);
    a.toggle(64);
    expect(given[1]).toEqual([60, 64]);
    a.toggle(67);
    expect(given[1]).toEqual([60, 64]);
  });
  it("never touches the song", () => {
    const song = songOf([[[[bt(4, "1/0")]]]]);
    const before = JSON.stringify(song);
    const a = createAudition(sink);
    a.toggle(60); a.toggle(64); a.release(); a.clear("panic");
    expect(JSON.stringify(song)).toBe(before);
  });
});
