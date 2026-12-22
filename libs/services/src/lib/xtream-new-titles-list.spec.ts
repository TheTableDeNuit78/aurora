import type {
    XtreamCatalogUpdateOutcome,
    XtreamCatalogUpdateTypeOutcome,
} from '@iptvnator/shared/interfaces';
import {
    keepXtreamNewTitles,
    readXtreamNewTitlesList,
    XTREAM_NEW_TITLES_LIST_EVENT,
    XTREAM_NEW_TITLES_LIST_KEY,
    XTREAM_NEW_TITLES_LIST_MAX,
    xtreamNewTitleIds,
} from './xtream-new-titles-list';

type Read = Extract<XtreamCatalogUpdateTypeOutcome, { downloaded: true }>;

/** One catalog read and applied, with the titles it added. */
function catalog(
    type: 'live' | 'movie' | 'series',
    addedIds: number[],
    applied = true
): Read {
    return {
        type,
        downloaded: true,
        success: true,
        applied,
        added: addedIds.length,
        addedIds,
        updated: 0,
        removed: 0,
        categoriesAdded: 0,
        categoriesRenamed: 0,
        categoriesRemoved: 0,
    };
}

/** A `localStorage` of its own, as the page and the runtime meet it. */
function memoryStorage() {
    const values = new Map<string, string>();
    return {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: jest.fn((key: string, value: string) => {
            values.set(key, value);
        }),
    };
}

describe('the « Nouveautés » list (3R-NOUVEAUTES-ECRAN, C371 2 b)', () => {
    it('takes the films and series an applied update added, never the channels nor a catalog a guard kept', () => {
        const outcome: XtreamCatalogUpdateOutcome = {
            types: [
                catalog('live', [1, 2, 3]),
                catalog('movie', [11, 12]),
                catalog('series', [21]),
            ],
        };
        expect(xtreamNewTitleIds(outcome)).toEqual({
            movies: [11, 12],
            series: [21],
        });
        expect(
            xtreamNewTitleIds({
                types: [catalog('movie', [11], false), catalog('series', [])],
            })
        ).toEqual({ movies: [], series: [] });
        // An older main process says no ids: nothing to keep.
        const without: Read = {
            ...catalog('movie', [11]),
            addedIds: undefined,
        };
        expect(xtreamNewTitleIds({ types: [without] })).toEqual({
            movies: [],
            series: [],
        });
    });

    it('a pass of its own replaces the list; a pass that joins the message adds its titles first, each once', () => {
        const storage = memoryStorage();
        keepXtreamNewTitles(
            storage,
            [{ playlistId: 'a', movies: [1, 2], series: [5] }],
            false,
            100
        );
        keepXtreamNewTitles(
            storage,
            [
                { playlistId: 'a', movies: [3, 2], series: [] },
                { playlistId: 'b', movies: [], series: [9] },
            ],
            true,
            200
        );
        expect(readXtreamNewTitlesList(storage)).toEqual({
            at: 200,
            accounts: [
                { playlistId: 'a', movies: [3, 2, 1], series: [5] },
                { playlistId: 'b', movies: [], series: [9] },
            ],
        });

        keepXtreamNewTitles(
            storage,
            [{ playlistId: 'b', movies: [7], series: [] }],
            false,
            300
        );
        expect(readXtreamNewTitlesList(storage)).toEqual({
            at: 300,
            accounts: [{ playlistId: 'b', movies: [7], series: [] }],
        });
    });

    it('an update without new titles keeps the list, and says nothing', () => {
        const storage = memoryStorage();
        const heard = jest.fn();
        globalThis.addEventListener(XTREAM_NEW_TITLES_LIST_EVENT, heard);
        keepXtreamNewTitles(
            storage,
            [{ playlistId: 'a', movies: [1], series: [] }],
            false,
            100
        );
        expect(heard).toHaveBeenCalledTimes(1);

        keepXtreamNewTitles(
            storage,
            [{ playlistId: 'a', movies: [], series: [] }],
            false,
            200
        );
        keepXtreamNewTitles(storage, [], false, 300);
        globalThis.removeEventListener(XTREAM_NEW_TITLES_LIST_EVENT, heard);

        expect(heard).toHaveBeenCalledTimes(1);
        expect(storage.setItem).toHaveBeenCalledTimes(1);
        expect(readXtreamNewTitlesList(storage)?.at).toBe(100);
    });

    it(`keeps at most ${XTREAM_NEW_TITLES_LIST_MAX} titles of a kind per account, the newest`, () => {
        const storage = memoryStorage();
        const many = Array.from({ length: 280 }, (_, index) => index + 1);
        const more = Array.from({ length: 50 }, (_, index) => 1000 + index);
        keepXtreamNewTitles(
            storage,
            [{ playlistId: 'a', movies: many, series: [] }],
            false
        );
        keepXtreamNewTitles(
            storage,
            [{ playlistId: 'a', movies: more, series: [] }],
            true
        );
        const movies = readXtreamNewTitlesList(storage)?.accounts[0].movies;
        expect(movies).toHaveLength(XTREAM_NEW_TITLES_LIST_MAX);
        expect(movies?.slice(0, 51)).toEqual([...more, 1]);
        expect(movies?.[XTREAM_NEW_TITLES_LIST_MAX - 1]).toBe(250);
    });

    it('a full storage keeps the list as it was, and never throws', () => {
        const storage = memoryStorage();
        keepXtreamNewTitles(
            storage,
            [{ playlistId: 'a', movies: [1], series: [] }],
            false,
            100
        );
        storage.setItem.mockImplementation(() => {
            throw new DOMException('full', 'QuotaExceededError');
        });
        const heard = jest.fn();
        globalThis.addEventListener(XTREAM_NEW_TITLES_LIST_EVENT, heard);
        expect(() =>
            keepXtreamNewTitles(
                storage,
                [{ playlistId: 'a', movies: [2], series: [] }],
                false,
                200
            )
        ).not.toThrow();
        globalThis.removeEventListener(XTREAM_NEW_TITLES_LIST_EVENT, heard);

        expect(heard).not.toHaveBeenCalled();
        expect(readXtreamNewTitlesList(storage)?.accounts).toEqual([
            { playlistId: 'a', movies: [1], series: [] },
        ]);
        expect(() =>
            keepXtreamNewTitles(
                null,
                [{ playlistId: 'a', movies: [1], series: [] }],
                false
            )
        ).not.toThrow();
    });

    it('reads nothing from a list it cannot trust', () => {
        const storage = memoryStorage();
        expect(readXtreamNewTitlesList(storage)).toBeNull();
        expect(readXtreamNewTitlesList(null)).toBeNull();
        for (const raw of [
            '{',
            'null',
            '{"accounts":[]}',
            '{"at":1,"accounts":{}}',
            '{"at":1,"accounts":[{"playlistId":"a","movies":["7"],"series":[]}]}',
            '{"at":1,"accounts":[{"movies":[],"series":[]}]}',
        ]) {
            storage.setItem(XTREAM_NEW_TITLES_LIST_KEY, raw);
            expect(readXtreamNewTitlesList(storage)).toBeNull();
        }
    });
});
