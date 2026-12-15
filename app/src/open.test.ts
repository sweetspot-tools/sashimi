import { describe, expect, it } from "vitest";
import { songOf, bt } from "./fixtures";
import { load } from "./open";
import { st } from "./state";
import { SourceProfile } from "./score";

const source: SourceProfile = { path: "/tmp/a.gp5", format: "gp5", version: "5.10", fingerprint: "ab".repeat(32), identity: null, readOnly: true };

describe("load", () => {
  it("keeps the opaque blocks of a native file on the song", () => {
    const block = { source: "gp5@5.10", track: 0, bar: 0, barHash: "ab", payload: "AQ==", valid: true };
    load({ name: "b.score", song: songOf([[[[bt(4, "6/0")]]]]), format: "x", issues: [], source, opaque: [block] });
    expect(st.song.opaque).toEqual([block]);
  });
  it("keeps the source profile of the opened file", () => {
    load({ name: "a.gp5", song: songOf([[[[bt(4, "6/0")]]]]), format: "Guitar Pro 5", issues: [], source, opaque: [] });
    expect(st.file?.source).toEqual(source);
    expect(st.file?.name).toBe("a.gp5");
  });
  it("opens a native score with its identity", () => {
    const native = { ...source, path: "/tmp/b.score", format: "score", version: "1", identity: "doc-9", readOnly: false };
    load({ name: "b.score", song: songOf([[[[bt(4, "6/0")]]]]), format: "Sashimi (.score)", issues: [], source: native, opaque: [] });
    expect(st.file?.source?.identity).toBe("doc-9");
    expect(st.file?.source?.readOnly).toBe(false);
  });
});
