import { beforeEach, describe, expect, it, vi } from "vitest";
import { bt, songOf } from "../fixtures";
import { ensureIds } from "../model";
import * as S from "../state";
import { prefs, st } from "../state";
import { addComment } from "./commentOps";
import { discussionAudit } from "./unversioned";
import { resetHistory } from "./session";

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

const bea = { name: "Bea" };
const open = () => {
  const s = songOf([[[[bt(4, "6/1"), bt(4), bt(4), bt(4)]]]]); ensureIds(s);
  st.song = s; st.undo = []; st.redo = []; st.anchor = null; st.cur = { track: 0, bar: 0, voice: 0, beat: 0, s: 5 };
  S.resetExperiments(); S.refresh(true); S.markSaved();
  prefs.author = { name: "Ada", email: "ada@example.org" };
};
const click = async (rv: string, data: Record<string, string> = {}) => {
  const { reviewClick } = await import("./reviewPanel");
  const el = { dataset: { rv, ...data }, disabled: false } as unknown as HTMLElement;
  return reviewClick({ target: { closest: () => el } } as unknown as Event);
};
const html = async () => {
  const { reviewHtml } = await import("./reviewPanel");
  await click("sub", { sub: "comments" });
  return reviewHtml();
};

beforeEach(() => { messages.length = 0; forms.length = 0; confirms.length = 0; resetHistory(); open(); });

describe("Comments sub-tab", () => {
  it("with no comments it says so and offers to add one, and offers no deletion of the discussion", async () => {
    const out = await html();
    expect(out).toContain("No comments.");
    expect(out).toContain('data-rv="c-add"');
    expect(out).not.toContain('data-rv="c-purge"');
    expect(out).not.toContain("rv-audit");
  });
  it("adding asks for the text, then puts a thread on the document by the preferences author", async () => {
    expect(await click("c-add")).toBe(true);
    expect(forms).toHaveLength(1);
    expect(forms[0].fields.map(f => f.id)).toEqual(["text"]);
    forms[0].done({ text: "  Too high?  " });
    expect(st.song.comments?.threads[0].comments[0]).toMatchObject({ text: "Too high?", author: prefs.author });
    expect((await html())).toContain("Too high?");
  });
  it("an empty text says why and adds nothing", async () => {
    await click("c-add");
    forms[0].done({ text: "   " });
    expect(st.song.comments).toBeUndefined();
    expect(messages).toHaveLength(1);
  });
  it("shows each comment escaped, with Edit and Remove only on the reader's own live comments", async () => {
    const t = addComment("<b>mine</b>", prefs.author, 1);
    const { replyIn, removeOwn } = await import("./commentOps");
    replyIn(t.id, "theirs", bea, 2);
    replyIn(t.id, "mine too", prefs.author, 3);
    removeOwn(t.id, st.song.comments!.threads[0].comments[2].id, prefs.author, 4);
    const out = await html();
    expect(out).toContain("&lt;b&gt;mine&lt;/b&gt;");
    expect(out).not.toContain("<b>mine</b>");
    expect(out.match(/data-rv="c-edit"/g)).toHaveLength(1);
    expect(out.match(/data-rv="c-remove"/g)).toHaveLength(1);
    expect(out).toContain("Removed");
  });
  it("replying asks for the text and adds it to that thread", async () => {
    const t = addComment("Q", prefs.author, 1);
    await click("c-reply", { t: t.id });
    expect(forms[0].title).toBe("Reply");
    forms[0].done({ text: "A" });
    expect(st.song.comments!.threads[0].comments.map(c => c.text)).toEqual(["Q", "A"]);
  });
  it("resolving and reopening switch at once, the button says the other action, and the record grows", async () => {
    const t = addComment("Q", prefs.author, 1);
    expect(await html()).toContain('data-to="resolved"');
    await click("c-state", { t: t.id, to: "resolved" });
    expect(st.song.comments!.threads[0].state).toBe("resolved");
    const out = await html();
    expect(out).toContain('data-to="reopened"');
    expect(out).toContain("rv-audit");
    await click("c-state", { t: t.id, to: "reopened" });
    expect(discussionAudit(st.song).map(e => e.op)).toEqual(["resolve", "reopen"]);
  });
  it("editing opens the form with the current text and keeps the old text in the record", async () => {
    const t = addComment("Old", prefs.author, 1), id = t.comments[0].id;
    await click("c-edit", { t: t.id, id });
    expect(forms[0].fields[0].value).toBe("Old");
    forms[0].done({ text: "New" });
    expect(st.song.comments!.threads[0].comments[0].text).toBe("New");
    expect(await html()).toContain("Old");
  });
  it("a refused edit says why and changes nothing", async () => {
    const t = addComment("Theirs", bea, 1), id = t.comments[0].id;
    await click("c-edit", { t: t.id, id });
    forms[0].done({ text: "Hijack" });
    expect(st.song.comments!.threads[0].comments[0].text).toBe("Theirs");
    expect(messages).toHaveLength(1);
  });
  it("removing asks first, and only the confirmation removes", async () => {
    const t = addComment("Mine", prefs.author, 1), id = t.comments[0].id;
    await click("c-remove", { t: t.id, id });
    expect(confirms).toHaveLength(1);
    expect(st.song.comments!.threads[0].comments[0].text).toBe("Mine");
    confirms[0].yes();
    expect(st.song.comments!.threads[0].comments[0]).toMatchObject({ text: "", removed: "author" });
  });
  it("deleting the whole discussion explains the loss of the record first, and only the confirmation deletes", async () => {
    const t = addComment("x", prefs.author, 1);
    const { editOwn } = await import("./commentOps");
    editOwn(t.id, t.comments[0].id, "y", prefs.author, 2);
    expect(await html()).toContain('data-rv="c-purge"');
    await click("c-purge");
    expect(confirms).toHaveLength(1);
    expect(confirms[0].text).toContain("cannot be brought back");
    expect(confirms[0].ok).toBe("Delete the discussion");
    expect(st.song.comments?.threads).toHaveLength(1);
    confirms[0].yes();
    expect(st.song.comments).toBeUndefined();
    expect(discussionAudit(st.song)).toEqual([]);
  });
});
