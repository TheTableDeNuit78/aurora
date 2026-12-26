import { TestBed } from '@angular/core/testing';
import { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import {
    CatalogTitleMatchService,
    TITLE_MATCH_REQUEST_SIZE,
    TITLE_MATCH_TITLE_LIMIT,
    groupTitleMatchesByKey,
    pickTitleMatch,
    setLocalTitleMatcher,
} from './catalog-title-match.service';

describe('catalog title matching', () => {
    const match = (
        overrides: Partial<CatalogTitleMatch> = {}
    ): CatalogTitleMatch => ({
        queryTitle: 'Dune',
        playlistId: 'pl-1',
        playlistName: 'My Portal',
        categoryId: 7,
        xtreamId: 1,
        type: 'movie',
        trailingYear: null,
        ...overrides,
    });

    const pick = (
        lookup: {
            titles: string[];
            year: number | null;
            type?: 'movie' | 'series';
        },
        matches: CatalogTitleMatch[]
    ) =>
        pickTitleMatch(
            { type: lookup.type ?? 'movie', ...lookup },
            groupTitleMatchesByKey(matches)
        );

    describe('groupTitleMatchesByKey', () => {
        it('keeps every row sharing a key, in worker order', () => {
            const first = match({ trailingYear: 1984, xtreamId: 84 });
            const second = match({ trailingYear: 2021, xtreamId: 21 });

            expect(groupTitleMatchesByKey([first, second])).toEqual(
                new Map([['movie:dune', [first, second]]])
            );
        });

        it('separates the same title across media types', () => {
            const movie = match({ type: 'movie' });
            const series = match({ type: 'series' });

            expect([...groupTitleMatchesByKey([movie, series]).keys()]).toEqual(
                ['movie:dune', 'series:dune']
            );
        });
    });

    describe('pickTitleMatch', () => {
        it('prefers the row whose stripped year is the lookup year', () => {
            const picked = pick({ titles: ['Dune'], year: 2021 }, [
                match({ trailingYear: 1984, xtreamId: 84 }),
                match({ trailingYear: 2021, xtreamId: 21 }),
            ]);

            expect(picked?.xtreamId).toBe(21);
        });

        it('prefers the exact-year row over an untagged one', () => {
            // An untagged row merely fails to contradict the lookup; a row
            // carrying the year is positive evidence for this exact film.
            const picked = pick({ titles: ['Dune'], year: 2021 }, [
                match({ trailingYear: null, xtreamId: 7 }),
                match({ trailingYear: 2021, xtreamId: 21 }),
            ]);

            expect(picked?.xtreamId).toBe(21);
        });

        it('prefers an untagged row over a merely year-compatible one', () => {
            // No row states 2021. An untagged "Dune" does not contradict
            // the lookup at all, while a "Dune 2020" only survives on the
            // one-year drift — so the untagged row outranks it.
            const picked = pick({ titles: ['Dune'], year: 2021 }, [
                match({ trailingYear: 2020, xtreamId: 20 }),
                match({ trailingYear: null, xtreamId: 7 }),
            ]);

            expect(picked?.xtreamId).toBe(7);
        });

        it('prefers an untagged row when the lookup year is unknown', () => {
            const picked = pick({ titles: ['Dune'], year: null }, [
                match({ trailingYear: 1984, xtreamId: 84 }),
                match({ trailingYear: null, xtreamId: 7 }),
            ]);

            expect(picked?.xtreamId).toBe(7);
        });

        it('rejects every year-incompatible row', () => {
            expect(
                pick({ titles: ['Blade Runner'], year: 1982 }, [
                    match({ queryTitle: 'Blade Runner', trailingYear: 2049 }),
                ])
            ).toBeNull();
        });

        it('accepts a one-year drift', () => {
            expect(
                pick({ titles: ['Dune'], year: 2021 }, [
                    match({ trailingYear: 2020, xtreamId: 20 }),
                ])?.xtreamId
            ).toBe(20);
        });

        it('does not match across media types', () => {
            expect(
                pick({ titles: ['Dune'], year: 2021, type: 'series' }, [
                    match({ type: 'movie', trailingYear: 2021 }),
                ])
            ).toBeNull();
        });

        it('ranks by evidence across aliases, not by alias order', () => {
            // The localized title finds only an untagged row while the
            // original-title alias holds the row carrying the lookup's own
            // year — the better evidence must win regardless of which
            // alias found it.
            const picked = pick(
                { titles: ['The Hunt', 'Jagten'], year: 2012 },
                [
                    match({
                        queryTitle: 'The Hunt',
                        trailingYear: null,
                        xtreamId: 1,
                    }),
                    match({
                        queryTitle: 'Jagten',
                        trailingYear: 2012,
                        xtreamId: 2,
                    }),
                ]
            );

            expect(picked?.xtreamId).toBe(2);
        });

        it('falls back to the alias when the first alias is incompatible', () => {
            const picked = pick(
                { titles: ['The Hunt', 'Jagten'], year: 2012 },
                [
                    match({
                        queryTitle: 'The Hunt',
                        trailingYear: 2020,
                        xtreamId: 1,
                    }),
                    match({
                        queryTitle: 'Jagten',
                        trailingYear: null,
                        xtreamId: 2,
                    }),
                ]
            );

            expect(picked?.xtreamId).toBe(2);
        });

        it('breaks ties inside a tier by alias order', () => {
            const picked = pick(
                { titles: ['The Hunt', 'Jagten'], year: 2012 },
                [
                    match({
                        queryTitle: 'Jagten',
                        trailingYear: null,
                        xtreamId: 2,
                    }),
                    match({
                        queryTitle: 'The Hunt',
                        trailingYear: null,
                        xtreamId: 1,
                    }),
                ]
            );

            expect(picked?.xtreamId).toBe(1);
        });

        it('returns null when nothing matched the title at all', () => {
            expect(
                pick({ titles: ['Unmatched'], year: null }, [match()])
            ).toBeNull();
        });

        // An exact hit carries no year from the worker or the phone: the
        // row's bracketed release tag decides (Woody Harrelson's 2016 « Le
        // Duel » took « FR - The Duel (2024) » by its original title, in
        // Hugo's base, 10 Dec 2026).
        it('rejects an exact hit whose bracketed tag contradicts the year', () => {
            expect(
                pick({ titles: ['Le Duel', 'The Duel'], year: 2016 }, [
                    match({
                        queryTitle: 'The Duel',
                        catalogTitle: 'FR - The Duel (2024)',
                    }),
                ])
            ).toBeNull();
        });

        it('takes an exact hit tagged with the lookup year first', () => {
            const picked = pick({ titles: ['The Odyssey'], year: 2026 }, [
                match({ queryTitle: 'The Odyssey', xtreamId: 1 }),
                match({
                    queryTitle: 'The Odyssey',
                    catalogTitle: 'FR - The Odyssey (2026)',
                    xtreamId: 2,
                }),
            ]);

            expect(picked?.xtreamId).toBe(2);
        });

        it('reads no tag in a year that belongs to the name', () => {
            expect(
                pick({ titles: ['Blade Runner 2049'], year: 2017 }, [
                    match({
                        queryTitle: 'Blade Runner 2049',
                        catalogTitle: 'EN - Blade Runner 2049',
                    }),
                ])?.xtreamId
            ).toBe(1);
        });

        it('keeps the worker year of a year-stripped hit', () => {
            expect(
                pick({ titles: ['Dune'], year: 2021 }, [
                    match({ trailingYear: 1984, catalogTitle: 'Dune (2021)' }),
                ])
            ).toBeNull();
        });
    });
});

// The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19): nothing
// withholds the worker's matches, nor filters cached ones at read time.
describe('CatalogTitleMatchService without the parental lock', () => {
    afterEach(() => {
        delete (window as { electron?: unknown }).electron;
    });

    it('asks the worker and keeps every match it returns', async () => {
        const film = {
            queryTitle: 'Dune',
            playlistId: 'pl-1',
            playlistName: 'Portal',
            categoryId: 7,
            xtreamId: 1,
            type: 'movie' as const,
            trailingYear: null,
        };
        const show = { ...film, type: 'series' as const, xtreamId: 2 };
        const dbMatchTitles = jest.fn().mockResolvedValue([film, show]);
        (window as { electron?: unknown }).electron = { dbMatchTitles };
        TestBed.configureTestingModule({});
        const service = TestBed.inject(CatalogTitleMatchService);

        await expect(service.matchTitles(['Dune'])).resolves.toEqual([
            film,
            show,
        ]);
        expect(dbMatchTitles).toHaveBeenCalledTimes(1);
        expect('visibleMatches' in service).toBe(false);
    });
});

describe('CatalogTitleMatchService requests', () => {
    const match = (queryTitle: string) => ({
        queryTitle,
        playlistId: 'pl-1',
        playlistName: 'Portal',
        categoryId: 7,
        xtreamId: 1,
        type: 'movie' as const,
        trailingYear: null,
    });
    const titles = (count: number) =>
        Array.from({ length: count }, (_, index) => `Title ${index}`);

    function setUp(dbMatchTitles: jest.Mock) {
        (window as { electron?: unknown }).electron = { dbMatchTitles };
        TestBed.configureTestingModule({});
        return TestBed.inject(CatalogTitleMatchService);
    }

    afterEach(() => {
        delete (window as { electron?: unknown }).electron;
    });

    it('asks in small requests, one after another, and keeps the result order', async () => {
        let inFlight = 0;
        let maxInFlight = 0;
        const dbMatchTitles = jest.fn(async (batch: string[]) => {
            inFlight++;
            maxInFlight = Math.max(maxInFlight, inFlight);
            await Promise.resolve();
            inFlight--;
            return batch.map(match);
        });
        const service = setUp(dbMatchTitles);

        const count = TITLE_MATCH_REQUEST_SIZE * 2 + 3;
        const result = await service.matchTitles(titles(count));

        expect(dbMatchTitles.mock.calls.map(([batch]) => batch.length)).toEqual(
            [TITLE_MATCH_REQUEST_SIZE, TITLE_MATCH_REQUEST_SIZE, 3]
        );
        expect(maxInFlight).toBe(1);
        expect(result.map(({ queryTitle }) => queryTitle)).toEqual(
            titles(count)
        );
    });

    it('drops duplicates and blanks and keeps the overall title cap', async () => {
        const dbMatchTitles = jest.fn(async (batch: string[]) =>
            batch.map(match)
        );
        const service = setUp(dbMatchTitles);

        await service.matchTitles([
            'Dune',
            ' ',
            'Dune',
            ...titles(TITLE_MATCH_TITLE_LIMIT + 5),
        ]);

        const sent = dbMatchTitles.mock.calls.flatMap(([batch]) => batch);
        expect(sent).toHaveLength(TITLE_MATCH_TITLE_LIMIT);
        expect(sent[0]).toBe('Dune');
        expect(new Set(sent).size).toBe(sent.length);
    });

    it('answers nothing when one request fails, and stops asking', async () => {
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        const dbMatchTitles = jest
            .fn()
            .mockImplementationOnce(async (batch: string[]) => batch.map(match))
            .mockRejectedValueOnce(new Error('worker gone'));
        const service = setUp(dbMatchTitles);

        await expect(
            service.matchTitles(titles(TITLE_MATCH_REQUEST_SIZE * 3))
        ).resolves.toEqual([]);

        expect(dbMatchTitles).toHaveBeenCalledTimes(2);

        // Who asks whether the library was read is told it was not.
        dbMatchTitles.mockRejectedValueOnce(new Error('worker gone'));
        await expect(service.lookUpTitles(['Dune'])).resolves.toBeNull();
        dbMatchTitles.mockResolvedValueOnce([]);
        await expect(service.lookUpTitles(['Dune'])).resolves.toEqual([]);
        warn.mockRestore();
    });
});

// 3R-TEL-ACCUEIL-TMDB-F5: a phone matches the catalogs it keeps.
describe('CatalogTitleMatchService on a phone', () => {
    const match = (queryTitle: string) => ({
        queryTitle,
        playlistId: 'pl-1',
        playlistName: 'Portal',
        categoryId: 7,
        xtreamId: 1,
        type: 'movie' as const,
        trailingYear: null,
    });

    function service(): CatalogTitleMatchService {
        TestBed.configureTestingModule({});
        return TestBed.inject(CatalogTitleMatchService);
    }

    afterEach(() => {
        setLocalTitleMatcher(null);
        delete (window as { electron?: unknown }).electron;
    });

    it('is unavailable with neither the worker nor a matcher', async () => {
        const matching = service();
        expect(matching.isAvailable).toBe(false);
        await expect(matching.matchTitles(['Dune'])).resolves.toEqual([]);
    });

    it('asks its matcher once, with the distinct titles, under the cap', async () => {
        const matcher = jest.fn(async (titles: readonly string[]) =>
            titles.map(match)
        );
        setLocalTitleMatcher(matcher);
        const matching = service();

        expect(matching.isAvailable).toBe(true);
        const asked = [
            'Dune',
            ' ',
            'Dune',
            ...Array.from(
                { length: TITLE_MATCH_TITLE_LIMIT + 5 },
                (_, index) => `Title ${index}`
            ),
        ];
        const result = await matching.matchTitles(asked);

        expect(matcher).toHaveBeenCalledTimes(1);
        const [sent] = matcher.mock.calls[0];
        expect(sent).toHaveLength(TITLE_MATCH_TITLE_LIMIT);
        expect(sent[0]).toBe('Dune');
        expect(sent[1]).toBe('Title 0');
        expect(result.map(({ queryTitle }) => queryTitle)).toEqual(sent);
    });

    it('answers nothing when its matcher fails', async () => {
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        setLocalTitleMatcher(jest.fn().mockRejectedValue(new Error('gone')));

        const matching = service();
        await expect(matching.matchTitles(['Dune'])).resolves.toEqual([]);
        await expect(matching.lookUpTitles(['Dune'])).resolves.toBeNull();
        expect(warn).toHaveBeenCalledWith(
            'Title matching on this device failed:',
            expect.objectContaining({ message: 'gone' })
        );
        warn.mockRestore();
    });

    it('lets the PC worker answer first when both are there', async () => {
        const matcher = jest.fn();
        setLocalTitleMatcher(matcher);
        const dbMatchTitles = jest.fn(async (batch: string[]) =>
            batch.map(match)
        );
        (window as { electron?: unknown }).electron = { dbMatchTitles };

        await expect(service().matchTitles(['Dune'])).resolves.toEqual([
            match('Dune'),
        ]);
        expect(matcher).not.toHaveBeenCalled();
    });

    it('asks nothing for no title', async () => {
        const matcher = jest.fn();
        setLocalTitleMatcher(matcher);

        await expect(service().matchTitles([])).resolves.toEqual([]);
        expect(matcher).not.toHaveBeenCalled();
    });

    it('is unavailable again once its matcher is taken away', () => {
        setLocalTitleMatcher(jest.fn());
        setLocalTitleMatcher(null);
        expect(service().isAvailable).toBe(false);
    });

    it('asks its device whether it may match, at each use', async () => {
        const matcher = jest.fn(async (titles: readonly string[]) =>
            titles.map(match)
        );
        let served = false;
        setLocalTitleMatcher(matcher, () => served);
        const matching = service();

        expect(matching.isAvailable).toBe(false);
        await expect(matching.matchTitles(['Dune'])).resolves.toEqual([]);
        expect(matcher).not.toHaveBeenCalled();

        served = true;
        expect(matching.isAvailable).toBe(true);
        await expect(matching.matchTitles(['Dune'])).resolves.toEqual([
            match('Dune'),
        ]);
    });

    it('forgets the last availability with the matcher', () => {
        setLocalTitleMatcher(jest.fn(), () => false);
        setLocalTitleMatcher(jest.fn());
        expect(service().isAvailable).toBe(true);
    });
});
