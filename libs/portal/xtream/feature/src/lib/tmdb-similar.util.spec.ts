import { TmdbRecommendation } from '@iptvnator/shared/interfaces';
import {
    warmCatalogTitleKeys,
    warmCatalogTitleKeysWhenIdle,
} from './catalog-title-keys.util';
import {
    buildCatalogTitleIndex,
    lookupCatalogRows,
    lookupCatalogTitle,
    matchRecommendationsToCatalog,
} from './tmdb-similar.util';

describe('matchRecommendationsToCatalog', () => {
    const rec = (
        tmdbId: number,
        title: string,
        posterUrl: string | null = null
    ): TmdbRecommendation => ({ tmdbId, title, year: null, posterUrl });

    const catalog = [
        {
            stream_id: 11,
            name: 'The Matrix Reloaded',
            category_id: '5',
            stream_icon: 'http://provider/reloaded.jpg',
        },
        {
            xtream_id: 22,
            title: 'EN - Inception (2010) 4K',
            category_id: 7,
            poster_url: 'http://provider/inception.jpg',
        },
        { stream_id: 33, name: 'Unrelated Movie', category_id: '5' },
    ];

    it('matches recommendations by normalized title', () => {
        const matched = matchRecommendationsToCatalog(
            [rec(603, 'The Matrix Reloaded'), rec(27205, 'Inception')],
            catalog
        );

        expect(matched).toEqual([
            {
                id: 11,
                categoryId: '5',
                title: 'The Matrix Reloaded',
                posterUrl: 'http://provider/reloaded.jpg',
                year: null,
            },
            {
                id: 22,
                categoryId: '7',
                title: 'EN - Inception (2010) 4K',
                posterUrl: 'http://provider/inception.jpg',
                year: null,
            },
        ]);
    });

    it('prefers the TMDB poster when available', () => {
        const matched = matchRecommendationsToCatalog(
            [rec(603, 'The Matrix Reloaded', 'https://tmdb/poster.jpg')],
            catalog
        );
        expect(matched[0].posterUrl).toBe('https://tmdb/poster.jpg');
    });

    it('drops recommendations without a catalog hit', () => {
        const matched = matchRecommendationsToCatalog(
            [rec(1, 'Movie Not In Catalog')],
            catalog
        );
        expect(matched).toEqual([]);
    });

    it('excludes the currently open item', () => {
        const matched = matchRecommendationsToCatalog(
            [rec(603, 'The Matrix Reloaded')],
            catalog,
            { excludeId: 11 }
        );
        expect(matched).toEqual([]);
    });

    it('respects the limit', () => {
        const matched = matchRecommendationsToCatalog(
            [rec(603, 'The Matrix Reloaded'), rec(27205, 'Inception')],
            catalog,
            { limit: 1 }
        );
        expect(matched).toHaveLength(1);
    });

    it('leaves out the rows another rail shows, before the limit counts (S2-16)', () => {
        const matched = matchRecommendationsToCatalog(
            [rec(603, 'The Matrix Reloaded'), rec(27205, 'Inception')],
            catalog,
            { excludeIds: new Set([11]), limit: 1 }
        );
        // The saga's film out, the next one still fills the rail.
        expect(matched.map((item) => item.id)).toEqual([22]);
    });

    it('handles empty inputs', () => {
        expect(matchRecommendationsToCatalog(undefined, catalog)).toEqual([]);
        expect(matchRecommendationsToCatalog([rec(1, 'Anything')], [])).toEqual(
            []
        );
    });
});

describe('two-tier year handling', () => {
    const rec = (
        tmdbId: number,
        title: string,
        year: number | null = null
    ): TmdbRecommendation => ({ tmdbId, title, year, posterUrl: null });

    const catalog = [
        { stream_id: 1, name: 'Blade Runner 2049', category_id: '9' },
        { stream_id: 2, name: 'The Matrix 1999', category_id: '9' },
    ];

    it('matches a title-year recommendation on the exact tier', () => {
        const matched = matchRecommendationsToCatalog(
            [rec(335984, 'Blade Runner 2049', 2017)],
            catalog
        );
        expect(matched.map((m) => m.id)).toEqual([1]);
    });

    it('rejects a year-incompatible base-tier match', () => {
        // "Blade Runner" (1982) must NOT claim the catalog's "Blade Runner 2049"
        const matched = matchRecommendationsToCatalog(
            [rec(78, 'Blade Runner', 1982)],
            catalog
        );
        expect(matched).toEqual([]);
    });

    it('accepts a year-compatible base-tier match', () => {
        const matched = matchRecommendationsToCatalog(
            [rec(603, 'The Matrix', 1999)],
            catalog
        );
        expect(matched.map((m) => m.id)).toEqual([2]);
    });
});

describe('buildCatalogTitleIndex / lookupCatalogTitle', () => {
    let index: ReturnType<typeof buildCatalogTitleIndex>;
    beforeEach(() => {
        index = buildCatalogTitleIndex([
            { stream_id: 1, name: 'Blade Runner 2049', category_id: '9' },
            { stream_id: 2, name: 'The Matrix 1999', category_id: '9' },
            { stream_id: 3, name: 'Heat', category_id: '9' },
        ]);
    });

    it('resolves exact titles including title-years', () => {
        expect(lookupCatalogTitle(index, 'Blade Runner 2049', 2017)?.id).toBe(
            1
        );
        expect(lookupCatalogTitle(index, 'Heat', 1995)?.id).toBe(3);
    });

    it('resolves year-tagged provider titles when years agree', () => {
        expect(lookupCatalogTitle(index, 'The Matrix', 1999)?.id).toBe(2);
    });

    it('rejects contradicting years on the stripped tier', () => {
        expect(lookupCatalogTitle(index, 'Blade Runner', 1982)).toBeNull();
    });

    it('is lenient when the credit year is unknown', () => {
        expect(lookupCatalogTitle(index, 'The Matrix', null)?.id).toBe(2);
    });

    it('takes the exact name before the one whose year was stripped', () => {
        const rows = buildCatalogTitleIndex([
            { stream_id: 7, name: 'Heat 1995', category_id: '9' },
            // No category: no sheet to open.
            { stream_id: 8, name: 'Heat' },
            { stream_id: 9, name: 'Heat', category_id: '9' },
        ]);
        expect(lookupCatalogTitle(rows, 'Heat', 1995)?.id).toBe(9);
        expect(lookupCatalogTitle(rows, 'Heat 1995', 1995)?.id).toBe(7);
    });

    // Idea 65: a platform's list shows every copy the provider has.
    it('gives every copy of a title, never the film of another year', () => {
        const rows = buildCatalogTitleIndex([
            { stream_id: 10, name: 'FR - Heat (1995) HQ', category_id: '9' },
            { stream_id: 7, name: 'Heat 1995', category_id: '9' },
            { stream_id: 8, name: 'FR - Heat 4K' },
            { stream_id: 9, name: 'Heat (2013)', category_id: '9' },
            { name: 'Heat', category_id: '9' },
        ]);
        // The copy marked « HQ » last, wherever the catalog lists it.
        expect(lookupCatalogRows(rows, 'Heat', 1995)).toEqual([8, 7, 10]);
        expect(lookupCatalogTitle(rows, 'Heat', 1995)?.id).toBe(7);
        expect(lookupCatalogRows(rows, 'Heat', 2013)).toEqual([8, 9]);
        expect(lookupCatalogRows(rows, 'Alien', 1979)).toEqual([]);
        expect(lookupCatalogRows(rows, '', null)).toEqual([]);
    });
});

// A bracketed release tag survives as the year of an EXACT hit: the
// normalized key strips the brackets, so « FR - Le temps des secrets (2022) »
// has the very key of the 2007 TV film TMDB recommends next to « Le Château de
// ma mère » (seen in the app on 23 Nov. 2026).
describe('bracketed release tags on the exact tier', () => {
    const rec = (
        tmdbId: number,
        title: string,
        year: number | null
    ): TmdbRecommendation => ({ tmdbId, title, year, posterUrl: null });

    const film2022 = {
        stream_id: 1,
        name: 'FR - Le temps des secrets (2022)',
        category_id: '9',
    };
    const telefilm2007 = {
        stream_id: 2,
        name: 'Le Temps des secrets (2007)',
        category_id: '9',
    };

    it('never lets a film claim the recommendation of another year', () => {
        expect(
            matchRecommendationsToCatalog(
                [rec(1, 'Le Temps des secrets', 2007)],
                [film2022]
            )
        ).toEqual([]);
    });

    it('takes the next row of that name when its year agrees', () => {
        const matched = matchRecommendationsToCatalog(
            [rec(1, 'Le Temps des secrets', 2007)],
            [film2022, telefilm2007]
        );
        expect(matched.map((m) => m.id)).toEqual([2]);
        // The copy marked « HQ » answers when no plain one does.
        const marked = {
            stream_id: 3,
            name: 'FR - Le temps des secrets (2022) HQ',
            category_id: '9',
        };
        for (const [rows, id] of [
            [[marked, film2022], 1],
            [[marked, telefilm2007], 3],
        ] as const) {
            expect(
                matchRecommendationsToCatalog(
                    [rec(2, 'Le Temps des secrets', 2022)],
                    rows
                ).map((m) => m.id)
            ).toEqual([id]);
        }
    });

    it('keeps the hit when the years agree, or when TMDB has none', () => {
        expect(
            matchRecommendationsToCatalog(
                [rec(2, 'Le Temps des secrets', 2022)],
                [film2022, telefilm2007]
            ).map((m) => m.id)
        ).toEqual([1]);
        expect(
            matchRecommendationsToCatalog(
                [rec(2, 'Le Temps des secrets', null)],
                [film2022]
            ).map((m) => m.id)
        ).toEqual([1]);
    });

    it('still reads a bare trailing year as part of an exact title', () => {
        expect(
            matchRecommendationsToCatalog(
                [rec(335984, 'Blade Runner 2049', 2017)],
                [{ stream_id: 3, name: 'Blade Runner 2049', category_id: '9' }]
            ).map((m) => m.id)
        ).toEqual([3]);
    });

    describe('lookupCatalogTitle', () => {
        let index: ReturnType<typeof buildCatalogTitleIndex>;
        beforeEach(() => {
            index = buildCatalogTitleIndex([
                { stream_id: 4, name: 'Dune (1984)', category_id: '9' },
                { stream_id: 5, name: 'EN - Dune (2021) 4K', category_id: '9' },
                { stream_id: 7, name: 'Heat 1995', category_id: '9' },
                { stream_id: 8, name: 'Heat 2026', category_id: '9' },
            ]);
        });

        it('finds the row of the right year among rows of one name', () => {
            expect(lookupCatalogTitle(index, 'Dune', 2021)?.id).toBe(5);
            expect(lookupCatalogTitle(index, 'Dune', 1984)?.id).toBe(4);
            expect(lookupCatalogTitle(index, 'Dune', 2000)).toBeNull();
            expect(lookupCatalogTitle(index, 'Dune', null)?.id).toBe(4);
        });

        it('keeps every year-tagged row of the base tier too', () => {
            expect(lookupCatalogTitle(index, 'Heat', 2026)?.id).toBe(8);
            expect(lookupCatalogTitle(index, 'Heat', 1995)?.id).toBe(7);
        });
    });
});

/**
 * C145 d (26 Nov 2026): a sheet that opens with its TMDB part matched its
 * Similar rail against the whole catalog before its first image, normalizing
 * every title again — 41 ms on Hugo's provider (Chromium trace, 03:58). Each
 * catalog's keys are now normalized once, and ahead when the app is idle.
 *
 * 5-FICHES-SEMBLABLES-SANS-RELIRE-LE-CATALOGUE-F4 (23 Dec 2026): each key keeps
 * its rows too, so neither the rail nor an actor's page walks the catalog.
 */
describe('catalog title keys, normalized once per catalog', () => {
    const rec = (title: string, year: number | null = null) =>
        ({ tmdbId: 1, title, year, posterUrl: null }) as TmdbRecommendation;

    /** A catalog whose rows count how often their title is read. */
    function countedCatalog(titles: string[]) {
        const reads = titles.map(() => 0);
        const rows = titles.map((title, index) => ({
            stream_id: index + 1,
            category_id: '5',
            get name() {
                reads[index] += 1;
                return title;
            },
        }));
        return { rows, reads };
    }

    /** The same catalog, and the rows taken from it, in order. */
    function watchedCatalog<T extends object>(rows: readonly T[]) {
        const taken: number[] = [];
        const catalog = new Proxy(rows, {
            get(target, key, receiver) {
                if (typeof key === 'string' && /^\d+$/.test(key)) {
                    taken.push(Number(key));
                }
                return Reflect.get(target, key, receiver);
            },
        });
        return { catalog, taken };
    }

    it('reads no title again on a later walk of the same catalog', () => {
        const { rows, reads } = countedCatalog([
            'Heat',
            'Dune (2021)',
            'Alien',
        ]);

        matchRecommendationsToCatalog([rec('Nothing Here')], rows);
        expect(reads).toEqual([1, 1, 1]);

        reads.fill(0);
        const matched = matchRecommendationsToCatalog(
            [rec('Dune', 2021), rec('Alien')],
            rows
        );
        expect(matched.map((item) => item.id)).toEqual([2, 3]);
        // Only the hits are read, for their name and their release tag.
        expect(reads[0]).toBe(0);

        reads.fill(0);
        const index = buildCatalogTitleIndex(rows);
        expect(lookupCatalogTitle(index, 'Heat')?.id).toBe(1);
        // The row found alone, for its release tag.
        expect(reads).toEqual([1, 0, 0]);
    });

    it('takes from a warmed catalog only the rows that can answer', () => {
        const row = (stream_id: number, name: string) => ({
            stream_id,
            name,
            category_id: '5',
            added: `17${stream_id}`,
        });
        const { catalog, taken } = watchedCatalog([
            row(1, 'Alien'),
            row(2, 'Dune (1984)'),
            row(3, 'Heat 1995'),
            row(4, 'EN - Ronin'),
            row(5, 'Dune (2021)'),
            row(6, 'Alien'),
        ]);
        const wanted = [
            rec('Dune', 2021),
            rec('Heat', 1995),
            { ...rec('Un film', 1998), originalTitle: 'Ronin' },
        ];
        const ids = () =>
            matchRecommendationsToCatalog(wanted, catalog).map(({ id }) => id);

        // Before the warm-up, every row; the same answer after it.
        expect(ids()).toEqual([5, 3, 4]);
        expect(new Set(taken).size).toBe(6);
        expect(warmCatalogTitleKeys(catalog, () => 50)).toBe(true);

        taken.length = 0;
        expect(ids()).toEqual([5, 3, 4]);
        expect(taken).toEqual([1, 2, 3, 4]);

        // An actor's page: nothing to build, and one row per title.
        taken.length = 0;
        const filing = jest.spyOn(Map.prototype, 'set');
        const index = buildCatalogTitleIndex(catalog);
        const filed = filing.mock.calls.length;
        filing.mockRestore();
        expect([filed, taken]).toEqual([0, []]);
        expect(lookupCatalogTitle(index, 'Heat', 1995)).toEqual({
            id: 3,
            categoryId: '5',
            added: '173',
        });
        expect(new Set(taken)).toEqual(new Set([2]));
    });

    it('goes on from the filed rows to those the warm-up has not reached', () => {
        const names = Array.from({ length: 100 }, (_, i) => `Film ${i}`);
        names[10] = 'Dune (1984)';
        names[70] = 'Heat';
        names[80] = 'Dune (2021)';
        names[90] = 'Heat';
        const { rows } = countedCatalog(names);
        const { catalog, taken } = watchedCatalog(rows);
        let left = 5;
        warmCatalogTitleKeys(catalog, () => {
            const now = left;
            left = 0;
            return now;
        });

        taken.length = 0;
        const matched = matchRecommendationsToCatalog(
            [rec('Heat'), rec('Dune', 2021)],
            catalog
        );
        expect(matched.map(({ id }) => id)).toEqual([71, 81]);
        // Row 10, filed under « Dune », then 64 to 80: both have their row.
        expect(new Set(taken)).toEqual(
            new Set([10, ...Array.from({ length: 17 }, (_, i) => 64 + i)])
        );
    });

    it('matches a new catalog by its own titles', () => {
        const first = [{ stream_id: 1, name: 'Heat', category_id: '5' }];
        const second = [{ stream_id: 2, name: 'Alien', category_id: '5' }];

        expect(
            matchRecommendationsToCatalog([rec('Heat')], first).map(
                (item) => item.id
            )
        ).toEqual([1]);
        expect(matchRecommendationsToCatalog([rec('Heat')], second)).toEqual(
            []
        );
        expect(
            matchRecommendationsToCatalog([rec('Alien')], second).map(
                (item) => item.id
            )
        ).toEqual([2]);
    });

    it('still stops its walk once every wanted title has a row', () => {
        const { rows, reads } = countedCatalog(['Heat', 'Alien', 'Dune']);

        matchRecommendationsToCatalog([rec('Heat')], rows);

        expect(reads.slice(1)).toEqual([0, 0]);
    });

    it('warms a catalog while time is left, and goes on later', () => {
        const titles = Array.from({ length: 200 }, (_, i) => `Film ${i}`);
        const { rows, reads } = countedCatalog(titles);
        let left = 5;

        // One look at the time per 64 titles: 5 ms, then none.
        expect(
            warmCatalogTitleKeys(rows, () => {
                const now = left;
                left = 0;
                return now;
            })
        ).toBe(false);
        expect(reads.filter((n) => n === 1)).toHaveLength(64);
        expect(reads.filter((n) => n === 0)).toHaveLength(136);

        expect(warmCatalogTitleKeys(rows, () => 50)).toBe(true);
        expect(reads.every((n) => n === 1)).toBe(true);

        reads.fill(0);
        matchRecommendationsToCatalog([rec('Nothing Here')], rows);
        expect(reads.every((n) => n === 0)).toBe(true);
    });

    describe('warmCatalogTitleKeysWhenIdle', () => {
        function fakeIdle() {
            const queue = new Map<number, (timeLeft: () => number) => void>();
            let last = 0;
            return {
                queue,
                idle: {
                    request: (work: (timeLeft: () => number) => void) => {
                        last += 1;
                        queue.set(last, work);
                        return last;
                    },
                    cancel: (handle: number) => queue.delete(handle),
                },
                /** Runs the next idle period, with `ms` left in it. */
                run(ms: number) {
                    const [handle, work] = [...queue][0];
                    queue.delete(handle);
                    let left = ms;
                    work(() => {
                        const now = left;
                        left = Math.max(0, left - 2);
                        return now;
                    });
                },
            };
        }

        it('warms each catalog over idle periods, one after the other', () => {
            const movies = countedCatalog(
                Array.from({ length: 150 }, (_, i) => `Film ${i}`)
            );
            const series = countedCatalog(['Show A', 'Show B']);
            const fake = fakeIdle();

            warmCatalogTitleKeysWhenIdle([movies.rows, series.rows], fake.idle);
            expect(movies.reads.every((n) => n === 0)).toBe(true);
            expect(fake.queue.size).toBe(1);

            // 3 ms left: 64 titles; then 1 ms, too few for more.
            fake.run(3);
            expect(movies.reads.filter((n) => n === 1).length).toBe(64);
            expect(fake.queue.size).toBe(1);

            fake.run(50);
            expect(movies.reads.every((n) => n === 1)).toBe(true);
            expect(series.reads).toEqual([1, 1]);
            expect(fake.queue.size).toBe(0);
        });

        it('stops when told, and asks nothing for empty catalogs', () => {
            const movies = countedCatalog(['Heat', 'Alien']);
            const fake = fakeIdle();

            const stop = warmCatalogTitleKeysWhenIdle([movies.rows], fake.idle);
            stop();
            expect(fake.queue.size).toBe(0);
            expect(movies.reads).toEqual([0, 0]);

            warmCatalogTitleKeysWhenIdle([[], []], fake.idle);
            expect(fake.queue.size).toBe(0);
        });
    });
});

/**
 * C294: the catalog files El Camino under its original title, TMDB gives its
 * French one — the creator rail of Breaking Bad missed it.
 */
describe('original title', () => {
    const stream = {
        stream_id: 77,
        name: 'EN - El Camino: A Breaking Bad Movie',
        category_id: '5',
    };
    const rec = {
        tmdbId: 559969,
        title: 'El Camino : Un film Breaking Bad',
        originalTitle: 'El Camino: A Breaking Bad Movie',
        year: 2019,
        posterUrl: null,
    };
    const fr = {
        stream_id: 78,
        name: 'FR - El Camino : Un film Breaking Bad',
        category_id: '5',
    };

    const item = (
        tmdbId: number,
        title: string,
        originalTitle: string | undefined,
        year: number | null = null,
        posterUrl: string | null = null
    ): TmdbRecommendation => ({
        tmdbId,
        title,
        originalTitle,
        year,
        posterUrl,
    });
    const row = (id: number, name: string) => ({
        stream_id: id,
        name,
        category_id: '5',
    });

    it('takes the row its original title names when the French title finds none', () => {
        expect(
            matchRecommendationsToCatalog([rec], [stream], {}).map((i) => i.id)
        ).toEqual([77]);
    });

    it('fills that item like a French match, the same on every call', () => {
        const poster = 'https://tmdb/el-camino.jpg';
        const catalog = [row(1, 'FR - Breaking Bad'), stream];
        const match = () =>
            matchRecommendationsToCatalog(
                [{ ...rec, posterUrl: poster }],
                catalog
            );

        expect(match()).toEqual([
            {
                id: 77,
                categoryId: '5',
                title: 'EN - El Camino: A Breaking Bad Movie',
                posterUrl: poster,
                year: 2019,
            },
        ]);
        expect(match()).toEqual(match());
    });

    it('finds nothing without an original title, as before', () => {
        expect(
            matchRecommendationsToCatalog(
                [{ ...rec, originalTitle: undefined }],
                [stream],
                {}
            )
        ).toEqual([]);
    });

    it('behaves as before when the original title is the French one once normalized', () => {
        const catalog = [
            row(1, 'EN - Inception (2010) 4K'),
            row(2, 'FR - Heat'),
        ];
        const withOriginal = [
            item(27205, 'Inception', 'INCEPTION', 2010),
            item(949, 'Heat', 'Heat', 1995),
        ];
        const without = withOriginal.map((recommendation) => ({
            ...recommendation,
            originalTitle: undefined,
        }));

        const matched = matchRecommendationsToCatalog(withOriginal, catalog);
        expect(matched.map((m) => m.id)).toEqual([1, 2]);
        expect(matched).toEqual(
            matchRecommendationsToCatalog(without, catalog)
        );
    });

    it('never walks further for an original title once every French title has a row', () => {
        const reads = [0, 0, 0];
        const rows = ['FR - Heat', 'EN - Heat Original', 'Alien'].map(
            (title, index) => ({
                stream_id: index + 1,
                category_id: '5',
                get name() {
                    reads[index] += 1;
                    return title;
                },
            })
        );

        expect(
            matchRecommendationsToCatalog(
                [item(949, 'Heat', 'Heat Original')],
                rows
            ).map((m) => m.id)
        ).toEqual([1]);
        expect(reads.slice(1)).toEqual([0, 0]);
    });

    it('lets the French title win over the original title, in either catalog order', () => {
        // the French title wins over the original title when both match different streams
        expect(
            matchRecommendationsToCatalog([rec], [stream, fr], {}).map(
                (i) => i.id
            )
        ).toEqual([78]);
        expect(
            matchRecommendationsToCatalog([rec], [fr, stream]).map((m) => m.id)
        ).toEqual([78]);
    });

    it("gives a row to the French title naming it, never to another's original title", () => {
        const alpha = item(1, 'Alpha', 'Beta', 2010, 'https://tmdb/alpha.jpg');
        const beta = item(2, 'Beta', undefined, 2010, 'https://tmdb/beta.jpg');
        const catalog = [row(10, 'FR - Beta'), row(11, 'EN - Beta')];

        expect(
            matchRecommendationsToCatalog([alpha, beta], catalog).map((m) => [
                m.id,
                m.posterUrl,
            ])
        ).toEqual([[10, 'https://tmdb/beta.jpg']]);
    });

    it('never gives an original title a row named like a French title', () => {
        const sequel = item(335984, 'Blade Runner 2049', undefined, 2017);
        // TMDB without a year: no year rule can tell the films apart
        const yearless = item(78, 'Le Coureur', 'Blade Runner', null);
        // The sequel again, in another category: its base key is
        // "blade runner", but its title is the sequel's French title
        const catalog = [
            row(1, 'FR - Blade Runner 2049'),
            row(2, 'EN - Blade Runner 2049'),
        ];

        expect(
            matchRecommendationsToCatalog([sequel, yearless], catalog).map(
                (m) => m.id
            )
        ).toEqual([1]);
    });

    it('lets two recommendations of one original title share no row', () => {
        const first = item(1, 'Le Roi', 'The King', 2019, 'https://tmdb/1.jpg');
        const second = item(2, 'Le Monarque', 'The King', 2019);
        const catalog = [row(5, 'EN - The King'), row(6, 'FR - The King')];

        expect(
            matchRecommendationsToCatalog([first, second], catalog).map((m) => [
                m.id,
                m.posterUrl,
            ])
        ).toEqual([[5, 'https://tmdb/1.jpg']]);
    });

    it('applies the year rules to the original title too', () => {
        const titled = item(7, 'Un titre français', 'Original Name', 2019);
        const ids = (...names: string[]) =>
            matchRecommendationsToCatalog(
                [titled],
                names.map((name, index) => row(index + 1, name))
            ).map((m) => m.id);

        // A release tag of another year: another film of that name
        expect(ids('EN - Original Name (2005)')).toEqual([]);
        // A stripped trailing year must agree too (base tier)
        expect(ids('Original Name 2005')).toEqual([]);
        expect(ids('EN - Original Name (2019)')).toEqual([1]);
        expect(ids('Original Name 2019')).toEqual([1]);
        // A later row of that name may still be the right one
        expect(
            ids('EN - Original Name (2005)', 'EN - Original Name (2019)')
        ).toEqual([2]);
    });

    it('finds nothing by an original title in another script, and breaks nothing', () => {
        const chihiro = item(
            129,
            'Le Voyage de Chihiro',
            '千と千尋の神隠し',
            2001
        );
        const catalog = [
            row(1, 'EN - Spirited Away'),
            row(2, 'FR - Le Château ambulant'),
        ];

        expect(matchRecommendationsToCatalog([chihiro], catalog)).toEqual([]);
        expect(
            matchRecommendationsToCatalog(
                [chihiro, rec],
                [...catalog, stream]
            ).map((m) => m.id)
        ).toEqual([77]);
    });

    it('keeps limit, excludeId and excludeIds for original-title rows', () => {
        const fordFerrari = item(359724, 'Le Mans 66', 'Ford v Ferrari', 2019);
        const catalog = [stream, row(88, 'EN - Ford v Ferrari')];
        const ids = (
            options: Parameters<typeof matchRecommendationsToCatalog>[2]
        ) =>
            matchRecommendationsToCatalog(
                [rec, fordFerrari],
                catalog,
                options
            ).map((m) => m.id);

        expect(ids({})).toEqual([77, 88]);
        expect(ids({ limit: 1 })).toEqual([77]);
        expect(ids({ excludeId: 77 })).toEqual([88]);
        expect(ids({ excludeIds: new Set([88]) })).toEqual([77]);
    });
});
