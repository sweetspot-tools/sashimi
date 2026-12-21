import { describe, expect, it } from "vitest";
import type { OpaqueBlock } from "./opaque";
import { scorePayload } from "./retention";

const block = (n: number, valid = true): OpaqueBlock => ({ source: "gp5@5.10", track: 0, bar: n, barHash: `h${n}`, payload: `p${n}`, valid });
const MiB = 1024 * 1024;
const input = (o: Partial<Parameters<typeof scorePayload>[0]> = {}) => ({ opaque: [block(0), block(1)], source: new Uint8Array(12_345), resources: [], ...o });
const keep = { archiveSource: false, maxEmbedBytes: 8 * MiB };

describe("what a .score keeps of an external file", () => {
  it("default_excludes_full_source", () => {
    const r = scorePayload(input(), keep);
    expect(r.archived).toBe(false);
    expect(r.extraBytes).toBe(0);
    expect(r.fragments).toEqual([block(0), block(1)]);
    expect(r.skippedResources).toEqual([]);
  });
  it("archive_option_discloses_exact_size", () => {
    const r = scorePayload(input(), { ...keep, archiveSource: true });
    expect(r.archived).toBe(true);
    expect(r.extraBytes).toBe(12_345);
    expect(scorePayload(input({ source: new Uint8Array(1) }), { ...keep, archiveSource: true }).extraBytes).toBe(1);
    expect(scorePayload(input({ source: new Uint8Array(0) }), { ...keep, archiveSource: true })).toMatchObject({ archived: true, extraBytes: 0 });
  });
  it("large_resources_are_not_embedded_silently", () => {
    const r = scorePayload(input({ resources: [{ name: "audio.wav", bytes: 50 * MiB }, { name: "cover.png", bytes: 20_000 }] }), keep);
    expect(r.skippedResources).toEqual(["audio.wav"]);
    expect(r.embeddedResources).toEqual(["cover.png"]);
    expect(r.extraBytes).toBe(20_000);
  });
  it("a resource at the limit is embedded, one byte over is not", () => {
    const r = scorePayload(input({ resources: [{ name: "at", bytes: 100 }, { name: "over", bytes: 101 }] }), { ...keep, maxEmbedBytes: 100 });
    expect(r.embeddedResources).toEqual(["at"]);
    expect(r.skippedResources).toEqual(["over"]);
  });
  it("the limit is for all the resources together, in the order given", () => {
    const r = scorePayload(input({ resources: [{ name: "a", bytes: 60 }, { name: "b", bytes: 60 }, { name: "c", bytes: 40 }] }), { ...keep, maxEmbedBytes: 100 });
    expect(r.embeddedResources).toEqual(["a", "c"]);
    expect(r.skippedResources).toEqual(["b"]);
    expect(r.extraBytes).toBe(100);
  });
  it("the size increase adds the archived source to the embedded resources", () => {
    const r = scorePayload(input({ resources: [{ name: "cover.png", bytes: 20_000 }] }), { ...keep, archiveSource: true });
    expect(r.extraBytes).toBe(12_345 + 20_000);
  });
  it("a resource with no usable size is not embedded", () => {
    const r = scorePayload(input({ resources: [{ name: "nan", bytes: NaN }, { name: "neg", bytes: -5 }, { name: "inf", bytes: Infinity }] }), keep);
    expect(r.skippedResources).toEqual(["nan", "neg", "inf"]);
    expect(r.extraBytes).toBe(0);
  });
  it("an unbounded limit still does not take a resource of unbounded size", () => {
    const r = scorePayload(input({ resources: [{ name: "inf", bytes: Infinity }, { name: "ok", bytes: 5 }] }), { ...keep, maxEmbedBytes: Infinity });
    expect(r.skippedResources).toEqual(["inf"]);
    expect(r.extraBytes).toBe(5);
  });
  it("a limit of zero embeds nothing", () => {
    const r = scorePayload(input({ resources: [{ name: "a", bytes: 1 }] }), { ...keep, maxEmbedBytes: 0 });
    expect(r.skippedResources).toEqual(["a"]);
    expect(r.extraBytes).toBe(0);
  });
  it("invalidated_payloads_are_kept_for_report_not_embedded", () => {
    const r = scorePayload(input({ opaque: [block(0), block(1, false), block(2), block(3, false)] }), keep);
    expect(r.fragments.map(f => f.bar)).toEqual([0, 2]);
    expect(r.fragments.every(f => f.valid)).toBe(true);
    expect(r.invalidated).toBe(2);
  });
  it("original_file_untouched", () => {
    const source = new Uint8Array([1, 2, 3]);
    const opaque = Object.freeze([Object.freeze(block(0))]) as unknown as OpaqueBlock[];
    const resources = Object.freeze([Object.freeze({ name: "a", bytes: 1 })]) as unknown as { name: string; bytes: number }[];
    expect(() => scorePayload({ opaque, source, resources }, { archiveSource: true, maxEmbedBytes: 10 })).not.toThrow();
    expect([...source]).toEqual([1, 2, 3]);
    // the result is plain numbers and names: it holds no reference to the source bytes
    const r = scorePayload({ opaque, source, resources }, { archiveSource: true, maxEmbedBytes: 10 });
    expect(JSON.stringify(r)).not.toContain("[1,2,3]");
    expect(Object.values(r).some(v => v === source)).toBe(false);
  });
  it("fragments are copies: changing the result does not change the document's list", () => {
    const o = input();
    const r = scorePayload(o, keep);
    r.fragments[0].payload = "changed";
    expect(o.opaque[0].payload).toBe("p0");
    r.fragments.pop();
    expect(o.opaque).toHaveLength(2);
  });
});
