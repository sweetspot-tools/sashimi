import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { Beat, Song, ensureIds } from "../model";
import { prefs } from "../state";
import { diffSongs } from "./diff";
import { Author, RevisionLog, summarize } from "./revisions";

const bar = (f: number): Beat[][] => [[bt(4, `6/${f}`), bt(4, "5/2"), bt(4), bt(4)]];
const make = (): Song => {
  const s = songOf([Array.from({ length: 8 }, (_, i) => bar(i)), Array.from({ length: 8 }, (_, i) => bar(i))]);
  s.bars[0].section = "Verse"; s.bars[4].section = "Chorus"; s.tracks[0].name = "Guitar 1"; s.tracks[1].name = "Bass"; ensureIds(s);
  return s;
};
const clone = <T>(x: T): T => structuredClone(x);
/** il brano con il tasto della prima nota della battuta `bar` della traccia `track` cambiato */
const fret = (s: Song, bar: number, f: number, track = 0): Song => { const t = clone(s); t.tracks[track].bars[bar][0][0].notes[0].f = f; return t; };
const me: Author = { name: "Me" }, ann: Author = { name: "Ann" };

describe("RevisionLog.commit", () => {
  it("the first commit has no parent and a later one points at it", () => {
    const log = new RevisionLog(), s = make();
    const a = log.commit(s, "auto", me, 1000)!, b = log.commit(fret(s, 5, 9), "auto", me, 2000)!;
    expect(a.parent).toBeNull(); expect(b.parent).toBe(a.id); expect(a.id).not.toBe(b.id);
  });
  it("an identical state returns null, also after the state was changed and changed back", () => {
    const log = new RevisionLog(), s = make();
    log.commit(s, "auto", me, 1000);
    expect(log.commit(s, "auto", me, 2000)).toBeNull();
    expect(log.commit(clone(s), "auto", me, 3000)).toBeNull();
    expect(log.list()).toHaveLength(1);
  });
  it("going back to an earlier committed state does not make a duplicate (Review Focus 5)", () => {
    const log = new RevisionLog(), s = make();
    log.commit(s, "auto", me, 1000);
    expect(log.commit(clone(s), "auto", me, 2000)).toBeNull(); // modificato e poi annullato: lo stato è quello dell'ultima revisione
    expect(log.commit(fret(s, 1, 7), "auto", me, 3000)).not.toBeNull();
    expect(log.list()).toHaveLength(2);
  });
  it("records author, time, session length and the affected sections, tracks and bars", () => {
    const log = new RevisionLog(), s = make();
    log.commit(s, "auto", me, 1000);
    let t = fret(s, 5, 9, 0); t = fret(t, 6, 9, 0); t = fret(t, 1, 9, 1);
    const r = log.commit(t, "auto", ann, 2000, 90_000)!;
    expect(r).toMatchObject({ author: ann, at: 2000, sessionMs: 90_000, kind: "auto", song: t });
    expect(r.sections.sort()).toEqual(["Chorus", "Verse"]);
    expect(r.tracks.sort()).toEqual([0, 1]);
    expect(r.bars).toEqual([[1, 1], [5, 6]]);
  });
  it("a named commit of a state the head already holds is still made and shares the song", () => {
    const log = new RevisionLog(), s = make();
    const a = log.commit(s, "auto", me, 1000)!, n = log.commit(s, "named", me, 2000)!;
    expect(n).not.toBeNull(); expect(n.song).toBe(a.song); expect(n.kind).toBe("named");
  });
  it("a first revision describes the whole composition as its beginning", () => {
    const r = new RevisionLog().commit(make(), "auto", me, 1000)!;
    expect(r.summary).toMatch(/first version/i);
    expect(r.sections.sort()).toEqual(["Chorus", "Verse"]);
  });
});

describe("milestones", () => {
  it("rename keeps the song reference and changes only title and description", () => {
    const log = new RevisionLog(), s = make();
    const before = log.commit(s, "named", me, 1000)!, copy = { ...before };
    log.rename(before.id, "First demo", "Sent to the band");
    const after = log.list()[0];
    expect(after.song).toBe(copy.song);
    expect(after).toMatchObject({ title: "First demo", description: "Sent to the band", id: copy.id, author: me, at: 1000, kind: "named", summary: copy.summary });
  });
  it("rename and markImportant refuse an unknown revision", () => {
    const log = new RevisionLog();
    expect(() => log.rename("nope", "x")).toThrow(); expect(() => log.markImportant("nope", true)).toThrow();
  });
  it("renaming an automatic revision does not make it a milestone", () => {
    const log = new RevisionLog(), r = log.commit(make(), "auto", me, 1000)!;
    log.rename(r.id, "x");
    expect(log.list()[0].kind).toBe("auto");
  });
});

describe("list", () => {
  const three = () => {
    const log = new RevisionLog(), s = make();
    log.commit(s, "auto", me, 1_000);
    const s2 = fret(s, 1, 9, 0); log.commit(s2, "auto", ann, 2_000);
    const s3 = fret(s2, 5, 9, 1); log.commit(s3, "auto", me, 3_000);
    return log;
  };
  it("lists newest first", () => expect(three().list().map(r => r.at)).toEqual([3_000, 2_000, 1_000]));
  it("filters by author, track, section and period", () => {
    const log = three();
    expect(log.list({ author: "Ann" }).map(r => r.at)).toEqual([2_000]);
    expect(log.list({ track: 1 }).map(r => r.at)).toEqual([3_000, 1_000]); // la prima versione tocca ogni traccia
    expect(log.list({ section: "Verse" }).map(r => r.at)).toEqual([2_000, 1_000]);
    expect(log.list({ from: 1_500, to: 2_500 }).map(r => r.at)).toEqual([2_000]);
    expect(log.list({ author: "Me", section: "Chorus" }).map(r => r.at)).toEqual([3_000, 1_000]);
  });
});

describe("prune", () => {
  /** revisioni automatiche una dopo l'altra, la più vecchia per prima */
  const chain = (n: number) => {
    const log = new RevisionLog(); let s = make();
    log.commit(s, "auto", me, 1);
    for (let i = 2; i <= n; i++) { s = fret(s, i % 8, 10 + i); log.commit(s, "auto", me, i); }
    return log;
  };
  it("keeps the head and the newest preceding ones and drops the rest, oldest first", () => {
    const log = chain(8), ids = log.list().map(r => r.id);
    const gone = log.prune(4, () => false);
    expect(gone).toEqual([ids[7], ids[6], ids[5]]);
    expect(log.list().map(r => r.at)).toEqual([8, 7, 6, 5, 4]);
  });
  it("never removes a named or important revision, or one marked pinned", () => {
    const log = new RevisionLog(); let s = make();
    log.commit(s, "named", me, 1);
    s = fret(s, 1, 9); const imp = log.commit(s, "auto", me, 2)!; log.markImportant(imp.id, true);
    s = fret(s, 2, 9); const pin = log.commit(s, "auto", me, 3)!;
    for (let i = 4; i <= 9; i++) { s = fret(s, i % 8, 20 + i); log.commit(s, "auto", me, i); }
    const gone = log.prune(2, r => r.id === pin.id);
    const left = log.list().map(r => r.at);
    expect(left).toContain(1); expect(left).toContain(2); expect(left).toContain(3);
    expect(gone).not.toContain(imp.id); expect(gone).not.toContain(pin.id);
    expect(left).toEqual([9, 8, 7, 3, 2, 1]);
  });
  it("with a remote it never removes an unpushed revision, and the window counts only synchronized ones", () => {
    const log = chain(7), all = log.list().slice().reverse();
    log.markSynced(all[1].id); log.markSynced(all[2].id); log.markSynced(all[4].id);
    const gone = log.prune(2, () => false, true);
    // unpushed (1, 4, 6) and the head (7) stay; of the synchronized 2, 3, 5 the newest two (5, 3) stay
    expect(log.list().map(r => r.at).sort((a, b) => a - b)).toEqual([1, 3, 4, 5, 6, 7]);
    expect(gone).toEqual([all[1].id]);
  });
  it("relinks the parent of what is left so the chain stays whole", () => {
    const log = chain(6); log.prune(2, () => false);
    const list = log.list();
    expect(list.map(r => r.at)).toEqual([6, 5, 4]);
    expect(list[2].parent).toBeNull();
    expect(list[0].parent).toBe(list[1].id);
  });
  it("a pruned log can still tell that its head state was committed", () => {
    const log = chain(6), head = log.list()[0].song; log.prune(1, () => false);
    expect(log.commit(head, "auto", me, 99)).toBeNull();
  });
});

describe("prune mirrors the stored-history window of plan 003 (crates/formats/tests/history.rs)", () => {
  const eight = (synced: (i: number) => boolean) => {
    const log = new RevisionLog(); let s = make();
    for (let i = 1; i <= 8; i++) { if (i > 1) s = fret(s, i % 8, 10 + i); const r = log.commit(s, "auto", me, i)!; if (synced(i)) log.markSynced(r.id); }
    return log;
  };
  const left = (log: RevisionLog) => log.list().map(r => r.at).sort((a, b) => a - b);
  it("keeps the current state plus four preceding synchronized revisions", () => {
    const log = eight(() => true); log.prune(4, () => false, true);
    expect(left(log)).toEqual([4, 5, 6, 7, 8]);
  });
  it("a window of one keeps two", () => { const log = eight(() => true); log.prune(1, () => false, true); expect(left(log)).toEqual([7, 8]); });
  it("unpushed revisions do not use up the window", () => {
    const log = eight(i => i <= 6); log.prune(4, () => false, true);
    expect(left(log)).toEqual([3, 4, 5, 6, 7, 8]);
  });
  it("without a remote the window counts by recency", () => {
    const log = eight(() => false); log.prune(4, () => false, false);
    expect(left(log)).toEqual([4, 5, 6, 7, 8]);
  });
});

describe("safety revision", () => {
  it("guard commits a safety revision before the operation runs", () => {
    const log = new RevisionLog(), s = make(), seen: string[] = [];
    log.commit(s, "auto", me, 1);
    const current = fret(s, 2, 9);
    const out = log.guard(current, me, 2, () => { seen.push(log.list()[0].kind); return "done"; });
    expect(out).toBe("done"); expect(seen).toEqual(["safety"]);
  });
  it("guard still runs the operation when the state is already the head", () => {
    const log = new RevisionLog(), s = make();
    log.commit(s, "auto", me, 1);
    expect(log.guard(s, me, 2, () => "ran")).toBe("ran");
    expect(log.list()).toHaveLength(1);
  });
  it("an operation that throws leaves the safety revision in place and rethrows", () => {
    const log = new RevisionLog(), s = make();
    log.commit(s, "auto", me, 1);
    expect(() => log.guard(fret(s, 2, 9), me, 2, () => { throw new Error("no"); })).toThrow("no");
    expect(log.list()[0].kind).toBe("safety");
  });
});

describe("summarize: the order of the tracks", () => {
  it("says a track was moved", () => {
    const a = songOf([[bar(0)], [bar(1)], [bar(2)]]); ensureIds(a);
    const b = { ...structuredClone(a), tracks: [a.tracks[2], a.tracks[0], a.tracks[1]].map(t => structuredClone(t)) };
    expect(summarize(diffSongs(a, b), b)).toMatch(/track moved/);
  });
});

describe("summarize", () => {
  it("names the section, the track and the bars of a one-fret edit in English", () => {
    const a = make(), b = fret(a, 5, 9);
    const text = summarize(diffSongs(a, b), b);
    expect(text).toBe("1 note changed in Chorus, Guitar 1, bar 6");
  });
  it("counts what happened and joins distinct places", () => {
    const a = make(); let b = fret(a, 1, 9); b = fret(b, 2, 9); b = fret(b, 6, 9, 1);
    b.bars[3].tempo = 90;
    const text = summarize(diffSongs(a, b), b);
    expect(text).toMatch(/3 notes changed/); expect(text).toMatch(/1 bar setting changed/);
    expect(text).toMatch(/Verse/); expect(text).toMatch(/Chorus/); expect(text).toMatch(/Guitar 1/); expect(text).toMatch(/Bass/);
    expect(text).toMatch(/bars 2-4, 7/);
  });
  it("says so when nothing changed and still reads without a song", () => {
    expect(summarize([])).toBe("No changes");
    const a = make(), b = fret(a, 5, 9);
    expect(summarize(diffSongs(a, b))).toMatch(/1 note changed in Chorus, track 1, bar 6/);
  });
  it("reports inserted bars and a renamed title", () => {
    const a = make(), b = clone(a); b.title = "New title";
    b.bars.push({ ...clone(b.bars[0]), id: "nb", section: undefined }); b.tracks.forEach(t => t.bars.push([[]]));
    const text = summarize(diffSongs(a, b), b);
    expect(text).toMatch(/1 bar added/); expect(text).toMatch(/title changed/i);
  });
});

describe("author preference", () => {
  it("defaults to a plain name", () => expect(prefs.author.name).toBe("Me"));
});

describe("RevisionLog.restore", () => {
  const built = () => {
    const log = new RevisionLog(), s = make();
    log.commit(s, "auto", me, 1000);
    log.commit(fret(s, 5, 9), "auto", ann, 2000, 4500);
    const r = log.commit(fret(s, 5, 9, 1), "named", me, 3000)!;
    log.rename(r.id, "Before the gig", "Final take"); log.markImportant(r.id, true); log.markSynced(r.id);
    return log;
  };
  const items = (log: RevisionLog) => log.list().reverse().map(r => ({ id: r.id, author: r.author, at: r.at, kind: r.kind, song: r.song, sessionMs: r.sessionMs, title: r.title, description: r.description, important: r.important, synced: r.synced, offlinePinned: r.offlinePinned }));

  it("rebuilds the same revisions as the commits that made them: parents, places and summaries", () => {
    const a = built(), b = new RevisionLog();
    b.restore(items(a));
    expect(b.list()).toEqual(a.list());
  });
  it("keeps names, descriptions, flags and the session length", () => {
    const b = new RevisionLog();
    b.restore([{ ...items(built())[0], offlinePinned: true, sessionMs: 77 }]);
    const r = b.list()[0];
    expect(r.offlinePinned).toBe(true); expect(r.sessionMs).toBe(77); expect(r.parent).toBeNull(); expect(r.summary).toBe("First version");
  });
  it("a named revision on an unchanged state is restored sharing the picture of the one before it", () => {
    const log = new RevisionLog(), s = make();
    log.commit(s, "auto", me, 1000);
    log.commit(s, "named", me, 2000);
    const b = new RevisionLog();
    b.restore(items(log));
    const [top, first] = b.list();
    expect(top.summary).toBe("Same as the previous version"); expect(top.song).toBe(first.song); expect(top.parent).toBe(first.id);
  });
  it("a log that already has revisions is not overwritten", () => {
    const a = built();
    expect(() => a.restore(items(built()))).toThrow(/non è vuota/);
    expect(a.list()).toHaveLength(3);
  });
  it("commits go on after the restored ones", () => {
    const a = built(), b = new RevisionLog();
    b.restore(items(a));
    const next = b.commit(fret(make(), 2, 3), "auto", me, 4000)!;
    expect(next.parent).toBe(a.list()[0].id);
  });
});

describe("RevisionLog.drop", () => {
  const three = () => {
    const log = new RevisionLog(), s = make();
    const a = log.commit(s, "auto", me, 1000)!, b = log.commit(fret(s, 1, 2), "auto", me, 2000)!, c = log.commit(fret(s, 2, 3), "auto", me, 3000)!;
    return { log, a, b, c };
  };
  it("removes the named revisions and hands the parent to the nearest one that stays", () => {
    const { log, a, b, c } = three();
    log.drop([b.id]);
    expect(log.list().map(r => r.id)).toEqual([c.id, a.id]);
    expect(log.list()[0].parent).toBe(a.id);
  });
  it("never removes the head, and ignores ids it does not know", () => {
    const { log, c } = three();
    log.drop([c.id, "nope"]);
    expect(log.list()).toHaveLength(3);
  });
});
