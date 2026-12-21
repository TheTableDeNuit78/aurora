import {
    DEFAULT_APP_LANGUAGE,
    Language,
    normalizeAppLanguage,
} from '@iptvnator/shared/interfaces';

/**
 * localStorage key mirroring the language last shown, read synchronously on
 * a cold start before the IndexedDB settings are available.
 */
export const PREFERRED_LANGUAGE_STORAGE_KEY = 'iptvnator:preferred-language';

/**
 * The language last shown. With no hint (a first start) Aurora opens in
 * French (choice C33 A, Hugo, 16 Nov 2026).
 */
export function readPreferredLanguage(): Language {
    try {
        return normalizeAppLanguage(
            localStorage.getItem(PREFERRED_LANGUAGE_STORAGE_KEY)
        );
    } catch {
        return DEFAULT_APP_LANGUAGE;
    }
}

/** Mirror saved UI choices for the next cold start, including legacy aliases. */
export function rememberLanguage(language: Language): void {
    try {
        localStorage.setItem(PREFERRED_LANGUAGE_STORAGE_KEY, language);
    } catch {
        // Quota and privacy modes must not prevent a language switch.
    }
}
