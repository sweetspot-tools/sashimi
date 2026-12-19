import { describe, expect, it } from "vitest";
import { whileSame } from "./whilesame";

describe("whileSame", () => {
  it("gives the result when the document in front is the one that asked", async () => {
    const doc = { n: 1 };
    expect(await whileSame(async () => "pkg", () => doc)).toEqual({ ok: true, value: "pkg" });
  });
  it("gives nothing when another document came in front while waiting", async () => {
    let doc = { n: 1 };
    const r = await whileSame(async () => { doc = { n: 2 }; return "pkg"; }, () => doc);
    expect(r).toEqual({ ok: false });
  });
  it("passes an error on", async () => {
    await expect(whileSame(async () => { throw new Error("boom"); }, () => 1)).rejects.toThrow("boom");
  });
});
