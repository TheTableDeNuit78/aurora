/**
 * Translation files the page loads from `apps/web/src/assets/i18n` (copied
 * by the build). Kept here instead of importing the app's `Language` enum:
 * a dependency on shared-interfaces pulls its build cycle into this app's
 * build. The spec checks the list against the files.
 *
 * Aurora ships French and English only (Hugo, 16 Nov 2026: « Je veux vire la
 * langue de linterface »).
 */
export const REMOTE_CONTROL_TRANSLATIONS: readonly string[] = ['en', 'fr'];

const TRANSLATED_LANGUAGES: ReadonlySet<string> = new Set(
    REMOTE_CONTROL_TRANSLATIONS
);

export interface RemoteControlLanguage {
    /** Translation file to load, an app language code such as `fr`. */
    translation: string;
    /** BCP 47 tag for `<html lang>`. */
    documentLanguage: string;
}

/**
 * The remote page opens in the phone's browser, which never sees the desktop
 * app's language setting. It follows the browser's preferred languages
 * instead: the first one with a translation wins, otherwise French, the
 * language Aurora opens in (choice C33 A, Hugo, 16 Nov 2026).
 */
export function resolveRemoteControlLanguage(
    browserLanguages: readonly string[]
): RemoteControlLanguage {
    for (const tag of browserLanguages) {
        const translation = toTranslationCode(tag);
        if (translation) {
            return {
                translation,
                documentLanguage: tag.trim().replace(/_/g, '-'),
            };
        }
    }
    return { translation: 'fr', documentLanguage: 'fr' };
}

function toTranslationCode(tag: string): string | null {
    const [language] = tag.trim().toLowerCase().split(/[-_]/);
    return TRANSLATED_LANGUAGES.has(language) ? language : null;
}
