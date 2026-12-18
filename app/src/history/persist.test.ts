import { describe, expect, it } from "vitest";
import { bt, songOf } from "../fixtures";
import { ensureIds } from "../model";
import { serializeScore } from "../score";
import { Exported, droppedBy, incomingOf, storedOf } from "./persist";
import { RevisionLog } from "./revisions";

const made = new Map<number, ReturnType<typeof songOf>>();
/** the same picture every time for the same number, with ids made once */
const song = (f: number) => { let s = made.get(f); if (!s) { s = songOf([[[[bt(4, `6/${f}`), bt(4), bt(4), bt(4)]]]]); ensureIds(s); made.set(f, s); } return s; };
const built = () => {
  const log = new RevisionLog();
  log.commit(song(1), "auto", { name: "Ada" }, 1000);
  log.commit(song(2), "auto", { name: "Bea", email: "bea@example.org" }, 2000, 4500);
  const n = log.commit(song(3), "named", { name: "Ada" }, 3000)!;
  log.rename(n.id, "Before the gig", "Final take"); log.markImportant(n.id, true);
  return log;
};

describe("incomingOf", () => {
  it("lists the revisions oldest first with what the file keeps of each", () => {
    const log = built(), ids = log.list().reverse().map(r => r.id);
    const got = incomingOf(log);
    expect(got.map(g => g.id)).toEqual(ids);
    expect(got[0]).toEqual({ id: ids[0], kind: "automatic", name: null, description: null, important: false, offlinePinned: false, sessionMs: null, email: null, author: "Ada", at: 1000, state: serializeScore(song(1)) });
    expect(got[1]).toMatchObject({ kind: "automatic", author: "Bea", email: "bea@example.org", sessionMs: 4500, at: 2000 });
    expect(got[2]).toMatchObject({ kind: "named", name: "Before the gig", description: "Final take", important: true });
    expect(got[2].state).toBe(serializeScore(song(3)));
  });
  it("carries safety and recovered kinds and the offline pin", () => {
    const log = new RevisionLog();
    log.commit(song(1), "auto", { name: "Ada" }, 1);
    log.commit(song(2), "safety", { name: "Ada" }, 2);
    log.commit(song(3), "recovered", { name: "Ada" }, 3);
    expect(incomingOf(log).map(g => g.kind)).toEqual(["automatic", "safety", "recovered"]);
  });
  it("leaves out technical revisions: the file keeps those through its own technical records", () => {
    const log = new RevisionLog();
    log.commit(song(1), "auto", { name: "Ada" }, 1);
    log.commit(song(2), "technical", { name: "Ada" }, 2);
    expect(incomingOf(log)).toHaveLength(1);
  });
  it("carries the offline pin", () => {
    const log = new RevisionLog();
    log.restore([{ id: "a", author: { name: "Ada" }, at: 1, kind: "auto", song: song(1), offlinePinned: true }]);
    expect(incomingOf(log)[0].offlinePinned).toBe(true);
  });
  it("an empty log gives nothing", () => { expect(incomingOf(new RevisionLog())).toEqual([]); });
});

describe("storedOf", () => {
  const exported = (over: Partial<Exported> = {}): Exported => ({
    id: "git1", kind: "automatic", stateHash: "h", synced: false, offlinePinned: false, local: true, name: null, category: "musical", author: "Ada", at: 1000,
    technical: null, description: null, important: false, sessionMs: null, email: null, appId: "app-1", state: serializeScore(song(1)), ...over,
  });
  it("gives back the application id when the file has one, the git id when it has not", () => {
    const got = storedOf([exported(), exported({ id: "git2", appId: null, state: serializeScore(song(2)) })]);
    expect(got.map(g => g.id)).toEqual(["app-1", "git2"]);
  });
  it("reads kinds, names, flags, author and time", () => {
    const [r] = storedOf([exported({ kind: "named", name: "Gig", description: "d", important: true, offlinePinned: true, synced: true, sessionMs: 9, email: "a@b.c", author: "Bea", at: 55 })]);
    expect(r).toMatchObject({ kind: "named", title: "Gig", description: "d", important: true, offlinePinned: true, synced: true, sessionMs: 9, author: { name: "Bea", email: "a@b.c" }, at: 55 });
    expect(r.song).toEqual(song(1));
  });
  it("maps the other kind names back", () => {
    expect(storedOf([exported({ kind: "safety" }), exported({ kind: "recovered", appId: "app-2" })]).map(r => r.kind)).toEqual(["safety", "recovered"]);
  });
  it("an author without e-mail has none, and null labels are absent", () => {
    const [r] = storedOf([exported()]);
    expect(r.author).toEqual({ name: "Ada" });
    expect("title" in r).toBe(false); expect("description" in r).toBe(false); expect("sessionMs" in r).toBe(false);
  });
  it("skips revisions whose content lives only on the remote, and the technical ones", () => {
    const got = storedOf([exported({ state: null, local: false }), exported({ appId: "app-3", category: "technical", kind: "technical" }), exported({ appId: "app-2", state: serializeScore(song(2)) })]);
    expect(got.map(g => g.id)).toEqual(["app-2"]);
  });
  it("a state that does not read stops the whole history with a plain message", () => {
    expect(() => storedOf([exported({ state: "{" })])).toThrow(/cronologia/);
  });
});

describe("what goes to the file comes back the same", () => {
  it("restoring what the file would give back rebuilds the log", () => {
    const a = built();
    const out: Exported[] = incomingOf(a).map((g, i) => ({
      id: `git${i}`, kind: g.kind, stateHash: "", synced: false, offlinePinned: g.offlinePinned, local: true, name: g.name, category: "musical", author: g.author, at: g.at,
      technical: null, description: g.description, important: g.important, sessionMs: g.sessionMs, email: g.email, appId: g.id, state: g.state,
    }));
    const b = new RevisionLog();
    b.restore(storedOf(out));
    expect(b.list()).toEqual(a.list());
  });
});

describe("droppedBy", () => {
  it("names the revisions the file answered null for", () => { expect(droppedBy(["a", "b", "c"], ["g1", null, "g3"])).toEqual(["b"]); });
  it("an answer shorter than what was sent drops nothing it was not told about", () => { expect(droppedBy(["a", "b", "c"], [null])).toEqual(["a"]); });
});
