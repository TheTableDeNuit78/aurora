import type { Injector } from '@angular/core';
import {
    TmdbApiService,
    TmdbRuntimeService,
    tmdbSearchLanguageForTitle,
    type TmdbMatchContext,
    type TmdbSearchResult,
} from '@iptvnator/services';
import { cleanTitleForSearch } from '@iptvnator/shared/interfaces';

type MediaType = TmdbMatchContext['identity']['mediaType'];

/**
 * The first titles of « Choisir la bonne fiche », asked from its menu row and
 * taken by the opening (5-BONNE-FICHE-AVANT-LE-CLIC-F7): they were asked once
 * the dialog was there. One answer at most, taken once: « Retry », a letter
 * typed or another opening ask again.
 */
let ahead: { key: string; rows: Promise<TmdbSearchResult[]> } | null = null;

/** The words the dialog opens on. */
export function firstTmdbWords(data: TmdbMatchContext): string {
    return cleanTitleForSearch(data.title);
}

function question(
    runtime: TmdbRuntimeService,
    mediaType: MediaType,
    words: string
): { key: string; language: string } {
    const language = tmdbSearchLanguageForTitle(words, runtime.appLanguage());
    return { key: `${mediaType}|${language}|${words}`, language };
}

function ask(
    api: TmdbApiService,
    runtime: TmdbRuntimeService,
    mediaType: MediaType,
    words: string,
    language: string
): Promise<TmdbSearchResult[]> {
    return mediaType === 'tv'
        ? api.searchTv(words, null, language, runtime.apiKey())
        : api.searchMovie(words, null, language, runtime.apiKey());
}

/** The titles for these words: those asked ahead, or asked now. */
export function askTmdbTitles(
    api: TmdbApiService,
    runtime: TmdbRuntimeService,
    mediaType: MediaType,
    words: string
): Promise<TmdbSearchResult[]> {
    const { key, language } = question(runtime, mediaType, words);
    const kept = ahead?.key === key ? ahead.rows : null;
    ahead = null;
    return kept ?? ask(api, runtime, mediaType, words, language);
}

/** The menu row is reached: its dialog may open next. */
export function askTmdbTitlesAhead(
    injector: Injector,
    data: TmdbMatchContext
): void {
    const runtime = injector.get(TmdbRuntimeService);
    const words = firstTmdbWords(data).trim();
    if (!runtime.isEnabled() || words.length < 2) return;
    const mediaType = data.identity.mediaType;
    const { key, language } = question(runtime, mediaType, words);
    if (ahead?.key === key) return;
    const api = injector.get(TmdbApiService);
    const rows = ask(api, runtime, mediaType, words, language);
    ahead = { key, rows };
    // Not kept: the opening asks for itself.
    rows.catch(() => {
        if (ahead?.rows === rows) ahead = null;
    });
}

/** Tests only: nothing was asked ahead. */
export function forgetTmdbTitles(): void {
    ahead = null;
}
