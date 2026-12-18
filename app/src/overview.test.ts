import { describe, expect, it } from "vitest";
import { bt, songOf } from "./fixtures";
import { stripHtml } from "./overview";

const song = () => { const s = songOf([[[[bt(1, "6/0")]], [[bt(1, "6/0")]]], [[[bt(1, "6/0")]], [[bt(1, "6/0")]]], [[[bt(1, "6/0")]], [[bt(1, "6/0")]]]]); s.tracks[1].name = "Bass <1>"; s.tracks[1].mute = true; return s; };

describe("stripHtml", () => {
  it("shows only the active track, with its position", () => {
    const html = stripHtml(song(), 1, 1);
    expect(html).toContain("Bass &#60;1&#62;");
    expect(html).not.toContain(song().tracks[0].name + "</button>");
    expect(html).toContain("Track 2 of 3, bar 2 of 2");
    expect((html.match(/data-tr=/g) ?? []).length).toBe(1);
  });
  it("mute and solo reflect the track", () => {
    const html = stripHtml(song(), 1, 0);
    expect(html).toMatch(/data-k="mute" data-t="1" aria-pressed="true"/);
    expect(html).toMatch(/data-k="solo" data-t="1" aria-pressed="false"/);
  });
  it("previous is off on the first track and next on the last", () => {
    expect(stripHtml(song(), 0, 0)).toMatch(/data-strip="-1"[^>]*disabled/);
    expect(stripHtml(song(), 0, 0)).not.toMatch(/data-strip="1"[^>]*disabled/);
    expect(stripHtml(song(), 2, 0)).toMatch(/data-strip="1"[^>]*disabled/);
    expect(stripHtml(song(), 2, 0)).not.toMatch(/data-strip="-1"[^>]*disabled/);
  });
  it("no such track gives nothing", () => {
    expect(stripHtml(song(), 7, 0)).toBe("");
  });
});
