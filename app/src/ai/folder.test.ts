import { beforeEach, describe, expect, it, vi } from "vitest";
const invoke = vi.fn();
let tauri = true;
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a), isTauri: () => tauri }));
import { folderPort } from "./folder";
import { confirm, reset } from "./profile";

beforeEach(() => { invoke.mockReset(); tauri = true; });

describe("folderPort", () => {
  it("asks the shell to pick a folder and turns the tags into suggestions, most frequent first", async () => {
    invoke.mockResolvedValue([{ kind: "artist", name: "Radiohead", count: 3 }, { kind: "genre", name: "Art Rock", count: 2 }]);
    const out = await folderPort().fetch();
    expect(invoke).toHaveBeenCalledWith("assist_scan_folder", { limit: 30 });
    expect(out).toEqual([{ source: "folder", kind: "artist", name: "Radiohead" }, { source: "folder", kind: "genre", name: "Art Rock" }]);
  });
  it("sends no path: the page never names the folder", async () => {
    invoke.mockResolvedValue([]);
    await folderPort().fetch();
    expect(Object.keys(invoke.mock.calls[0][1] as object)).toEqual(["limit"]);
  });
  it("is available only inside the app", () => {
    expect(folderPort().available()).toBe(true);
    tauri = false;
    expect(folderPort().available()).toBe(false);
  });
  it("ignores anything the shell returns that is not an artist or genre with a name", async () => {
    invoke.mockResolvedValue([{ kind: "artist", name: "  Ok ", count: 1 }, { kind: "album", name: "Nope", count: 1 }, { kind: "genre", name: 4, count: 1 }, null, "x", { kind: "genre", name: "  ", count: 1 }]);
    expect(await folderPort().fetch()).toEqual([{ source: "folder", kind: "artist", name: "Ok" }]);
    invoke.mockResolvedValue("nothing");
    expect(await folderPort().fetch()).toEqual([]);
  });
  it("a cancelled dialog gives no suggestions", async () => {
    invoke.mockResolvedValue([]);
    expect(await folderPort().fetch()).toEqual([]);
  });
  it("a failure from the shell reaches the musician as a readable error", async () => {
    invoke.mockRejectedValue("Non riesco a leggere la cartella scelta: x.");
    await expect(folderPort().fetch()).rejects.toThrow(/cartella/);
  });
  it("suggestions join the profile only when picked", async () => {
    invoke.mockResolvedValue([{ kind: "artist", name: "A", count: 5 }, { kind: "artist", name: "B", count: 4 }]);
    const all = await folderPort().fetch();
    expect(confirm(reset(), [all[1]]).artists.map(a => a.name)).toEqual(["B"]);
  });
});
