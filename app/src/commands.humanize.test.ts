import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { setItem: () => {}, getItem: () => null });
let answer = "40";
vi.mock("./dialogs", async orig => ({ ...(await orig<typeof import("./dialogs")>()), form: (_t: string, _f: unknown, cb: (v: { n: string }) => void) => cb({ n: answer }) }));

import { applyKeys, cmd } from "./commands";
import { bt, songOf } from "./fixtures";
import { player } from "./player";
import { humanizeAmount, prefs, setHumanize, st } from "./state";

beforeEach(() => {
  prefs.keys = {}; applyKeys();
  st.song = songOf([[[[bt(4), bt(4), bt(4), bt(4)]]]]);
  st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 }; st.anchor = null; st.structural = null;
  setHumanize(0); player.humanize = 0;
  vi.spyOn(player, "play").mockResolvedValue(undefined);
  vi.spyOn(player, "playing", "get").mockReturnValue(false);
});

describe("humanization command", () => {
  it("is off by default", () => {
    expect(humanizeAmount()).toBe(0);
    expect(cmd("humanize").on!()).toBe(false);
  });
  it("takes a percentage", () => {
    answer = "40"; cmd("humanize").run!();
    expect(humanizeAmount()).toBe(40);
    expect(cmd("humanize").on!()).toBe(true);
  });
  it("stays between zero and one hundred, whole", () => {
    answer = "250"; cmd("humanize").run!(); expect(humanizeAmount()).toBe(100);
    answer = "-3"; cmd("humanize").run!(); expect(humanizeAmount()).toBe(0);
    answer = "33.6"; cmd("humanize").run!(); expect(humanizeAmount()).toBe(34);
    answer = "x"; cmd("humanize").run!(); expect(humanizeAmount()).toBe(0);
  });
  it("reaches the player at each start", () => {
    setHumanize(60);
    cmd("play").run!();
    expect(player.humanize).toBe(60);
    setHumanize(10);
    cmd("playStart").run!();
    expect(player.humanize).toBe(10);
  });
  it("never enters the document", () => {
    const before = JSON.stringify(st.song);
    answer = "70"; cmd("humanize").run!();
    expect(JSON.stringify(st.song)).toBe(before);
  });
});
