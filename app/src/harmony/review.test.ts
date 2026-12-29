import { describe, expect, it } from "vitest";
import { Song, emptySong, newTrack } from "../model";
import { Analysis } from "./engine";
import { applyConfirm } from "./confirm";
import { wholeScope } from "./scope";
import { TonalProposal, proposeRegions } from "./segment";
import { ReviewItem, confidenceOf, dismiss, nextProposal, panelScale, restore, reviewList } from "./review";
import { THRESHOLDS } from "./thresholds";

const proposal = (from: number, to: number, tonic: number, scaleId: string, confidence: number, governedBy: TonalProposal["governedBy"] = null, id = `p${from}-${to}-${tonic}`): TonalProposal =>
  ({ id, from, to, best: { tonic, scaleId, confidence, reasons: [] }, alternatives: [], governedBy, conflicts: false, reasons: [] });
const analysisOf = (proposals: TonalProposal[], from = 0, to = 15): Analysis =>
  ({ revision: "r", analyzer: 1, catalog: 1, scope: { from, to, reason: "section" }, proposals, stale: false });
const analysisFor = (tonic: number, id: string, confidence = 0.8) => analysisOf([proposal(0, 7, tonic, id, confidence)]);
const sample = [proposal(8, 15, 7, "major", 0.9, null, "B"), proposal(0, 7, 0, "major", 0.85, "key", "A")];

describe("panelScale", () => {
  it("an authored scale outranks a derived one", () => {
    const c = panelScale(analysisFor(7, "major"), { tonic: 0, id: "major" });
    expect(c.source).toBe("authored");
    expect(c.decl).toEqual({ tonic: 0, id: "major" });
  });
  it("a reliable derived scale is marked as a proposal", () => {
    const c = panelScale(analysisFor(9, "minor-natural"), null);
    expect(c).toMatchObject({ source: "derived", decl: { tonic: 9, id: "minor-natural" }, confidence: 0.8 });
  });
  it("low confidence shows none", () => expect(panelScale(analysisFor(9, "minor-natural", THRESHOLDS.reliable - 0.01), null).source).toBe("none"));
  it("exactly the reliable threshold is reliable", () => expect(panelScale(analysisFor(9, "minor-natural", THRESHOLDS.reliable), null).source).toBe("derived"));
  it("no proposals shows none, never a guess", () => expect(panelScale(analysisOf([]), null)).toEqual({ source: "none" }));
  it("the region that holds the cursor bar is the one that speaks", () => {
    const a = analysisOf(sample);
    expect(panelScale(a, null, 3).decl).toEqual({ tonic: 0, id: "major" });
    expect(panelScale(a, null, 12).decl).toEqual({ tonic: 7, id: "major" });
  });
  it("a bar no region covers shows none", () => expect(panelScale(analysisOf([proposal(0, 3, 0, "major", 0.9)]), null, 9).source).toBe("none"));
  it("without a bar it uses the start of the analysed scope", () => expect(panelScale(analysisOf(sample, 8, 15), null).decl).toEqual({ tonic: 7, id: "major" }));
  it("a region edge belongs to the region", () => {
    const a = analysisOf(sample);
    expect(panelScale(a, null, 7).decl?.tonic).toBe(0);
    expect(panelScale(a, null, 8).decl?.tonic).toBe(7);
  });
});

describe("reviewList", () => {
  it("is ordered by start bar and flags governing declarations", () => {
    const l = reviewList(sample, new Set());
    expect(l.map(i => i.from)).toEqual([0, 8]);
    expect(l[0].governedBy).toBe("key");
    expect(l[1].governedBy).toBeNull();
  });
  it("names the region in Italian and counts bars from 1", () => {
    const l = reviewList([proposal(0, 7, 9, "minor-natural", 0.8), proposal(8, 8, 0, "major", 0.8)], new Set());
    expect(l[0].label).toBe("Battute 1-8: La minore naturale");
    expect(l[1].label).toBe("Battuta 9: Do maggiore");
  });
  it("grades confidence in words, not only numbers", () => {
    expect(confidenceOf(0.9)).toBe("high");
    expect(confidenceOf(0.75)).toBe("high");
    expect(confidenceOf(0.7)).toBe("medium");
    expect(confidenceOf(THRESHOLDS.reliable)).toBe("medium");
    expect(confidenceOf(THRESHOLDS.reliable - 0.01)).toBe("low");
  });
  it("ties on the start bar order by the end bar, so the list is deterministic", () => {
    const l = reviewList([proposal(0, 7, 0, "major", 0.9, null, "long"), proposal(0, 3, 0, "major", 0.9, null, "short")], new Set());
    expect(l.map(i => i.id)).toEqual(["short", "long"]);
  });
  it("does not change its input", () => {
    const fresh = [proposal(8, 15, 7, "major", 0.9), proposal(0, 7, 0, "major", 0.85)], before = JSON.stringify(fresh);
    reviewList(fresh, new Set(["A"]));
    expect(JSON.stringify(fresh)).toBe(before);
  });
});

describe("navigation", () => {
  const l = () => reviewList(sample, new Set());
  it("next and previous move through the list without wrapping", () => {
    expect(nextProposal(l(), 0, 1)?.from).toBe(8);
    expect(nextProposal(l(), 8, 1)).toBeNull();
    expect(nextProposal(l(), 8, -1)?.from).toBe(0);
    expect(nextProposal(l(), 0, -1)).toBeNull();
  });
  it("from inside a region, next goes to the following one and previous to this one's start", () => {
    expect(nextProposal(l(), 3, 1)?.from).toBe(8);
    expect(nextProposal(l(), 3, -1)?.from).toBe(0);
    expect(nextProposal(l(), 10, -1)?.from).toBe(8);
  });
  it("skips dismissed proposals", () => {
    const d = reviewList(sample, new Set(["B"]));
    expect(nextProposal(d, 0, 1)).toBeNull();
    expect(nextProposal(d, 12, -1)?.from).toBe(0);
  });
  it("an empty list has no next", () => expect(nextProposal([], 0, 1)).toBeNull());
  it("navigating a proposal never edits the song", () => {
    const song = emptySong(), before = JSON.stringify(song);
    nextProposal(l(), 0, 1);
    expect(JSON.stringify(song)).toBe(before);
  });
});

describe("dismissing", () => {
  it("dismissing hides only the unchanged proposal", () => {
    const d = dismiss(new Set(), "A");
    expect(reviewList(sample, d).find(i => i.id === "A")?.dismissed).toBe(true);
    expect(reviewList(sample, d).find(i => i.id === "B")?.dismissed).toBe(false);
    const edited = [proposal(0, 7, 0, "major", 0.85, "key", "A2"), sample[0]];
    expect(reviewList(edited, d).find(i => i.id === "A2")?.dismissed).toBe(false);
  });
  it("dismissed ones stay in the list", () => expect(reviewList(sample, new Set(["A", "B"]))).toHaveLength(2));
  it("returns a new set and leaves the old one alone", () => {
    const s = new Set<string>(), d = dismiss(s, "A");
    expect(s.size).toBe(0);
    expect(d.has("A")).toBe(true);
  });
  it("restoring brings it back and is idempotent", () => {
    const d = dismiss(new Set(), "A");
    expect(restore(d, "A").has("A")).toBe(false);
    expect(restore(new Set(), "zz").size).toBe(0);
    expect(d.has("A")).toBe(true);
  });
});

/* Un brano in due regioni vere: Do maggiore, poi Sol maggiore, con l'armatura di Do per tutto il brano. */
function keysSong(n: number): Song {
  const s = emptySong();
  while (s.bars.length < n) s.bars.push({ ts: [4, 4], key: 0 });
  s.tracks = [newTrack("keys", "Piano", n, "#000")];
  return s;
}
const beat = (...midis: number[]) => ({ d: 4 as const, notes: midis.map((m, i) => ({ s: i, f: m })) });
const arp = (s: Song, bar: number, [r, t, f]: number[]) => { s.tracks[0].bars[bar] = [[beat(r), beat(t), beat(f), beat(r + 12)]]; };
const C = 48, F = 53, G = 55, D = 50;
const IN_C = [[C, C + 4, C + 7], [F, F + 4, F + 7], [G, G + 4, G + 7], [C, C + 4, C + 7]];
const IN_G = [[G, G + 4, G + 7], [C, C + 4, C + 7], [D, D + 4, D + 7], [G, G + 4, G + 7]];
const fill = (s: Song, from: number, to: number, prog: number[][]) => { for (let b = from; b <= to; b++) arp(s, b, prog[(b - from) % prog.length]); };

describe("on a real song", () => {
  it("confirming one item does not apply the others", () => {
    const s = keysSong(16); fill(s, 0, 7, IN_C); fill(s, 8, 15, IN_G);
    const items: ReviewItem[] = reviewList(proposeRegions(s, wholeScope(s)), new Set());
    expect(items.map(i => i.from)).toEqual([0, 8]);
    const second = proposeRegions(s, wholeScope(s)).find(p => p.from === 8)!;
    const firstBars = JSON.stringify([s.bars.slice(0, 8), s.tracks[0].bars.slice(0, 8)]);
    applyConfirm(s, second, { at: 8, key: true, scale: true, respell: true });
    expect(JSON.stringify([s.bars.slice(0, 8), s.tracks[0].bars.slice(0, 8)])).toBe(firstBars);
    expect(s.bars[8].key).toBe(1);
  });
  it("a region the author already declared is reported as governed", () => {
    const s = keysSong(16); fill(s, 0, 7, IN_C); fill(s, 8, 15, IN_G);
    const l = reviewList(proposeRegions(s, wholeScope(s)), new Set());
    expect(l[0].governedBy).toBe("key");
  });
});

describe("final minors: the review item says when it disagrees with what is declared", () => {
  it("carries the conflict flag of its proposal", () => {
    const p = proposal(0, 3, 0, "major", 0.9, "key"), q = { ...proposal(4, 7, 7, "major", 0.9, "key"), conflicts: true };
    const l = reviewList([p, q], new Set());
    expect(l.map(i => i.conflicts)).toEqual([false, true]);
  });
});
