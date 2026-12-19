import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { setItem: () => {}, getItem: () => null });
let answer = "2";
vi.mock("./dialogs", async orig => ({ ...(await orig<typeof import("./dialogs")>()), form: (_t: string, _f: unknown, cb: (v: { n: string }) => void) => cb({ n: answer }) }));

import { applyKeys, cmd } from "./commands";
import { bt, songOf } from "./fixtures";
import { player } from "./player";
import { precountOf, prefs, setPrecount, st } from "./state";

let play: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  prefs.keys = {}; applyKeys();
  st.song = songOf([[[[bt(4), bt(4), bt(4), bt(4)]]]]); st.song.title = "A";
  st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 }; st.anchor = null; st.structural = null;
  setPrecount("A", 0); setPrecount("B", 0); player.precount = 0; player.clickGain = 1;
  play = vi.spyOn(player, "play").mockResolvedValue(undefined);
  vi.spyOn(player, "playing", "get").mockReturnValue(false);
});

describe("precount per song", () => {
  it("is a number of bars the user chooses", () => {
    answer = "2"; cmd("countIn").run!();
    expect(precountOf("A")).toBe(2);
    expect(cmd("countIn").on!()).toBe(true);
  });
  it("zero turns it off", () => {
    setPrecount("A", 3); answer = "0"; cmd("countIn").run!();
    expect(precountOf("A")).toBe(0);
    expect(cmd("countIn").on!()).toBe(false);
  });
  it("is clamped to a whole number of bars within the limit", () => {
    answer = "99"; cmd("countIn").run!();
    expect(precountOf("A")).toBe(8);
    answer = "-4"; cmd("countIn").run!();
    expect(precountOf("A")).toBe(0);
    answer = "1.6"; cmd("countIn").run!();
    expect(precountOf("A")).toBe(2);
    answer = "abc"; cmd("countIn").run!();
    expect(precountOf("A")).toBe(0);
  });
  it("the player takes the precount of the song it plays", () => {
    setPrecount("A", 2); setPrecount("B", 1);
    cmd("play").run!();
    expect(player.precount).toBe(2);
    st.song.title = "B";
    cmd("play").run!();
    expect(player.precount).toBe(1);
    cmd("playStart").run!();
    expect(player.precount).toBe(1);
    st.song.title = "C";
    cmd("playStart").run!();
    expect(player.precount).toBe(0);
    expect(play).toHaveBeenCalled();
  });
  it("never enters the document", () => {
    const before = JSON.stringify(st.song);
    answer = "3"; cmd("countIn").run!();
    expect(JSON.stringify(st.song)).toBe(before);
  });
});

describe("metronome level", () => {
  it("is a percentage independent of the tracks", () => {
    const vols = st.song.tracks.map(t => t.volume);
    answer = "50"; cmd("clickLevel").run!();
    expect(player.clickGain).toBe(0.5);
    expect(st.song.tracks.map(t => t.volume)).toEqual(vols);
  });
  it("stays between zero and one hundred percent", () => {
    answer = "250"; cmd("clickLevel").run!();
    expect(player.clickGain).toBe(1);
    answer = "-5"; cmd("clickLevel").run!();
    expect(player.clickGain).toBe(0);
    answer = "x"; cmd("clickLevel").run!();
    expect(player.clickGain).toBe(0);
  });
});
