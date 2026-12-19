import { describe, expect, it } from "vitest";
import { DEFAULT_PRINT, type PrintSettings } from "./printing";
import { exportPages, formValues, pdfName, settingsFrom, type PdfIo } from "./printform";

const io = (over: Partial<PdfIo> = {}) => {
  const log: string[] = [];
  const base: PdfIo = {
    choosePath: async name => { log.push(`choose ${name}`); return "/tmp/x.pdf"; },
    fonts: async () => { log.push("fonts"); return [[1, 2]]; },
    write: async (path, pages, fonts) => { log.push(`write ${path} ${pages.length} ${fonts.length}`); },
  };
  return { io: { ...base, ...over }, log };
};

describe("formValues e settingsFrom", () => {
  it("le impostazioni di partenza vanno nel modulo e tornano uguali", () => {
    expect(settingsFrom(formValues(DEFAULT_PRINT), DEFAULT_PRINT)).toEqual(DEFAULT_PRINT);
  });
  it("la scala si scrive in percentuale", () => {
    expect(formValues({ ...DEFAULT_PRINT, scale: 1.25 }).scale).toBe("125");
    expect(settingsFrom({ ...formValues(DEFAULT_PRINT), scale: "80" }, DEFAULT_PRINT).scale).toBe(0.8);
  });
  it("una scala fuori misura si porta al limite", () => {
    expect(settingsFrom({ ...formValues(DEFAULT_PRINT), scale: "400" }, DEFAULT_PRINT).scale).toBe(2);
    expect(settingsFrom({ ...formValues(DEFAULT_PRINT), scale: "5" }, DEFAULT_PRINT).scale).toBe(0.5);
  });
  it("un campo vuoto o non numerico lascia il valore che c'era", () => {
    const prev: PrintSettings = { ...DEFAULT_PRINT, scale: 1.5, margins: { top: 20, right: 21, bottom: 22, left: 23 } };
    const v = { ...formValues(prev), scale: "", top: "abc", left: " " };
    const got = settingsFrom(v, prev);
    expect(got.scale).toBe(1.5);
    expect(got.margins).toEqual(prev.margins);
  });
  it("i margini passano uno per uno", () => {
    const v = { ...formValues(DEFAULT_PRINT), top: "10", right: "11", bottom: "12", left: "13" };
    expect(settingsFrom(v, DEFAULT_PRINT).margins).toEqual({ top: 10, right: 11, bottom: 12, left: 13 });
  });
  it("carta, orientamento e intestazione", () => {
    const v = { ...formValues(DEFAULT_PRINT), paper: "Letter", orientation: "landscape", title: false, artist: false, pageNumbers: false };
    const got = settingsFrom(v, DEFAULT_PRINT);
    expect([got.paper, got.orientation, got.header]).toEqual(["Letter", "landscape", { title: false, artist: false, pageNumbers: false }]);
  });
  it("la scelta delle tracce si porta dietro l'elenco e il modo di ciascuna", () => {
    const v = { ...formValues(DEFAULT_PRINT), scope: "tracks", tracks: [2, 0], show: { 0: "tab", 2: "staff" } };
    const got = settingsFrom(v, DEFAULT_PRINT);
    expect(got.scope).toEqual({ tracks: [0, 2] });
    expect(got.show).toEqual({ 0: "tab", 2: "staff" });
  });
  it("scope active e all", () => {
    expect(settingsFrom({ ...formValues(DEFAULT_PRINT), scope: "active" }, DEFAULT_PRINT).scope).toBe("active");
    expect(settingsFrom({ ...formValues(DEFAULT_PRINT), scope: "boh" }, DEFAULT_PRINT).scope).toBe("all");
  });
  it("il modulo mostra la scelta di tracce anche quando lo scope non è tracks", () => {
    expect(formValues({ ...DEFAULT_PRINT, scope: { tracks: [1] } }).scope).toBe("tracks");
    expect(formValues({ ...DEFAULT_PRINT, scope: { tracks: [1] } }).tracks).toEqual([1]);
    expect(formValues(DEFAULT_PRINT).tracks).toEqual([]);
  });
  it("il modo di una traccia non scelto resta fuori dalle impostazioni", () => {
    const v = { ...formValues(DEFAULT_PRINT), show: { 1: "both" } };
    expect(settingsFrom(v, DEFAULT_PRINT).show).toEqual({ 1: "both" });
    expect(settingsFrom({ ...formValues(DEFAULT_PRINT), show: { 1: "voce" } }, DEFAULT_PRINT).show).toEqual({});
  });
});

describe("pdfName", () => {
  it("usa il titolo e toglie ciò che un nome di file non può avere", () => {
    expect(pdfName("Blue / Moon: live")).toBe("Blue Moon live.pdf");
  });
  it("toglie anche i caratteri di controllo", () => {
    expect(pdfName("a\u0001b\u001fc\nd")).toBe("a b c d.pdf");
  });
  it("senza titolo ha un nome suo", () => {
    expect(pdfName("   ")).toBe("Partitura.pdf");
    expect(pdfName("///")).toBe("Partitura.pdf");
  });
  it("un titolo lunghissimo si accorcia", () => {
    expect(pdfName("a".repeat(300)).length).toBeLessThanOrEqual(124);
  });
});

describe("exportPages", () => {
  it("sceglie il file, prende i caratteri e scrive le pagine", async () => {
    const { io: i, log } = io();
    expect(await exportPages(["<svg/>", "<svg/>"], "Brano", i)).toBe("saved");
    expect(log).toEqual(["choose Brano.pdf", "fonts", "write /tmp/x.pdf 2 1"]);
  });
  it("se si annulla la scelta non scrive nulla", async () => {
    const { io: i, log } = io({ choosePath: async () => null });
    expect(await exportPages(["<svg/>"], "Brano", i)).toBe("cancelled");
    expect(log).toEqual([]);
  });
  it("senza pagine non chiede nemmeno il file", async () => {
    const { io: i, log } = io();
    await expect(exportPages([], "Brano", i)).rejects.toThrow();
    expect(log).toEqual([]);
  });
  it("l'errore del programma nativo arriva a chi chiama", async () => {
    const { io: i } = io({ write: async () => { throw "Pagina 2: broken"; } });
    await expect(exportPages(["<svg/>"], "Brano", i)).rejects.toThrow("Pagina 2: broken");
    await expect(exportPages(["<svg/>"], "Brano", i)).rejects.toBeInstanceOf(Error);
  });
});
