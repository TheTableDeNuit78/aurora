/**
 * Enum with all languages that are available in the application.
 *
 * Aurora keeps French and English only (Hugo, 16 Nov 2026: « Je veux vire la
 * langue de linterface […] Rien dautre »): French is the one it is used in,
 * English is the reference every key is written in first (`en.json`, the
 * i18n checks, the tests) and the fallback for a key not translated yet.
 * Content languages (audio tracks, TMDB metadata, search) are not this enum.
 */
export enum Language {
    ENGLISH = 'en',
    FRENCH = 'fr',
}

/**
 * The language Aurora opens in on a first start, and the one a missing,
 * retired or unknown code becomes (Hugo, 16 Nov 2026, choice C33 A: « C33 A »
 * — the app opens in French).
 */
export const DEFAULT_APP_LANGUAGE: Language = Language.FRENCH;

const SUPPORTED_LANGUAGES = new Set<string>(Object.values(Language));

/**
 * Canonicalize saved language codes. A language saved by an older version
 * (German, Portuguese…) is no longer shipped and becomes French, like any
 * unknown or missing code.
 */
export function normalizeAppLanguage(value: unknown): Language {
    const code =
        typeof value === 'string'
            ? value.trim().replace(/_/g, '-').toLowerCase()
            : '';
    return SUPPORTED_LANGUAGES.has(code)
        ? (code as Language)
        : DEFAULT_APP_LANGUAGE;
}
