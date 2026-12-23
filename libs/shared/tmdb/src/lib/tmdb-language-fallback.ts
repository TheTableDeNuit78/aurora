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
 * 5-TMDB-UNE-SEULE-DEMANDE-F6: the languages titles are mostly made in. Their
 * videos come with the page asked in the app's language, so a title without
 * a trailer in it no longer waits for a second page before it shows.
 */
const ORIGINAL_VIDEO_LANGUAGES =
    'en,fr,ja,ko,es,it,de,zh,cn,hi,pt,ru,tr,sv,da,no,nl,pl,fi,th,ta,te,ar,hu,hr,he,id';

function languageCode(language: string): string {
    return language.split('-')[0].toLowerCase();
}

/** `include_video_language` for a page asked in `language`. */
export function videoLanguages(language: string): string {
    const app = languageCode(language);
    const others = ORIGINAL_VIDEO_LANGUAGES.split(',');
    return [app, ...others.filter((code) => code !== app)].join(',');
}

/**
 * Of the videos `videoLanguages` brought, the ones the app has always shown:
 * those in its language or, without a trailer among them, the original
 * language's. `original_videos_read` says the original ones were looked at;
 * a page without it (kept before, or made in a language not listed) is still
 * asked again in its own.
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
    const original = details.original_language?.trim().toLowerCase() ?? '';
    if (!videoLanguages(language).split(',').includes(original)) return own;
    const theirs = spoken(original);
    return {
        ...(hasYoutubeTrailer(own) || !hasYoutubeTrailer(theirs)
            ? own
            : theirs),
        original_videos_read: true,
    };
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
    // either is missing in the app language, unless the original language's
    // trailers were already looked at (`withShownVideos`).
    if (
        hasText(details?.overview) &&
        (hasYoutubeTrailer(details) || details?.original_videos_read)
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
        result = { ...result, overview: fallback.overview };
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
            overview: hasText(episode.overview)
                ? episode.overview
                : source.overview,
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
