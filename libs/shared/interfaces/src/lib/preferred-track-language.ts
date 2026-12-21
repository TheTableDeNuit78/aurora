/**
 * The languages offered for the preferred audio and subtitle tracks (idea
 * 36, C105; Hugo, 22 Nov 2026 at 14:56), as ISO 639-1 codes, in the order of
 * the list in Settings: French and English first. The old app took a free
 * code (SettingsPage.tsx:1146-1154); a list cannot be mistyped. The players
 * match a track's own language against it (`libs/ui/playback`).
 */
export const PREFERRED_TRACK_LANGUAGES = [
    'fr',
    'en',
    'es',
    'de',
    'it',
    'pt',
    'nl',
    'ar',
    'tr',
    'pl',
    'ru',
    'ja',
    'ko',
    'zh',
    'hi',
] as const;

export type PreferredTrackLanguage = (typeof PREFERRED_TRACK_LANGUAGES)[number];

/**
 * A code of the list, in lower case; anything else is `''`, « none »: an old
 * or hand-edited value never reaches the players.
 */
export function normalizePreferredTrackLanguage(
    input: unknown
): PreferredTrackLanguage | '' {
    if (typeof input !== 'string') {
        return '';
    }
    const code = input.trim().toLowerCase();
    return (PREFERRED_TRACK_LANGUAGES as readonly string[]).includes(code)
        ? (code as PreferredTrackLanguage)
        : '';
}
