import { TmdbDetails, TmdbEpisode, TmdbSeasonDetails } from './tmdb.types';

/**
 * TMDB filters BOTH text (overview, episode overviews) AND videos by the
 * `language` param: a Russian-only title returns an empty overview and no
 * trailer for `en-US`, because its trailer is tagged `iso_639_1=ru`. When
 * the app-language payload is missing text or a trailer, we refetch once
 * in the content's `original_language` and fill only the missing fields —
 * everything else (genres, credits, artwork) stays in the app language.
 */

function hasText(value: string | null | undefined): value is string {
    return Boolean(value?.trim());
}

/** True when the payload carries a usable YouTube trailer/teaser */
function hasYoutubeTrailer(details: TmdbDetails | null): boolean {
    return (details?.videos?.results ?? []).some(
        (video) =>
            video.site === 'YouTube' &&
            Boolean(video.key) &&
            (video.type === 'Trailer' || video.type === 'Teaser')
    );
}

/**
 * 5-TMDB-UNE-SEULE-DEMANDE-F6: the languages titles are mostly made in, the
 * most frequent first. Their videos come with the page asked in the app's
 * language, so a title without a trailer in it no longer waits for a second
 * page before it shows.
 */
const ORIGINAL_VIDEO_LANGUAGES = ['en', 'fr', 'ja', 'ko', 'es'];

/**
 * 5-TMDB-ENCORE-DEUX-DEMANDES-F1: TMDB reads the first five languages of
 * `include_video_language` and drops the others without a word (measured on
 * 24 Dec 2026: 19 titles of 19 got their trailers from places 2 to 5, 8 of 8
 * lost them further down a list of 27).
 */
const VIDEO_LANGUAGES_READ = 5;

export function languageCode(language: string): string {
    return language.split('-')[0].toLowerCase();
}

/** `include_video_language` for a page asked in `language`. */
export function videoLanguages(language: string): string {
    const app = languageCode(language);
    const others = ORIGINAL_VIDEO_LANGUAGES.filter((code) => code !== app);
    return [app, ...others].slice(0, VIDEO_LANGUAGES_READ).join(',');
}

/**
 * Of the videos `videoLanguages` brought, the ones the app has always shown:
 * those in its language or, without a trailer among them, the original
 * language's. With none in either, the title's own page has none either when
 * its language was among those asked (51 titles of 51 on 24 Dec 2026): the
 * page says so, and is not asked again for them. Any other language still is.
 */
export function withShownVideos<T extends TmdbDetails>(
    details: T,
    language: string
): T {
    const all = details?.videos?.results;
    if (!Array.isArray(all)) return details;
    const app = languageCode(language);
    const spoken = (code: string): T => ({
        ...details,
        videos: {
            results: all.filter((video) => (video.iso_639_1 ?? app) === code),
        },
    });
    const own = spoken(app);
    if (hasYoutubeTrailer(own)) return own;
    const original = details.original_language?.trim().toLowerCase() ?? '';
    const theirs = spoken(original);
    if (hasYoutubeTrailer(theirs)) return theirs;
    return videoLanguages(language).split(',').includes(original)
        ? { ...own, aurora_no_trailer: true }
        : own;
}

/**
 * The original language to retry with, or null when the primary payload
 * already has both an overview and a trailer / is in that language anyway.
 */
export function detailsFallbackLanguage(
    details: TmdbDetails | null,
    currentLanguage: string
): string | null {
    const original = details?.original_language?.trim();
    if (!original) {
        return null;
    }
    // Trailers, like overviews, are language-filtered by TMDB — retry when
    // either is missing in the app language, unless this page already said
    // there is no trailer to find (never one kept before it could say so).
    if (
        hasText(details?.overview) &&
        (hasYoutubeTrailer(details) || details?.aurora_no_trailer)
    ) {
        return null;
    }
    return currentLanguage.toLowerCase().startsWith(original.toLowerCase())
        ? null
        : original;
}

/**
 * Fill the primary payload's missing overview and/or trailer from the
 * fallback (original-language) payload — each field independently, so a
 * present app-language overview is kept even while the trailer is filled.
 */
export function fillDetailsFromFallback(
    primary: TmdbDetails,
    fallback: TmdbDetails | null
): TmdbDetails {
    if (!fallback) {
        return primary;
    }

    let result = primary;
    if (!hasText(primary.overview) && hasText(fallback.overview)) {
        result = {
            ...result,
            overview: fallback.overview,
            aurora_original_overview: true,
        };
    }
    if (!hasYoutubeTrailer(primary) && hasYoutubeTrailer(fallback)) {
        result = { ...result, videos: fallback.videos };
    }
    return result;
}

/**
 * True when the season payload carries no usable text: no overviews at
 * all, or episodes whose names are ALL empty (partially translated
 * seasons keep localized overviews but lose the episode names).
 */
export function seasonNeedsTextFallback(season: TmdbSeasonDetails): boolean {
    const episodes = season.episodes ?? [];
    if (
        episodes.length > 0 &&
        !episodes.some((episode) => hasText(episode.name))
    ) {
        return true;
    }
    if (hasText(season.overview)) {
        return false;
    }
    return !episodes.some((episode) => hasText(episode.overview));
}

/**
 * Fill the season overview and per-episode names/overviews that are empty
 * in the primary (app-language) payload from the fallback payload.
 */
export function fillSeasonFromFallback(
    primary: TmdbSeasonDetails,
    fallback: TmdbSeasonDetails | null
): TmdbSeasonDetails {
    if (!fallback) {
        return primary;
    }

    const fallbackByNumber = new Map<number, TmdbEpisode>(
        (fallback.episodes ?? []).map((episode) => [
            episode.episode_number,
            episode,
        ])
    );

    const episodes = (primary.episodes ?? []).map((episode) => {
        const source = fallbackByNumber.get(episode.episode_number);
        if (!source) {
            return episode;
        }
        return {
            ...episode,
            name: hasText(episode.name) ? episode.name : source.name,
            ...(hasText(episode.overview) || !hasText(source.overview)
                ? {}
                : {
                      overview: source.overview,
                      aurora_original_overview: true as const,
                  }),
        };
    });

    return {
        ...primary,
        overview: hasText(primary.overview)
            ? primary.overview
            : fallback.overview,
        episodes,
    };
}
