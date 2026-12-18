import en from "./locales/en.json";
import it from "./locales/it.json";

export type Locale = "it" | "en";
/** La scelta dell'utente: una lingua precisa oppure "system", che segue la lingua del sistema. */
export type LocalePref = "system" | Locale;
export type TranslationKey = keyof typeof en;

export const LOCALE_CONFIG = {
    /** Lingua di ripiego per lingue di sistema non supportate e chiavi mancanti: sempre l'inglese. */
    fallback: "en" as Locale,
    /** Scelta predefinita alla prima installazione. */
    defaultPref: "system" as LocalePref,
    supported: ["it", "en"] as Locale[],
    labels: { it: "Italiano", en: "English" } as Record<Locale, string>,
};

const catalogs: Record<Locale, Partial<Record<TranslationKey, string>>> = { en, it };

export function normalizeLocale(value?: string | null): Locale | null {
    if (!value) return null;
    const primary = value.trim().toLowerCase().replace("_", "-").split("-")[0];
    return LOCALE_CONFIG.supported.includes(primary as Locale) ? primary as Locale : null;
}

export function normalizeLocalePref(value: unknown): LocalePref {
    if (value === "system") return "system";
    return typeof value === "string" ? normalizeLocale(value) ?? LOCALE_CONFIG.defaultPref : LOCALE_CONFIG.defaultPref;
}

/** La lingua del sistema se supportata, altrimenti l'inglese. Conta solo la prima lingua preferita del sistema. */
export function systemLocale(languages?: readonly string[]): Locale {
    const list = languages ?? (typeof navigator === "undefined" ? [] : navigator.languages?.length ? navigator.languages : [navigator.language]);
    return normalizeLocale(list[0]) ?? LOCALE_CONFIG.fallback;
}

export const resolveLocale = (pref: LocalePref, languages?: readonly string[]): Locale =>
    pref === "system" ? systemLocale(languages) : pref;

function savedPref(): LocalePref {
    try { return normalizeLocalePref(typeof localStorage === "undefined" ? null : JSON.parse(localStorage.getItem("sashimi.prefs") ?? "{}").locale); }
    catch { return LOCALE_CONFIG.defaultPref; }
}

let pref: LocalePref = savedPref();
let locale: Locale = resolveLocale(pref);

export const getLocale = () => locale;
export const getLocalePref = () => pref;
export const t = (key: TranslationKey): string => catalogs[locale][key] ?? catalogs[LOCALE_CONFIG.fallback][key] ?? key;

export function setLocale(next: LocalePref, save = true): void {
    pref = normalizeLocalePref(next);
    locale = resolveLocale(pref);
    if (typeof document !== "undefined") {
        document.documentElement.lang = locale;
        document.documentElement.dataset.locale = locale;
    }
    if (save && typeof localStorage !== "undefined") {
        try {
            const raw = JSON.parse(localStorage.getItem("sashimi.prefs") ?? "{}");
            localStorage.setItem("sashimi.prefs", JSON.stringify({ ...raw, locale: pref }));
        } catch { localStorage.setItem("sashimi.prefs", JSON.stringify({ locale: pref })); }
    }
}

setLocale(pref, false);

/* Con "Sistema" la lingua segue i cambi del sistema anche ad app aperta. */
if (typeof window !== "undefined") {
    window.addEventListener("languagechange", () => {
        if (pref !== "system") return;
        setLocale("system", false);
        document.dispatchEvent(new CustomEvent("locale-change"));
    });
}
