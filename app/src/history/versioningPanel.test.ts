import { beforeEach, describe, expect, it, vi } from "vitest";
import { bt, songOf } from "../fixtures";
import { ensureIds } from "../model";
import * as S from "../state";
import { prefs, st } from "../state";
import { docHistory, resetHistory } from "./session";

const messages: string[][] = [];
type FormCall = { title: string; fields: { id: string; value: string }[]; done: (v: Record<string, string>) => void };
type ConfirmCall = { title: string; text: string; ok: string; yes: () => void };
const forms: FormCall[] = [], confirms: ConfirmCall[] = [];
vi.mock("../dialogs", () => ({
  message: (...a: string[]) => void messages.push(a),
  confirmDialog: (title: string, text: string, ok: string, yes: () => void) => void confirms.push({ title, text, ok, yes }),
  form: (title: string, fields: FormCall["fields"], done: FormCall["done"]) => void forms.push({ title, fields, done }),
  h: (s: string) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
  dialogHost: () => ({}),
}));
let writes = 0, writeFails: unknown = null;
vi.mock("./keep", () => ({ persistWhenIdle: () => { writes++; return writeFails ? Promise.reject(writeFails) : Promise.resolve(true); } }));

const open = (source: unknown = null) => {
  const s = songOf([[[[bt(4, "6/1"), bt(4), bt(4), bt(4)]]]]); ensureIds(s);
  st.song = s; st.undo = []; st.redo = []; st.anchor = null; st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 };
  st.file = source ? { name: "a.score", format: "Sashimi (.score)", issues: [], source: source as never } : null;
  S.resetExperiments(); S.refresh(true); S.markSaved();
  prefs.author = { name: "Ada", email: "ada@example.org" };
};
const click = async (rv: string, data: Record<string, string> = {}) => {
  const { reviewClick } = await import("./reviewPanel");
  const el = { dataset: { rv, ...data }, disabled: false } as unknown as HTMLElement;
  return reviewClick({ target: { closest: () => el } } as unknown as Event);
};
const html = async () => { const { reviewHtml } = await import("./reviewPanel"); await click("sub", { sub: "history" }); return reviewHtml(); };
const flush = () => new Promise(r => setTimeout(r));

beforeEach(() => { messages.length = 0; forms.length = 0; confirms.length = 0; writes = 0; writeFails = null; resetHistory(); open(); docHistory().begin(S.originalNow(), prefs.author, 1000); });

describe("History sub-tab and keeping the history in the file", () => {
  it("an unversioned composition says its versions last for this session and offers to keep the history", async () => {
    const out = await html();
    expect(out).toContain("Versions are kept for this session only.");
    expect(out).toContain('data-rv="versioning-on"');
    expect(out).not.toContain("kept in the file");
  });
  it("asking explains what is saved and who gets it, and changes nothing until it is confirmed", async () => {
    await html();
    expect(await click("versioning-on")).toBe(true);
    expect(confirms).toHaveLength(1);
    expect(confirms[0].text).toMatch(/e-mail/);
    expect(confirms[0].text).toMatch(/receives the file/);
    expect(docHistory().versioned).toBe(false);
    expect(writes).toBe(0);
  });
  it("confirming turns it on: the offer goes away and the note says the history is in the file", async () => {
    await html(); await click("versioning-on");
    confirms[0].yes();
    expect(docHistory().versioned).toBe(true);
    const out = await html();
    expect(out).toContain("The history of this composition is kept in the file.");
    expect(out).not.toContain('data-rv="versioning-on"');
    expect(out).not.toContain("Versions are kept for this session only.");
  });
  it("with a .score open it writes the history at once", async () => {
    open({ path: "/m/a.score", format: "score", version: "1", fingerprint: "11".repeat(32), identity: "d", readOnly: false });
    await click("versioning-on"); confirms[0].yes(); await flush();
    expect(writes).toBe(1);
  });
  it("a write that fails says so and the composition stays versioned", async () => {
    open({ path: "/m/a.score", format: "score", version: "1", fingerprint: "11".repeat(32), identity: "d", readOnly: false });
    writeFails = "disco pieno";
    await click("versioning-on"); confirms[0].yes(); await flush();
    expect(messages.some(m => m.join(" ").includes("disco pieno"))).toBe(true);
    expect(docHistory().versioned).toBe(true);
  });
  it("naming a version writes the history when it is kept in the file, and not otherwise", async () => {
    await click("name"); forms[0].done({ title: "Gig", important: "no" }); await flush();
    expect(writes).toBe(0);
    docHistory().enableVersioning();
    await click("name"); forms[1].done({ title: "Gig 2", important: "no" }); await flush();
    expect(writes).toBe(1);
  });
});
