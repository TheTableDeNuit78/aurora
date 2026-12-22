import type {
    XtreamCatalogUpdateOutcome,
    XtreamCatalogUpdateTypeOutcome,
} from '@iptvnator/shared/interfaces';
import {
    countXtreamNewTitles,
    XTREAM_NEW_TITLES_KEYS,
    XTREAM_NEW_TITLES_TOAST_MS,
    XTREAM_NEW_TITLES_URL,
    xtreamNewTitlesText,
} from './xtream-new-titles';

const NEW = 'HOME.PLAYLISTS.XTREAM_NEW_TITLES';

/** One catalog read and applied (or kept by a guard), as the main process says it. */
function catalog(
    type: 'live' | 'movie' | 'series',
    added: number,
    applied = true
): XtreamCatalogUpdateTypeOutcome {
    return {
        type,
        downloaded: true,
        success: true,
        applied,
        ...(applied ? {} : { skipped: 'shrunk' as const }),
        added,
        updated: 0,
        removed: 0,
        categoriesAdded: 0,
        categoriesRenamed: 0,
        categoriesRemoved: 0,
    };
}

/** 4 films, 2 series, 40 channels: applied, or every catalog kept. */
function adding(applied: boolean): XtreamCatalogUpdateOutcome {
    return {
        types: [
            catalog('live', 40, applied),
            catalog('movie', 4, applied),
            catalog('series', 2, applied),
        ],
    };
}

describe('xtream-new-titles', () => {
    it('counts the films and series the applied catalogs added, never the channels', () => {
        const outcome4films2series40chaines = adding(true);
        const memeOutcomeMaisAppliedFalse = adding(false);

        expect(countXtreamNewTitles(outcome4films2series40chaines)).toEqual({
            movies: 4,
            series: 2,
        });
        expect(countXtreamNewTitles(memeOutcomeMaisAppliedFalse)).toEqual({
            movies: 0,
            series: 0,
        });
    });

    it('counts each title once: the rows of a film filed in two categories are one film (3R-NOUVEAUTES-ECRAN)', () => {
        // 5 rows written: film 7 in two categories, series 9 in three.
        type Read = Extract<
            XtreamCatalogUpdateTypeOutcome,
            { downloaded: true }
        >;
        const outcome: XtreamCatalogUpdateOutcome = {
            types: [
                { ...(catalog('movie', 2) as Read), addedIds: [7] },
                { ...(catalog('series', 3) as Read), addedIds: [9] },
            ],
        };
        expect(countXtreamNewTitles(outcome)).toEqual({ movies: 1, series: 1 });
        // An older main process says rows only: they count as before.
        expect(countXtreamNewTitles({ types: [catalog('movie', 2)] })).toEqual({
            movies: 2,
            series: 0,
        });
    });

    it('leaves out a catalog not downloaded, one kept by a guard, and counts nothing when nothing came', () => {
        expect(
            countXtreamNewTitles({
                types: [
                    { type: 'movie', downloaded: false },
                    catalog('series', 3, false),
                    catalog('movie', 1),
                    catalog('series', 0),
                ],
            })
        ).toEqual({ movies: 1, series: 0 });
        expect(countXtreamNewTitles({ types: [] })).toEqual({
            movies: 0,
            series: 0,
        });
        // Only channels: nothing to announce.
        expect(countXtreamNewTitles({ types: [catalog('live', 12)] })).toEqual({
            movies: 0,
            series: 0,
        });
        // Every applied catalog of a type adds up.
        expect(
            countXtreamNewTitles({
                types: [catalog('movie', 2), catalog('movie', 3)],
            })
        ).toEqual({ movies: 5, series: 0 });
    });

    it('says the films and the series, in the singular or the plural, the one alone or both, nothing when nothing is new', () => {
        const translate = {
            instant: (key: string, params?: Record<string, string | number>) =>
                params === undefined
                    ? key
                    : [key, ...Object.values(params)].join('|'),
        };
        const text = (movies: number, series: number) =>
            xtreamNewTitlesText(translate, { movies, series });

        expect(text(1, 0)).toBe(`${NEW}.MOVIES_ONE|1`);
        expect(text(3, 0)).toBe(`${NEW}.MOVIES_MANY|3`);
        expect(text(0, 1)).toBe(`${NEW}.SERIES_ONE|1`);
        expect(text(0, 4)).toBe(`${NEW}.SERIES_MANY|4`);
        expect(text(3, 1)).toBe(
            `${NEW}.BOTH|${NEW}.MOVIES_MANY|3|${NEW}.SERIES_ONE|1`
        );
        expect(text(1, 2)).toBe(
            `${NEW}.BOTH|${NEW}.MOVIES_ONE|1|${NEW}.SERIES_MANY|2`
        );
        expect(text(0, 0)).toBe('');
    });

    it('keeps the texts, the 15 s and the « Nouveautés » page that « Voir » opens', () => {
        expect(XTREAM_NEW_TITLES_KEYS).toBe(NEW);
        expect(XTREAM_NEW_TITLES_TOAST_MS).toBe(15_000);
        expect(XTREAM_NEW_TITLES_URL).toBe('/workspace/new-titles');
    });
});
