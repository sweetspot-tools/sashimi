import en from "./locales/en.json";
import it from "./locales/it.json";

export type Locale = "it" | "en";
export type TranslationKey = keyof typeof en;

export const LOCALE_CONFIG = {
    default: "en" as Locale,
    supported: ["it", "en"] as Locale[],
    labels: { it: "Italiano", en: "English" } as Record<Locale, string>,
};

const catalogs: Record<Locale, Record<TranslationKey, string>> = { en, it };

function prefsLocale(): unknown {
    try { return typeof localStorage === "undefined" ? null : JSON.parse(localStorage.getItem("sashimi.prefs") ?? "{}").locale; }
    catch { return null; }
}

export function normalizeLocale(value?: string | null): Locale | null {
    if (!value) return null;
    const primary = value.trim().toLowerCase().replace("_", "-").split("-")[0];
    return LOCALE_CONFIG.supported.includes(primary as Locale) ? primary as Locale : null;
}

export function detectLocale(): Locale {
    const saved = normalizeLocale(typeof prefsLocale() === "string" ? prefsLocale() as string : null);
    if (saved) return saved;
    if (typeof navigator === "undefined") return LOCALE_CONFIG.default;
    const browser = navigator.languages?.map(normalizeLocale).find(Boolean) ?? normalizeLocale(navigator.language);
    return browser ?? LOCALE_CONFIG.default;
}

let locale: Locale = detectLocale();

export const getLocale = () => locale;
export const t = (key: TranslationKey): string => catalogs[locale][key] ?? catalogs[LOCALE_CONFIG.default][key] ?? key;

export function setLocale(next: Locale, save = true): void {
    locale = LOCALE_CONFIG.supported.includes(next) ? next : LOCALE_CONFIG.default;
    if (typeof document !== "undefined") {
        document.documentElement.lang = locale;
        document.documentElement.dataset.locale = locale;
    }
    if (save && typeof localStorage !== "undefined") {
        try {
            const raw = JSON.parse(localStorage.getItem("sashimi.prefs") ?? "{}");
            localStorage.setItem("sashimi.prefs", JSON.stringify({ ...raw, locale }));
        } catch { localStorage.setItem("sashimi.prefs", JSON.stringify({ locale })); }
    }
}

setLocale(locale, false);
