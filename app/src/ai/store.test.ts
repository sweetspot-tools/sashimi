import { beforeEach, describe, expect, it, vi } from "vitest";
const invoke = vi.fn(), tauri = { on: false };
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a), isTauri: () => tauri.on }));
import { emptySong, newTrack } from "../model";
import { addMessage, addRevision, newConversation, Conversation } from "./conversation";
import { buildPreview } from "./preview";
import { associate, changeStore, confirmAssociation, emptyStore, identityOf, loadStore, MAX_CONVERSATIONS, parseStore, redact, remember, sanitize, saveStore, Identity, Store } from "./store";

const song = () => { const s = emptySong(); s.tracks = [newTrack("electric", "G", 8, "#000")]; return s; };
const convo = (text = "ciao"): Conversation => {
  let c = newConversation(song());
  c = addMessage(c, { role: "user", text, request: { mode: "arrange", instruction: text, destination: "locale", scope: { time: "section", read: { from: 0, to: 3 }, tracks: [0] }, target: { range: { from: 0, to: 3 }, tracks: [0] } } });
  return addRevision(c, buildPreview(song(), { name: "Idea", ops: [] }, { T1: 0 }, "Idea"));
};
const ext = (fingerprint: string, name = "brano.gp", format = "gp5"): Identity => ({ kind: "external", fingerprint, name, format });
let mem: Record<string, string>;
beforeEach(() => {
  mem = {}; invoke.mockReset(); tauri.on = false;
  vi.stubGlobal("localStorage", { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; }, removeItem: (k: string) => { delete mem[k]; } });
});

describe("association", () => {
  it("moved native song keeps its history", () => {
    const s = remember(emptyStore(), { kind: "native", id: "n1" }, [convo()]);
    const r = associate(s, { kind: "native", id: "n1" });
    expect(r.status).toBe("found");
    expect(associate(s, { kind: "native", id: "n2" })).toEqual({ status: "none" });
  });
  it("an external file is found by its fingerprint wherever it is", () => {
    const s = remember(emptyStore(), ext("f1", "a.gp"), [convo()]);
    expect(associate(s, ext("f1", "altro-nome.gp", "gp5")).status).toBe("found");
  });
  it("ambiguous external match asks", () => {
    let s = remember(emptyStore(), ext("f1"), [convo("uno")]);
    s = remember(s, ext("f2"), [convo("due")]);
    const r = associate(s, ext("f3"));
    expect(r).toEqual({ status: "ambiguous", candidates: ["f1", "f2"] });
    expect(s.external.map(e => e.fingerprint)).toEqual(["f1", "f2"]);
  });
  it("a single look-alike still asks: the file may be another one", () => {
    const s = remember(emptyStore(), ext("f1"), [convo()]);
    expect(associate(s, ext("f9"))).toEqual({ status: "ambiguous", candidates: ["f1"] });
  });
  it("a different name or format is no candidate", () => {
    const s = remember(emptyStore(), ext("f1"), [convo()]);
    expect(associate(s, ext("f9", "altro.gp"))).toEqual({ status: "none" });
    expect(associate(s, ext("f9", "brano.gp", "gpx"))).toEqual({ status: "none" });
  });
  it("confirmed association attaches history", () => {
    let s = remember(emptyStore(), ext("f1"), [convo()]);
    s = remember(s, ext("f2"), [convo("due")]);
    const id = ext("f3");
    const s2 = confirmAssociation(s, id, "f2");
    const r = associate(s2, id);
    expect(r.status).toBe("found");
    expect((r as { conversations: Conversation[] }).conversations[0].messages[0].text).toBe("due");
    expect(associate(s2, ext("f2")).status).toBe("ambiguous");
    expect(associate(s2, ext("f1")).status).toBe("found");
    expect(s.external.map(e => e.fingerprint)).toEqual(["f1", "f2"]);
  });
  it("confirming a history that is gone, or onto a file that has its own, is refused", () => {
    const s = remember(remember(emptyStore(), ext("f1"), [convo()]), ext("f2"), [convo()]);
    expect(() => confirmAssociation(s, ext("f3"), "zz")).toThrow(/non esiste/);
    expect(() => confirmAssociation(s, ext("f2"), "f1")).toThrow(/già/);
  });
  it("confirming the file's own history changes nothing", () => {
    const s = remember(emptyStore(), ext("f1"), [convo()]);
    expect(confirmAssociation(s, ext("f1"), "f1")).toEqual(s);
  });
  it("native identity needs no confirmation", () => {
    const s = remember(emptyStore(), { kind: "native", id: "n" }, [convo()]);
    expect(confirmAssociation(s, { kind: "native", id: "n" }, "x")).toBe(s);
  });
  it("identity comes from the file: native when it has one, external otherwise, none when unsaved", () => {
    expect(identityOf(null)).toBeNull();
    expect(identityOf({ name: "a.gp", format: "gp5", source: { identity: "n9", fingerprint: "f" } })).toEqual({ kind: "native", id: "n9" });
    expect(identityOf({ name: "a.gp", format: "gp5", source: { identity: null, fingerprint: "f" } })).toEqual(ext("f", "a.gp", "gp5"));
    expect(identityOf({ name: "a.gp", format: "gp5", source: null })).toEqual(ext("", "a.gp", "gp5"));
  });
});

describe("what is stored", () => {
  it("stored conversation never contains credentials", () => {
    const c = convo("usa la chiave sk-ant-api03-ABCDEFGH12345678 per favore");
    c.messages.push({ id: "r", role: "assistant", text: "Authorization: Bearer abcdef1234567890XYZ e api_key=AbCdEf123456" });
    c.previews[0].name = "Idea sk-live-ABCDEFGH1234"; c.previews[0].candidate.name = "Idea sk-live-ZYXWVUTS9876";
    c.previews[0].candidate.explanation = "token: ghp_abcdefghijklmnopqrstuvwxyz0123";
    const s = remember(emptyStore(), { kind: "native", id: "n1" }, [c]);
    const text = JSON.stringify(s);
    for (const secret of ["sk-ant-api03-ABCDEFGH12345678", "sk-live-ABCDEFGH1234", "sk-live-ZYXWVUTS9876", "abcdef1234567890XYZ", "AbCdEf123456", "ghp_abcdefghijklmnopqrstuvwxyz0123"]) expect(text).not.toContain(secret);
    expect(text).toContain("[nascosto]");
    expect(s.native.n1[0].messages[0].request!.instruction).not.toContain("sk-");
  });
  it("the store has no place for a credential", () => {
    const keys = (o: unknown): string[] => (o && typeof o === "object" ? Object.entries(o).flatMap(([k, v]) => [k, ...keys(v)]) : []);
    const s = remember(remember(emptyStore(), { kind: "native", id: "n" }, [convo()]), ext("f"), [convo()]);
    const names = keys({ ...s, native: { n: s.native.n }, external: s.external }).filter(k => !/^\d+$/.test(k));
    expect(names.filter(k => /api[_-]?key|secret|token|password|credential|auth|bearer/i.test(k))).toEqual([]);
    expect(Object.keys(s).sort()).toEqual(["external", "native", "version"]);
  });
  it("sanitize leaves ordinary text and the base song alone, and does not change its input", () => {
    const c = convo("Rendi il basso più semplice, il token di battuta 3 è sbagliato"), before = JSON.stringify(c);
    const o = sanitize(c);
    expect(JSON.stringify(c)).toBe(before);
    expect(o.messages[0].text).toBe(c.messages[0].text);
    expect(o.previews[0].base).toEqual(c.previews[0].base);
    expect(redact("chiave xai-abcdefghijklmnopqrst1234")).toBe("chiave [nascosto]");
    expect(redact("AIzaSyA1234567890abcdefghijk")).toBe("[nascosto]");
    expect(redact("sk-abc")).toBe("sk-abc");
    expect(redact("Bearer short")).toBe("Bearer short");
  });
  it("preview base survives edits", () => {
    const c = convo(), back = JSON.parse(JSON.stringify(c)) as Conversation;
    expect(back.previews[0].base).toEqual(c.previews[0].base);
    const s = JSON.parse(JSON.stringify(remember(emptyStore(), { kind: "native", id: "n" }, [c]))) as Store;
    expect(s.native.n[0].previews[0].base).toEqual(c.previews[0].base);
    expect(s.native.n[0].previews[0].revises).toBeUndefined();
  });
  it("keeps the latest conversations when there are too many", () => {
    const many = Array.from({ length: MAX_CONVERSATIONS + 3 }, (_, i) => convo(`n${i}`));
    const s = remember(emptyStore(), { kind: "native", id: "n" }, many);
    expect(s.native.n).toHaveLength(MAX_CONVERSATIONS);
    expect(s.native.n[0].messages[0].text).toBe("n3");
  });
  it("remembering nothing forgets the song and does not touch the others", () => {
    let s = remember(remember(emptyStore(), { kind: "native", id: "a" }, [convo()]), { kind: "native", id: "b" }, [convo()]);
    s = remember(s, { kind: "native", id: "a" }, []);
    expect(Object.keys(s.native)).toEqual(["b"]);
    s = remember(remember(s, ext("f"), [convo()]), ext("f"), []);
    expect(s.external).toEqual([]);
  });
  it("remember does not change the store it receives", () => {
    const s = emptyStore(), before = JSON.stringify(s);
    remember(s, ext("f"), [convo()]);
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe("reading and writing", () => {
  it("round trips through local storage outside Tauri", async () => {
    const s = remember(emptyStore(), { kind: "native", id: "n" }, [convo()]);
    await saveStore(s);
    expect(await loadStore()).toEqual(s);
    expect(invoke).not.toHaveBeenCalled();
  });
  it("uses the app data file inside Tauri", async () => {
    tauri.on = true;
    invoke.mockResolvedValueOnce(null);
    expect(await loadStore()).toEqual(emptyStore());
    expect(invoke).toHaveBeenCalledWith("assist_load");
    await saveStore(emptyStore());
    expect(invoke).toHaveBeenLastCalledWith("assist_save", { text: JSON.stringify(emptyStore()) });
  });
  it("changeStore reads before writing, so another window's history survives", async () => {
    await saveStore(remember(emptyStore(), { kind: "native", id: "a" }, [convo("a")]));
    mem["sashimi.assist"] = JSON.stringify(remember(parseStore(mem["sashimi.assist"]), { kind: "native", id: "b" }, [convo("b")]));
    const next = await changeStore(s => remember(s, { kind: "native", id: "c" }, [convo("c")]));
    expect(Object.keys(next.native).sort()).toEqual(["a", "b", "c"]);
    expect(Object.keys(parseStore(mem["sashimi.assist"]).native).sort()).toEqual(["a", "b", "c"]);
  });
  it("a file that cannot be read is not overwritten", async () => {
    mem["sashimi.assist"] = "{non json";
    await expect(changeStore(s => s)).rejects.toThrow(/non lo modifico/);
    expect(mem["sashimi.assist"]).toBe("{non json");
    for (const text of ['{"version":2,"native":{},"external":[]}', '{"version":1,"native":[],"external":[]}', '{"version":1,"native":{"a":3},"external":[]}', '{"version":1,"native":{},"external":[{"fingerprint":1,"conversations":[]}]}']) expect(() => parseStore(text)).toThrow();
  });
  it("nothing stored reads as an empty store", () => {
    expect(parseStore(null)).toEqual(emptyStore());
    expect(parseStore("")).toEqual(emptyStore());
  });
});

describe("one place for each unsaved song, and a bounded history", () => {
  it("unsaved songs have their own session key", async () => {
    const { sessionKey } = await import("./store");
    expect(sessionKey(null, "t1")).not.toBe(sessionKey(null, "t2"));
    expect(sessionKey({ kind: "native", id: "x" }, "t1")).toBe(sessionKey({ kind: "native", id: "x" }, "t2"));
  });
  it("only the latest previews are kept, and nothing points at one that was dropped", async () => {
    const { MAX_PREVIEWS } = await import("./store");
    const c = newConversation(emptySong());
    const mk = (i: number, revises?: string) => ({ id: `p${i}`, name: `P${i}`, base: emptySong(), refs: {}, candidate: { name: "x", ops: [] }, changes: [], ...(revises ? { revises } : {}) });
    c.previews = Array.from({ length: MAX_PREVIEWS + 3 }, (_, i) => mk(i, i === MAX_PREVIEWS ? "p0" : undefined));
    c.messages = [{ role: "assistant", text: "a", preview: "p0" }, { role: "assistant", text: "b", preview: `p${MAX_PREVIEWS + 2}` }] as never;
    c.auditioning = "p1";
    const s = sanitize(c);
    expect(s.previews).toHaveLength(MAX_PREVIEWS);
    expect(s.previews[0].id).toBe("p3");
    expect(s.previews.find(p => p.id === `p${MAX_PREVIEWS}`)!.revises).toBeUndefined();
    expect(s.messages[0].preview).toBeUndefined();
    expect(s.messages[1].preview).toBe(`p${MAX_PREVIEWS + 2}`);
    expect(s.auditioning).toBeNull();
    expect(c.previews).toHaveLength(MAX_PREVIEWS + 3);
  });
});
