import { Language } from '@iptvnator/shared/interfaces';

export const TMDB_API_BASE_URL = 'https://api.themoviedb.org/3';
export const TMDB_IMAGE_BASE_URL = 'https://image.tmdb.org/t/p';
export const TMDB_POSTER_SIZE = 'w500';
export const TMDB_BACKDROP_SIZE = 'w1280';
export const TMDB_PROFILE_SIZE = 'w185';
export const TMDB_STILL_SIZE = 'w300';
/** Season covers render at most 144 CSS px wide, so w342 covers 2× DPR */
export const TMDB_SEASON_POSTER_SIZE = 'w342';

/**
 * Embedded application API key used when the user has not configured their
 * own key in settings. Empty by design: distributed builds ship without a
 * key (each user brings their own — that matches TMDB's personal-use
 * terms). CI can optionally inject a key via the TMDB_API_KEY secret and
 * tools/tmdb/inject-tmdb-key.mjs. With no key available, enrichment stays
 * inactive even when enabled in settings.
 */
export const DEFAULT_TMDB_API_KEY = '';

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long cached TMDB details payloads stay fresh */
export const TMDB_DETAILS_CACHE_TTL_MS = 30 * DAY_MS;
/** How long a resolved title→id match stays fresh */
export const TMDB_MATCH_CACHE_TTL_MS = 30 * DAY_MS;
/** Negative matches retry sooner — providers fix titles, TMDB adds entries */
export const TMDB_NEGATIVE_MATCH_CACHE_TTL_MS = 7 * DAY_MS;

/** Weekly trending rotates slowly — refresh the dashboard rail daily */
export const TMDB_TRENDING_CACHE_TTL_MS = 1 * DAY_MS;

/**
 * Language code → TMDB language-region code for localized metadata. Keyed by
 * code, not by the interface's `Language` enum: Aurora's interface keeps
 * French and English only, but the metadata language is a content language —
 * the TV app picks it among Russian, German, Ukrainian… (`metadataLanguages`)
 * and the codes saved by older versions keep fetching in their language.
 */
const TMDB_LANGUAGE_MAP: Readonly<Record<string, string>> = {
    ar: 'ar-SA',
    ary: 'ar-MA',
    en: 'en-US',
    ko: 'ko-KR',
    ru: 'ru-RU',
    de: 'de-DE',
    es: 'es-ES',
    zh: 'zh-CN',
    zhtw: 'zh-TW',
    fr: 'fr-FR',
    it: 'it-IT',
    tr: 'tr-TR',
    ja: 'ja-JP',
    nl: 'nl-NL',
    by: 'be-BY',
    pl: 'pl-PL',
    'pt-pt': 'pt-PT',
    'pt-br': 'pt-BR',
    el: 'el-GR',
    hu: 'hu-HU',
    uk: 'uk-UA',
};

export function toTmdbLanguage(
    language: Language | string | null | undefined
): string {
    const code =
        typeof language === 'string'
            ? language.trim().replace(/_/g, '-').toLowerCase()
            : '';
    // Legacy Portuguese was Brazilian.
    return (
        TMDB_LANGUAGE_MAP[code === 'pt' ? 'pt-br' : code] ??
        TMDB_LANGUAGE_MAP[Language.ENGLISH]
    );
}

const CYRILLIC_PATTERN = /[\u0400-\u04ff]/;
const CYRILLIC_TMDB_LANGUAGES = new Set(['ru-RU', 'be-BY', 'uk-UA']);

/**
 * Language to use for the /search request. TMDB matches translated titles
 * but returns `title` in the REQUEST language — so a Cyrillic query issued
 * with an `en-US` request comes back with an English title and fails the
 * exact-match confidence gate. Detect the query script and switch the
 * search language accordingly; details are still fetched in the app
 * language afterwards.
 */
export function tmdbSearchLanguageForTitle(
    title: string,
    appLanguage: Language | string | null | undefined
): string {
    const appTmdbLanguage = toTmdbLanguage(appLanguage);

    if (
        CYRILLIC_PATTERN.test(title) &&
        !CYRILLIC_TMDB_LANGUAGES.has(appTmdbLanguage)
    ) {
        return 'ru-RU';
    }

    return appTmdbLanguage;
}

/** Retry translated provider titles in English without relaxing match confidence. */
export function tmdbSearchLanguagesForTitle(
    title: string,
    appLanguage: Language | string | null | undefined
): readonly string[] {
    const preferred = tmdbSearchLanguageForTitle(title, appLanguage);
    if (CYRILLIC_PATTERN.test(title))
        return preferred === 'uk-UA' ? [preferred, 'ru-RU'] : [preferred];
    return preferred !== 'en-US' && /[a-z]/i.test(title)
        ? [preferred, 'en-US']
        : [preferred];
}

export function tmdbPosterUrl(path: string | null | undefined): string | null {
    return path ? `${TMDB_IMAGE_BASE_URL}/${TMDB_POSTER_SIZE}${path}` : null;
}

export function tmdbBackdropUrl(
    path: string | null | undefined
): string | null {
    return path ? `${TMDB_IMAGE_BASE_URL}/${TMDB_BACKDROP_SIZE}${path}` : null;
}

export function tmdbProfileUrl(path: string | null | undefined): string | null {
    return path ? `${TMDB_IMAGE_BASE_URL}/${TMDB_PROFILE_SIZE}${path}` : null;
}

export function tmdbStillUrl(path: string | null | undefined): string | null {
    return path ? `${TMDB_IMAGE_BASE_URL}/${TMDB_STILL_SIZE}${path}` : null;
}

export function tmdbSeasonPosterUrl(
    path: string | null | undefined
): string | null {
    return path
        ? `${TMDB_IMAGE_BASE_URL}/${TMDB_SEASON_POSTER_SIZE}${path}`
        : null;
}
