import { extractYear, TmdbRecommendation } from '@iptvnator/shared/interfaces';
import { tmdbPosterUrl } from './tmdb-config';
import type { TmdbCollectionResponse } from './tmdb.types';

/**
 * Idea 20 (CHOISIES.md:94): a saga for the film sheet — its name, and its
 * films in the order they came out, as recommendations the catalog can be
 * matched against, as « Similaires » matches its own. A film with no day yet
 * (announced) goes last, in TMDB's order.
 */
export interface TmdbCollection {
    id: number;
    name: string | null;
    parts: TmdbRecommendation[];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function readTmdbCollection(
    response: TmdbCollectionResponse,
    fallbackName?: string | null
): TmdbCollection {
    const parts = (response.parts ?? [])
        .map((part, index) => ({
            index,
            day: DAY.test(part.release_date ?? '')
                ? (part.release_date as string)
                : null,
            recommendation: {
                tmdbId: part.id,
                title: (part.title ?? part.original_title ?? '').trim(),
                year: extractYear(part.release_date),
                posterUrl: tmdbPosterUrl(part.poster_path),
            },
        }))
        .filter(
            ({ recommendation }) =>
                Number.isInteger(recommendation.tmdbId) &&
                recommendation.title !== ''
        )
        .sort((a, b) => {
            if (a.day && b.day) {
                return a.day.localeCompare(b.day) || a.index - b.index;
            }
            if (a.day || b.day) return a.day ? -1 : 1;
            return a.index - b.index;
        })
        .map(({ recommendation }) => recommendation);
    const name = (response.name ?? fallbackName ?? '').trim();
    return { id: response.id, name: name || null, parts };
}
