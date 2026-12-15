import { describe, expect, it } from "vitest";
import { LOCALE_CONFIG, normalizeLocale } from "./i18n";

describe("locale configuration", () => {
    it("uses English as the default fallback", () => {
        expect(LOCALE_CONFIG.default).toBe("en");
        expect(normalizeLocale("de-DE")).toBeNull();
    });

    it("recognizes Italian and English variants", () => {
        expect(normalizeLocale("it-IT")).toBe("it");
        expect(normalizeLocale("en_US")).toBe("en");
    });

    it("exposes only configured supported locales", () => {
        expect(LOCALE_CONFIG.supported).toEqual(["it", "en"]);
    });
});
