import { beforeEach, describe, expect, it, vi } from "vitest";
vi.stubGlobal("localStorage", { setItem: () => {}, getItem: () => null });
import { confirmExport } from "./dialogs";
import type { ExportReport } from "./exportmidi";

interface Btn { dataset: { v: string }; click?: () => void; addEventListener(t: string, f: () => void): void }
let html = "", buttons: Btn[] = [], opened = 0, dialog: { innerHTML: string; className: string; onclose: (() => void) | null; showModal(): void; close(): void; querySelector(s: string): { addEventListener(): void }; querySelectorAll(s: string): Btn[] };
beforeEach(() => {
  html = ""; buttons = []; opened = 0;
  dialog = {
    className: "", onclose: null,
    set innerHTML(v: string) { html = v; buttons = [...v.matchAll(/data-v="([^"]+)"/g)].map(m => { const b: Btn = { dataset: { v: m[1] }, addEventListener: (_t, f) => { b.click = f; } }; return b; }); },
    get innerHTML() { return html; },
    showModal() { opened++; }, close() { dialog.onclose?.(); },
    querySelector: () => ({ addEventListener() {} }), querySelectorAll: () => buttons,
  };
  vi.stubGlobal("document", { getElementById: (id: string) => (id === "score-scroll" ? { focus() {} } : dialog) });
});
const item = (code: string, material: boolean, text: string) => ({ code, scope: "song", material, text });
const report = (items: ExportReport["items"]): ExportReport => ({ items, materialCount: items.filter(i => i.material).length });

describe("confirmExport", () => {
  it("opens nothing and goes on when no loss is material", async () => {
    vi.stubGlobal("document", undefined);
    expect(await confirmExport(report([item("repeats.expanded", false, "ok")]))).toBe(true);
    expect(await confirmExport(report([]))).toBe(true);
  });
  it("lists every item, marks the material ones, and goes on when asked", async () => {
    const p = confirmExport(report([item("a", true, "Loses <this>"), item("b", false, "Only informs")]));
    expect(opened).toBe(1);
    expect(html).toContain("Loses &#60;this&#62;");
    expect(html).toContain('<li class="material">Loses');
    expect(html).toContain("<li>Only informs");
    buttons.find(b => b.dataset.v === "go")!.click!();
    expect(await p).toBe(true);
  });
  it("a cancel button and Escape both say no", async () => {
    const a = confirmExport(report([item("a", true, "x")]));
    buttons.find(b => b.dataset.v === "cancel")!.click!();
    expect(await a).toBe(false);
    const b = confirmExport(report([item("a", true, "x")]));
    dialog.close();
    expect(await b).toBe(false);
  });
  it("the primary button is the one that exports", async () => {
    void confirmExport(report([item("a", true, "x")]));
    expect(html).toMatch(/class="primary">Export anyway</);
    dialog.close();
  });
});
