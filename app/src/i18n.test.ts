import { describe, expect, it } from "vitest";
import { LOCALE_CONFIG, normalizeLocale, normalizeLocalePref, resolveLocale, systemLocale } from "./i18n";
import en from "./locales/en.json";
import itCatalog from "./locales/it.json";

describe("locale configuration", () => {
    it("falls back to English", () => {
        expect(LOCALE_CONFIG.fallback).toBe("en");
        expect(normalizeLocale("de-DE")).toBeNull();
    });

    it("recognizes Italian and English variants", () => {
        expect(normalizeLocale("it-IT")).toBe("it");
        expect(normalizeLocale("en_US")).toBe("en");
    });

    it("exposes only configured supported locales", () => {
        expect(LOCALE_CONFIG.supported).toEqual(["it", "en"]);
    });

    it("defaults to the system language on first install", () => {
        expect(LOCALE_CONFIG.defaultPref).toBe("system");
        expect(normalizeLocalePref(undefined)).toBe("system");
        expect(normalizeLocalePref("klingon")).toBe("system");
    });

    it("keeps an explicit choice", () => {
        expect(normalizeLocalePref("system")).toBe("system");
        expect(normalizeLocalePref("it")).toBe("it");
        expect(normalizeLocalePref("en-GB")).toBe("en");
    });
});

describe("system locale", () => {
    it("follows a supported system language", () => {
        expect(systemLocale(["it-IT", "en-US"])).toBe("it");
        expect(resolveLocale("system", ["en-US"])).toBe("en");
    });

    it("uses English when the system language is not supported", () => {
        expect(systemLocale(["de-DE", "it-IT"])).toBe("en");
        expect(systemLocale(["fr"])).toBe("en");
        expect(systemLocale([])).toBe("en");
    });

    it("ignores the system language when a language is chosen", () => {
        expect(resolveLocale("it", ["de-DE"])).toBe("it");
        expect(resolveLocale("en", ["it-IT"])).toBe("en");
    });
});

describe("catalogs", () => {
    it("Italian has every English key", () => {
        expect(Object.keys(itCatalog).sort()).toEqual(Object.keys(en).sort());
    });
});
