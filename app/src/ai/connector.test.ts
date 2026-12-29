import { beforeEach, describe, expect, it, vi } from "vitest";
const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a), isTauri: () => true }));
import { emptySong, newTrack } from "../model";
import { ConnectorConfig, deleteSecret, destinationOf, hasSecret, send, setSecret, toProviderRequest } from "./connector";
import { composeRequest } from "./context";
import { Extra, ProfileBlock } from "./modes";
import { NoteBlock } from "./notes";
import { initialTarget, defaultScope } from "./scope";

const song = () => { const s = emptySong(); s.tracks = [newTrack("electric", "Chitarra", 8, "#000")]; s.bars.length = 4; s.tracks[0].bars.length = 4; s.bars[0].section = "Intro"; return s; };
const local: ConnectorConfig = { id: "main", kind: "local", label: "Modello locale", baseUrl: "http://localhost:11434", model: "m" };
const cloud: ConnectorConfig = { id: "cloud", kind: "anthropic", label: "Anthropic", model: "claude-test" };
const notes: NoteBlock[] = [
  { source: "song", label: "Nota del brano", text: "Suono secco", included: true },
  { source: "project", label: "Nota del progetto", text: "SEGRETO DI PROGETTO", included: false },
];
const profile: ProfileBlock = { genres: ["rock"], artists: [{ name: "Queen", why: "cori" }], notes: "niente assoli" };
function request(o: { extra?: Extra[]; reused?: string[]; withProfile?: boolean } = {}) {
  const s = song(), pos = { bar: 1, anchor: null, section: { from: 0, to: 3 } };
  const scope = defaultScope(s, pos, [0]), target = initialTarget(scope, pos);
  return composeRequest({ song: s, mode: "arrange", preset: { name: "Basso semplice", mode: "arrange", instructions: "Poche note" }, instruction: " Aggiungi un basso ", scope, target, notes, extra: o.extra ?? [], profile: o.withProfile === false ? undefined : profile, reused: o.reused });
}
beforeEach(() => { invoke.mockReset(); vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} }); });

describe("toProviderRequest", () => {
  it("omits unapproved context and excluded notes", () => {
    const ev = { range: { from: 0, to: 3 }, tracks: [0], authored: ["Am"], inferred: ["tonalità La minore"] };
    const extra: Extra[] = [{ id: "e1", label: "Armonia", evidence: ev, approved: true }, { id: "e2", label: "Altro", evidence: { ...ev, authored: ["SCARTATO"], inferred: [] }, approved: false }];
    const text = JSON.stringify(toProviderRequest(request({ extra })));
    expect(text).toContain("Suono secco");
    expect(text).not.toContain("SEGRETO DI PROGETTO");
    expect(text).toContain("Am");
    expect(text).not.toContain("SCARTATO");
  });
  it("shapes the fields the backend expects", () => {
    const p = toProviderRequest(request({ reused: ["prima domanda", "prima risposta"] })) as Record<string, unknown>;
    expect(Object.keys(p).sort()).toEqual(["context", "contract", "instruction", "mode", "notes", "preset", "profile"]);
    expect(p.mode).toBe("arrange");
    expect(p.instruction).toBe("Aggiungi un basso");
    expect(p.preset).toBe("Basso semplice\nPoche note");
    expect(p.notes).toEqual(["Nota del brano\nSuono secco"]);
    expect(p.profile).toBe("Genres: rock\nArtist references: Queen (cori)\nNotes: niente assoli");
    expect((p.context as { earlier: string[] }).earlier).toEqual(["prima domanda", "prima risposta"]);
    expect(typeof p.contract).toBe("string");
  });
  it("sends no profile and no earlier turns unless there are some", () => {
    const p = toProviderRequest(request({ withProfile: false })) as Record<string, unknown>;
    expect(p.profile).toBeNull();
    expect(p.preset).toBeDefined();
    expect("earlier" in (p.context as object)).toBe(false);
  });
  it("has no field that could carry a credential", () => {
    const text = JSON.stringify(toProviderRequest(request()));
    expect(text).not.toMatch(/api[_-]?key|authorization|secret"|bearer/i);
  });
  it("does not change the request it is given", () => {
    const r = request({ reused: ["x"] }), before = JSON.stringify(r);
    toProviderRequest(r);
    expect(JSON.stringify(r)).toBe(before);
  });
  it("a request without a preset has a null preset", () => {
    const r = request(); delete r.preset;
    expect((toProviderRequest(r) as { preset: unknown }).preset).toBeNull();
  });
});

describe("destination", () => {
  it("destination reports host and locality", () => {
    expect(destinationOf(local)).toEqual({ id: "main", label: "Modello locale", host: "localhost:11434", local: true });
    expect(destinationOf({ ...local, baseUrl: "http://127.0.0.1:8080/v1" })).toMatchObject({ host: "127.0.0.1:8080", local: true });
    expect(destinationOf({ ...local, baseUrl: "http://[::1]:8080" })).toMatchObject({ local: true });
    expect(destinationOf({ ...local, baseUrl: "https://api.example.com/v1" })).toEqual({ id: "main", label: "Modello locale", host: "api.example.com", local: false });
    expect(destinationOf({ ...local, baseUrl: "http://192.168.1.20:11434" })).toMatchObject({ local: false });
    expect(destinationOf({ ...local, baseUrl: "http://localhost.evil.com" })).toMatchObject({ local: false });
    expect(destinationOf({ ...local, baseUrl: "http://10.127.0.1:80" })).toMatchObject({ local: false });
  });
  it("the cloud connector names its provider host", () => {
    expect(destinationOf(cloud)).toEqual({ id: "cloud", label: "Anthropic", host: "api.anthropic.com", local: false });
  });
  it("an address with credentials shows only the host, and an invalid one is flagged", () => {
    expect(destinationOf({ ...local, baseUrl: "https://user:pw@api.example.com" }).host).toBe("api.example.com");
    expect(destinationOf({ ...local, baseUrl: "non è un indirizzo" })).toMatchObject({ host: "indirizzo non valido", local: false });
    expect(destinationOf({ ...local, baseUrl: undefined })).toMatchObject({ host: "indirizzo non valido" });
  });
});

describe("send", () => {
  it("send rejects when no destination was confirmed", async () => {
    await expect(send(local, request(), "")).rejects.toThrow(/destinazione/i);
    await expect(send(local, request(), "cloud")).rejects.toThrow(/destinazione/i);
    expect(invoke).not.toHaveBeenCalled();
  });
  it("sends the confirmed request once and returns what the backend returned", async () => {
    invoke.mockResolvedValueOnce({ candidates: [{ name: "x", ops: [] }], explanation: "ok" });
    const r = request(), out = await send(local, r, "main");
    expect(out).toEqual({ candidates: [{ name: "x", ops: [] }], explanation: "ok" });
    expect(invoke).toHaveBeenCalledTimes(1);
    const [cmd, args] = invoke.mock.calls[0];
    expect(cmd).toBe("assist_send");
    expect(args.config).toEqual({ id: "main", kind: "local", baseUrl: "http://localhost:11434", model: "m" });
    expect(args.request).toEqual(toProviderRequest(r));
  });
  it("a reply without an explanation has none", async () => {
    invoke.mockResolvedValueOnce({ candidates: [], explanation: null });
    expect("explanation" in (await send(local, request(), "main"))).toBe(false);
  });
  it("provider unavailable leaves editing untouched", async () => {
    invoke.mockRejectedValueOnce("Connessione non riuscita: rifiutata");
    const s = song(), before = JSON.stringify(s);
    const r = composeRequest({ song: s, mode: "arrange", instruction: "x", scope: { time: "section", read: { from: 0, to: 3 }, tracks: [0] }, target: { range: { from: 0, to: 3 }, tracks: [0] }, notes: [], extra: [] });
    await expect(send(local, r, "main")).rejects.toThrow("Connessione non riuscita: rifiutata");
    await expect(send(local, r, "main")).rejects.toBeInstanceOf(Error);
    expect(JSON.stringify(s)).toBe(before);
  });
  it("a reply that is not an object is refused", async () => {
    for (const bad of [null, 3, "x", []]) { invoke.mockResolvedValueOnce(bad); await expect(send(local, request(), "main")).rejects.toThrow(/risposta/i); }
  });
  it("an invalid address is refused before anything is sent", async () => {
    await expect(send({ ...local, baseUrl: "boh" }, request(), "main")).rejects.toThrow(/indirizzo/i);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("secrets", () => {
  it("the key goes to the backend and nowhere else", async () => {
    invoke.mockResolvedValue(undefined);
    await setSecret("cloud", "sk-ant-secret-123456");
    expect(invoke).toHaveBeenCalledWith("assist_secret_set", { account: "cloud", secret: "sk-ant-secret-123456" });
    expect(localStorage.getItem("sashimi.assist") ?? "").not.toContain("sk-ant");
  });
  it("a key with line breaks, spaces around it or nothing at all is refused without being sent", async () => {
    for (const bad of ["", "   ", "abc\ndef", "abc\r\ndef", "ab\u0000c", "x".repeat(600)]) await expect(setSecret("cloud", bad)).rejects.toThrow(/chiave/i);
    expect(invoke).not.toHaveBeenCalled();
  });
  it("surrounding spaces are trimmed", async () => {
    invoke.mockResolvedValue(undefined);
    await setSecret("cloud", "  sk-1234567890  ");
    expect(invoke).toHaveBeenCalledWith("assist_secret_set", { account: "cloud", secret: "sk-1234567890" });
  });
  it("a failure message never contains the key", async () => {
    invoke.mockRejectedValueOnce("errore con sk-ant-secret-123456 dentro");
    const e = await setSecret("cloud", "sk-ant-secret-123456").catch((x: Error) => x);
    expect((e as Error).message).not.toContain("sk-ant-secret-123456");
  });
  it("has and delete only ever carry the account name", async () => {
    invoke.mockResolvedValueOnce(true);
    expect(await hasSecret("cloud")).toBe(true);
    expect(invoke).toHaveBeenLastCalledWith("assist_secret_has", { account: "cloud" });
    invoke.mockResolvedValueOnce(undefined);
    await deleteSecret("cloud");
    expect(invoke).toHaveBeenLastCalledWith("assist_secret_delete", { account: "cloud" });
  });
  it("account names are checked in the client too", async () => {
    await expect(setSecret("../x", "sk-1234567890")).rejects.toThrow(/nome/i);
    await expect(hasSecret("a b")).rejects.toThrow(/nome/i);
  });
});

describe("what the provider does not need", () => {
  it("the map from T1 to real track positions stays on this side", () => {
    expect(JSON.stringify(toProviderRequest(request()))).not.toContain('"refs"');
  });
});
