import { describe, expect, it } from "vitest";
import { bt, songOf } from "./fixtures";
import { Song, ensureIds } from "./model";
import { attachOpaque, emit, provenanceLog, revalidate } from "./opaque";
import { restore, snapshot } from "./snapshot";
import * as S from "./state";
import { st } from "./state";
import { parseScore, serializeScore } from "./score";

const bar = (f: number) => [[bt(4, `6/${f}`), bt(4, `5/${f}`), bt(4, `4/${f}`), bt(4, `3/${f}`)]];
const song = (): Song => {
  const s = songOf([[0, 1, 2, 3].map(bar), [4, 5, 6, 7].map(bar)]);
  attachOpaque(s, [
    { source: "gp5@5.10", track: 0, bar: 1, payload: "AQ==" },
    { source: "gp5@5.10", track: 0, bar: 2, payload: "Ag==" },
    { source: "gp5@5.10", track: 1, bar: 2, payload: "Aw==" },
  ]);
  return s;
};
const gp5 = { family: "gp5", version: "5.10" };

describe("opaque round-trip data", () => {
  it("attaches valid blocks with the hash of their bar", () => {
    const s = song();
    expect(s.opaque).toHaveLength(3);
    expect(s.opaque!.every(b => b.valid && b.barHash.length > 0)).toBe(true);
    expect(s.opaque![0].barHash).not.toBe(s.opaque![1].barHash);
  });
  it("giving notes and beats an identity does not invalidate a block bound before", () => {
    const s = song();
    ensureIds(s);
    expect(revalidate(s)).toBe(0);
    expect(s.opaque!.every(b => b.valid)).toBe(true);
  });
  it("unchanged_bar_keeps_block_valid", () => {
    const s = song();
    expect(revalidate(s)).toBe(0);
    expect(s.opaque!.every(b => b.valid)).toBe(true);
  });
  it("editing_the_bar_invalidates_block_not_neighbours", () => {
    const s = song();
    s.tracks[0].bars[1][0][0].notes[0].f = 9;
    expect(revalidate(s)).toBe(1);
    expect(s.opaque!.map(b => b.valid)).toEqual([false, true, true]);
    // an invalid block stays invalid even if the bar is changed back
    s.tracks[0].bars[1][0][0].notes[0].f = 1;
    revalidate(s);
    expect(s.opaque![0].valid).toBe(false);
  });
  it("editing the same bar on another track leaves the block alone", () => {
    const s = song();
    s.tracks[1].bars[1][0][0].notes[0].f = 9;
    expect(revalidate(s)).toBe(0);
  });
  it("emit_same_family_returns_valid_blocks_unchanged", () => {
    const s = song();
    const out = emit(s, gp5);
    expect(out).toEqual(s.opaque);
    expect(emit(s, { family: "gp5", version: "5.00" })).toHaveLength(3); // same major version
  });
  it("emit_other_family_returns_empty", () => {
    const s = song();
    expect(emit(s, { family: "gpx", version: "6" })).toEqual([]);
    expect(emit(s, { family: "score", version: "1" })).toEqual([]);
    expect(emit(s, { family: "gp5", version: "6.0" })).toEqual([]);
  });
  it("invalid_blocks_are_never_emitted", () => {
    const s = song();
    s.tracks[0].bars[2][0][0].notes[0].f = 9;
    revalidate(s);
    expect(emit(s, gp5).map(b => b.payload)).toEqual(["AQ==", "Aw=="]);
  });
  it("deleting_a_bar_invalidates_and_reindexes", () => {
    const s = song();
    // delete bar 1 in every track: the block of bar 1 dies, the blocks of bar 2 move to bar 1
    s.bars.splice(1, 1);
    s.tracks.forEach(t => t.bars.splice(1, 1));
    revalidate(s);
    const byPayload = Object.fromEntries(s.opaque!.map(b => [b.payload, b]));
    expect(byPayload["AQ=="].valid).toBe(false);
    expect(byPayload["Ag=="]).toMatchObject({ valid: true, bar: 1, track: 0 });
    expect(byPayload["Aw=="]).toMatchObject({ valid: true, bar: 1, track: 1 });
  });
  it("inserting_a_bar_reindexes_following_blocks", () => {
    const s = song();
    s.bars.splice(0, 0, { ts: [4, 4], key: 0 });
    s.tracks.forEach(t => t.bars.splice(0, 0, [[bt(4, "1/20")]]));
    revalidate(s);
    expect(s.opaque!.map(b => [b.bar, b.valid])).toEqual([[2, true], [3, true], [3, true]]);
  });
  it("snapshot_roundtrip_keeps_opaque", () => {
    const s = song();
    const snap = snapshot(s, null);
    expect(snap.opaque).toEqual(s.opaque);
    expect(snap.opaque).not.toBe(s.opaque);
    s.tracks[0].bars[1][0][0].notes[0].f = 9; revalidate(s);
    const snap2 = snapshot(s, snap);
    expect(snap2.opaque![0].valid).toBe(false);
    expect(snap.opaque![0].valid).toBe(true); // the old snapshot is untouched
    expect(restore(snap, s).opaque).toEqual(snap.opaque);
    expect(snapshot(s, snap2)).toBe(snap2);
  });
});

describe("opaque data in the live document", () => {
  it("an edit invalidates the block and undo brings it back", () => {
    st.song = song(); st.undo = []; st.redo = []; st.anchor = null; st.cur = { track: 0, bar: 1, voice: 0, beat: 0, s: 5 };
    S.refresh(true); S.markSaved();
    S.edit("x", () => { st.song.tracks[0].bars[1][0][0].notes[0].f = 9; });
    expect(st.song.opaque!.map(b => b.valid)).toEqual([false, true, true]);
    expect(st.dirty).toBe(true);
    S.undo();
    expect(st.song.opaque!.map(b => b.valid)).toEqual([true, true, true]);
    expect(st.dirty).toBe(false);
  });
  it("opaque data is stored apart from the canonical song text", () => {
    const s = song();
    expect(serializeScore(s)).not.toContain("opaque");
    expect(parseScore(serializeScore(s)).opaque).toBeUndefined();
  });

  it("edit_elsewhere_keeps_payload, anchor edits invalidate only that payload", () => {
    const s = song(), before = s.opaque!.map(b => ({ ...b }));
    s.tracks[0].bars[3][0][0].notes[0].f = 9;
    revalidate(s);
    expect(provenanceLog(before, s.opaque!)).toEqual({ preserved: 3, invalidated: 0 });
    s.tracks[0].bars[1][0][0].notes[0].f = 9;
    revalidate(s);
    expect(s.opaque!.map(b => b.valid)).toEqual([false, true, true]);
  });
  it("invalidated_is_not_emitted but provenanceLog counts it", () => {
    const s = song(), before = s.opaque!.map(b => ({ ...b }));
    s.tracks[1].bars[2][0][0].notes[0].f = 9;
    revalidate(s);
    expect(emit(s, gp5)).toHaveLength(2);
    expect(provenanceLog(before, s.opaque!)).toEqual({ preserved: 2, invalidated: 1 });
  });
  it("a block that vanished counts as invalidated, and an empty log is empty", () => {
    const s = song();
    expect(provenanceLog(s.opaque!, s.opaque!.slice(1))).toEqual({ preserved: 2, invalidated: 1 });
    expect(provenanceLog([], s.opaque!)).toEqual({ preserved: 0, invalidated: 0 });
    expect(provenanceLog(s.opaque!, [])).toEqual({ preserved: 0, invalidated: 3 });
  });
  it("a block counts only against the same payload on the same track", () => {
    const s = song(), moved = s.opaque!.map(b => ({ ...b, payload: "Zm9v" }));
    expect(provenanceLog(s.opaque!, moved)).toEqual({ preserved: 0, invalidated: 3 });
    const other = s.opaque!.map(b => ({ ...b, track: b.track + 5 }));
    expect(provenanceLog(s.opaque!, other)).toEqual({ preserved: 0, invalidated: 3 });
  });
});

describe("blocks follow their track, not its position", () => {
  const twins = () => {
    // two tracks with identical bars: only their identity tells them apart
    const s = songOf([[0, 1].map(bar), [0, 1].map(bar)]);
    ensureIds(s);
    attachOpaque(s, [{ source: "gp5@5.10", track: 0, bar: 0, payload: "AQ==" }, { source: "gp5@5.10", track: 1, bar: 0, payload: "Ag==" }]);
    return s;
  };
  it("a block remembers the identity of its track", () => {
    const s = twins();
    expect(s.opaque!.map(b => b.trackId)).toEqual([s.tracks[0].id, s.tracks[1].id]);
    expect(s.tracks[0].id).not.toBe(s.tracks[1].id);
  });
  it("swapping two identical tracks moves each block with its own track", () => {
    const s = twins();
    s.tracks.reverse();
    expect(revalidate(s)).toBe(0);
    expect(s.opaque!.map(b => [b.payload, b.track])).toEqual([["AQ==", 1], ["Ag==", 0]]);
  });
  it("deleting a track invalidates its block, and the next track's block follows its track", () => {
    const s = twins();
    s.tracks.splice(0, 1);
    expect(revalidate(s)).toBe(1);
    expect(s.opaque!.map(b => [b.payload, b.valid, b.track])).toEqual([["AQ==", false, 0], ["Ag==", true, 0]]);
  });
  it("a block without a track identity (from before) still works by position", () => {
    const s = twins();
    for (const b of s.opaque!) delete b.trackId;
    expect(revalidate(s)).toBe(0);
    expect(s.opaque!.every(b => b.valid)).toBe(true);
  });
});
