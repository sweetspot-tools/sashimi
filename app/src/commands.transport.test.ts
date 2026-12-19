import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { setItem: () => {}, getItem: () => null });

vi.mock("./dialogs", async orig => ({ ...(await orig<typeof import("./dialogs")>()), form: (_t: string, _f: unknown, cb: (v: { n: string }) => void) => cb({ n: "2" }) }));
import { applyKeys, cmd, enabled, keyName } from "./commands";
import { bt, songOf } from "./fixtures";
import { player } from "./player";
import { prefs, st } from "./state";
import { cursorKey, transport } from "./transport";

const ev = (init: Partial<KeyboardEvent>) => ({ ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...init }) as KeyboardEvent;
let play: ReturnType<typeof vi.spyOn>;
const calls = () => play.mock.calls.map((c: unknown[]) => [c[0], c[1], c[2]]);

beforeEach(() => {
  prefs.keys = {}; applyKeys();
  st.song = songOf([Array.from({ length: 6 }, () => [[bt(4, "1/0"), bt(4), bt(4), bt(4)]])]);
  st.cur = { track: 0, bar: 3, voice: 0, beat: 2, s: 5 }; st.anchor = null; st.structural = null; st.file = null;
  transport.launch = null; transport.stop(cursorKey(st.cur)); transport.begin({ from: { bar: 0, tick: 0 }, to: null }); transport.launch = null;
  (transport as unknown as { parked: unknown }).parked = null;
  play = vi.spyOn(player, "play").mockResolvedValue(undefined);
  vi.spyOn(player, "playing", "get").mockReturnValue(false);
});

describe("shift+space", () => {
  it("is told apart from space", () => {
    expect(keyName(ev({ key: " " }))).toBe(" ");
    expect(keyName(ev({ key: " ", shiftKey: true }))).toBe("Shift+ ");
    expect(cmd("playSelection").key).toBe("Shift+ ");
  });
});

describe("play", () => {
  it("without a selection starts at the insertion cursor", () => {
    cmd("play").run!();
    expect(calls()).toEqual([[3, 40320, { until: null }]]);
  });
  it("with a selection starts at its beginning and goes on", () => {
    st.anchor = { bar: 1, beat: 1 }; st.cur = { track: 0, bar: 2, voice: 0, beat: 0, s: 5 };
    cmd("play").run!();
    expect(calls()).toEqual([[1, 20160, { until: null }]]);
  });
  it("shift+space plays only the selection and stops at its end", () => {
    st.anchor = { bar: 1, beat: 1 }; st.cur = { track: 0, bar: 2, voice: 0, beat: 0, s: 5 };
    cmd("playSelection").run!();
    expect(calls()).toEqual([[1, 20160, { until: { bar: 2, tick: 20160 } }]]);
  });
  it("shift+space without a selection plays on from the cursor", () => {
    cmd("playSelection").run!();
    expect(calls()).toEqual([[3, 40320, { until: null }]]);
  });
  it("never moves the insertion cursor nor solos a track", () => {
    st.anchor = { bar: 1, beat: 0 };
    const cur = { ...st.cur };
    cmd("playSelection").run!();
    expect(st.cur).toEqual(cur);
    expect(st.song.tracks.some(t => t.solo)).toBe(false);
  });
  it("after a stop it starts again from where it started, until the cursor moves", () => {
    cmd("playStart").run!();
    transport.stop(cursorKey(st.cur));
    play.mockClear();
    cmd("play").run!();
    expect(calls()).toEqual([[0, 0, { until: null }]]);
    transport.stop(cursorKey(st.cur));
    st.cur = { ...st.cur, bar: 4 };
    play.mockClear();
    cmd("play").run!();
    expect(calls()).toEqual([[4, 40320, { until: null }]]);
  });
  it("a selection wins over the parked start", () => {
    cmd("playStart").run!();
    transport.stop(cursorKey(st.cur));
    st.anchor = { bar: 2, beat: 0 };
    play.mockClear();
    cmd("play").run!();
    expect(calls()[0].slice(0, 2)).toEqual([2, 0]);
  });
  it("playing from the beginning starts at bar 0 whatever the cursor", () => {
    cmd("playStart").run!();
    expect(calls()).toEqual([[0, 0, { until: null }]]);
  });
});

describe("play from a pass", () => {
  it("hands the chosen pass to the player", () => {
    cmd("playPass").run!();
    expect(calls()).toEqual([[3, 40320, { until: null, pass: 2 }]]);
  });
});

describe("launch memory", () => {
  it("remembers a selection launch, so stop returns to its start", () => {
    st.anchor = { bar: 1, beat: 1 }; st.cur = { track: 0, bar: 2, voice: 0, beat: 0, s: 5 };
    cmd("playSelection").run!();
    expect(transport.launch).toEqual({ from: { bar: 1, tick: 20160 }, to: { bar: 2, tick: 20160 } });
    expect(transport.stop(cursorKey(st.cur))).toEqual({ bar: 1, tick: 20160 });
    st.anchor = null;
    play.mockClear();
    cmd("play").run!();
    expect(calls()).toEqual([[1, 20160, { until: null }]]);
  });
});

describe("panic", () => {
  it("silences the player", () => {
    const panic = vi.spyOn(player, "panic").mockImplementation(() => {});
    expect(enabled(cmd("panic"))).toBe(true);
    cmd("panic").run!();
    expect(panic).toHaveBeenCalledTimes(1);
  });
  it("has a shortcut that does not clash with another command", () => {
    expect(cmd("panic").key).toBe("Ctrl+Shift+Escape");
  });
});
