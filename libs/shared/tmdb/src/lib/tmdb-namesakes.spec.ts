import { TmdbMediaType } from '@iptvnator/shared/interfaces';
import { pickConfidentMatch } from './tmdb-matcher';
import {
    NamesakeDetails,
    partNamesakes,
    providerSheetFacts,
    tiedNamesakes,
} from './tmdb-namesakes';
import { TmdbSearchResult } from './tmdb.types';

// C204 part c (Hugo, 29 Nov 2026 at 18:48: « c, puis d en série 3 b »):
// namesakes parted by the provider's sheet, then its poster, else nothing.

const NOLAN_POSTER = '/jKf0p3fhO893ROvRuvuSDsZSvK6.jpg';
const HUMPHREYS_POSTER = '/5cgEwgV878aqjTxbEApfeGRNvxl.jpg';
const ASYLUM_POSTER = '/b0z3ViIC5AkbJoqxmTpqyjgmoJs.jpg';

/**
 * The three 2026 « The Odyssey » TMDB answered in French (29 Nov 2026, as
 * in tmdb-matcher.namesakes.spec.ts): Nolan's, Humphreys's, The Asylum's.
 */
const theThreeOdysseys: TmdbSearchResult[] = [
    {
        id: 1368337,
        title: "L'Odyssée",
        original_title: 'The Odyssey',
        release_date: '2026-07-15',
        vote_count: 5597,
        poster_path: NOLAN_POSTER,
    },
    {
        id: 1756234,
        title: 'The Odyssey',
        original_title: 'The Odyssey',
        release_date: '2026-07-14',
        vote_count: 1,
        poster_path: HUMPHREYS_POSTER,
    },
    {
        id: 1698863,
        title: 'The Odyssey',
        original_title: 'The Odyssey',
        release_date: '2026-07-03',
        vote_count: 785,
        poster_path: ASYLUM_POSTER,
    },
];

/** Stand-ins: a 1997 and a 2025 film of the same title, one unrelated. */
const odyssey1997: TmdbSearchResult = {
    id: 9000097,
    title: 'The Odyssey',
    original_title: 'The Odyssey',
    release_date: '1997-05-18',
    vote_count: 900,
    poster_path: '/odyssey1997.jpg',
};
const odyssey2025: TmdbSearchResult = {
    id: 9000025,
    title: 'The Odyssey',
    original_title: 'The Odyssey',
    release_date: '2025-11-02',
    vote_count: 3,
    poster_path: '/odyssey2025.jpg',
};
const odysseyOfTheMind: TmdbSearchResult = {
    id: 9000099,
    title: 'The Odyssey of the Mind',
    original_title: 'The Odyssey of the Mind',
    release_date: '2026-03-01',
    poster_path: '/mind.jpg',
};

const idsOf = (results: TmdbSearchResult[]) =>
    results.map((result) => result.id).sort();

const tmdbAddress = (file: string) =>
    `https://image.tmdb.org/t/p/w600_and_h900_bestv2${file}`;

/** TMDB's file of each namesake: its director crew and its runtime. */
const tmdbFiles: Record<number, NamesakeDetails> = {
    1368337: { directors: ['Christopher Nolan'], runtimeMinutes: 172 },
    1698863: { directors: ['Test Director'], runtimeMinutes: 86 },
    1756234: { directors: ['Humphreys'], runtimeMinutes: 92 },
};

const lookup = (files: Record<number, NamesakeDetails> = tmdbFiles) =>
    jest.fn((tmdbId: number): Promise<NamesakeDetails | null> =>
        Promise.resolve(files[tmdbId] ?? null)
    );

const calledIds = (detailsOf: jest.Mock) =>
    detailsOf.mock.calls.map(([tmdbId]) => tmdbId).sort();

describe('tiedNamesakes', () => {
    const query = { title: 'The Odyssey', year: 2026 };

    it('gives the three 2026 « The Odyssey », and no other', () => {
        expect(
            tiedNamesakes(
                theThreeOdysseys,
                { title: 'The Odyssey', year: 2026 },
                'movie'
            )
                .map((r) => r.id)
                .sort()
        ).toEqual([1368337, 1698863, 1756234]);
        expect(
            idsOf(
                tiedNamesakes(
                    [
                        odyssey1997,
                        odysseyOfTheMind,
                        ...theThreeOdysseys,
                        odyssey2025,
                    ],
                    query,
                    'movie'
                )
            )
        ).toEqual([1368337, 1698863, 1756234]);
    });

    it("follows the matcher's year tiers: the adjacent year only when no film has the exact one", () => {
        expect(
            idsOf(tiedNamesakes([odyssey1997, odyssey2025], query, 'movie'))
        ).toEqual([9000025]);
        expect(
            idsOf(
                tiedNamesakes(
                    [...theThreeOdysseys, odyssey2025],
                    { ...query, year: 2025 },
                    'movie'
                )
            )
        ).toEqual([9000025]);
        expect(
            idsOf(
                tiedNamesakes(
                    theThreeOdysseys,
                    { ...query, year: 2027 },
                    'movie'
                )
            )
        ).toEqual([1368337, 1698863, 1756234]);
        expect(tiedNamesakes([odyssey1997], query, 'movie')).toEqual([]);
    });

    it('keeps an older series as a last resort, and only for series', () => {
        const boys: TmdbSearchResult = {
            id: 76479,
            name: 'The Boys',
            original_name: 'The Boys',
            first_air_date: '2019-07-25',
        };
        const boysRemake: TmdbSearchResult = {
            ...boys,
            id: 9000019,
            first_air_date: '2021-01-01',
        };
        const show = { title: 'The Boys', year: 2026 };
        expect(idsOf(tiedNamesakes([boys, boysRemake], show, 'tv'))).toEqual([
            76479, 9000019,
        ]);
        expect(
            tiedNamesakes(
                [{ ...boys, title: 'The Boys', release_date: '2019-07-25' }],
                show,
                'movie'
            )
        ).toEqual([]);
    });

    it('keeps every film of the title when the provider states no year', () => {
        expect(
            idsOf(
                tiedNamesakes(
                    [odyssey1997, odysseyOfTheMind, ...theThreeOdysseys],
                    { title: 'The Odyssey', year: null },
                    'movie'
                )
            )
        ).toEqual([1368337, 1698863, 1756234, 9000097]);
    });

    it('gives nothing for no results or an empty title', () => {
        expect(tiedNamesakes(null, query, 'movie')).toEqual([]);
        expect(tiedNamesakes(undefined, query, 'movie')).toEqual([]);
        expect(tiedNamesakes([], query, 'movie')).toEqual([]);
        expect(
            tiedNamesakes(theThreeOdysseys, { title: '', year: 2026 }, 'movie')
        ).toEqual([]);
    });

    it.each<[string, TmdbSearchResult[], string, number | null, TmdbMediaType]>(
        [
            ['three namesakes', theThreeOdysseys, 'The Odyssey', 2026, 'movie'],
            [
                'an adjacent year',
                [odyssey1997, odyssey2025],
                'the odyssey',
                2026,
                'movie',
            ],
            [
                'a lone film',
                [odyssey1997, odysseyOfTheMind],
                'The Odyssey',
                1998,
                'movie',
            ],
            [
                'no film of the year',
                [odyssey1997],
                'The Odyssey',
                2026,
                'movie',
            ],
            [
                'no year',
                [odyssey1997, ...theThreeOdysseys],
                'The Odyssey',
                null,
                'movie',
            ],
            [
                'no year, one film',
                [odyssey1997, odysseyOfTheMind],
                'The Odyssey',
                null,
                'movie',
            ],
            ['the French title', theThreeOdysseys, "L'Odyssée", 2026, 'movie'],
        ]
    )(
        'agrees with pickConfidentMatch (%s)',
        (_case, results, title, year, mediaType) => {
            const ties = tiedNamesakes(results, { title, year }, mediaType);
            expect(
                pickConfidentMatch(results, { title, year }, mediaType)
            ).toBe(ties.length === 1 ? ties[0] : null);
            if (ties.length > 1) {
                for (const tie of ties) {
                    expect(
                        pickConfidentMatch(
                            results,
                            { title, year, posterFile: tie.poster_path },
                            mediaType
                        )
                    ).toBe(tie);
                }
            }
        }
    );
});

/**
 * The provider's real English « The Odyssey » sheet (29 Nov 2026): an id
 * that is none of the three namesakes, two lengths that contradict each
 * other, no director, no poster — and a Kinopoisk address that names
 * Nolan's film under a documentary.
 */
const enSheet = {
    name: 'EN - The Odyssey (2026)',
    tmdb_id: '1716056',
    duration: '02:53:00',
    duration_secs: '76',
    director: '',
    kinopoisk_url: 'https://example.invalid/nolan',
    movie_image: '',
    cover_big: '',
};

const NO_FACTS = {
    tmdbId: null,
    directors: [],
    durationSecs: null,
    posterFile: null,
};

describe('providerSheetFacts', () => {
    it("reads the provider's TMDB id, as text or as a number", () => {
        expect(providerSheetFacts({ tmdb_id: '1698863' })).toEqual({
            ...NO_FACTS,
            tmdbId: 1698863,
        });
        expect(providerSheetFacts({ tmdb_id: 1368337 }).tmdbId).toBe(1368337);
        for (const tmdb_id of ['', ' ', '0', '-3', '12.5', 'abc', null]) {
            expect(providerSheetFacts({ tmdb_id }).tmdbId).toBeNull();
        }
    });

    it('splits the directors on commas, trimmed, empty names dropped', () => {
        expect(
            providerSheetFacts({
                director: ' Christopher Nolan , Emma Thomas,, ',
            }).directors
        ).toEqual(['Christopher Nolan', 'Emma Thomas']);
        expect(providerSheetFacts({ director: '' }).directors).toEqual([]);
        expect(providerSheetFacts({ director: ' , ' }).directors).toEqual([]);
    });

    it('reads the length from the « hh:mm:ss » clock or from duration_secs', () => {
        expect(providerSheetFacts({ duration: '02:53:00' }).durationSecs).toBe(
            10380
        );
        expect(
            providerSheetFacts({ duration_secs: '10380' }).durationSecs
        ).toBe(10380);
        expect(providerSheetFacts({ duration_secs: 5160 }).durationSecs).toBe(
            5160
        );
        expect(
            providerSheetFacts({ duration: '02:53:00', duration_secs: '10380' })
                .durationSecs
        ).toBe(10380);
        expect(
            providerSheetFacts({ duration: 'about 3 h', duration_secs: '5520' })
                .durationSecs
        ).toBe(5520);
    });

    it('drops two lengths that contradict each other (more than 60 s apart)', () => {
        expect(
            providerSheetFacts({ duration: '02:53:00', duration_secs: '76' })
                .durationSecs
        ).toBeNull();
        expect(
            providerSheetFacts({ duration: '02:53:00', duration_secs: '10441' })
                .durationSecs
        ).toBeNull();
        expect(
            providerSheetFacts({ duration: '02:53:00', duration_secs: '10440' })
                .durationSecs
        ).toBe(10440);
    });

    it('knows no length from zeros or from text that is not a clock', () => {
        for (const sheet of [
            { duration: '00:00:00', duration_secs: '0' },
            { duration: '2:53' },
            { duration: '02:73:00' },
            { duration: '173 min' },
            { duration_secs: 'NaN' },
            { duration_secs: '-60' },
            { duration_secs: '0.4' },
        ]) {
            expect(providerSheetFacts(sheet).durationSecs).toBeNull();
        }
    });

    it("keeps only the file of TMDB's own poster, movie_image first", () => {
        const nolanAddress = tmdbAddress(NOLAN_POSTER);
        expect(
            providerSheetFacts({ movie_image: nolanAddress }).posterFile
        ).toBe(NOLAN_POSTER);
        expect(
            providerSheetFacts({
                movie_image: 'https://provider.example/posters/odyssey.jpg',
                cover_big: nolanAddress,
            }).posterFile
        ).toBe(NOLAN_POSTER);
        expect(
            providerSheetFacts({
                movie_image: 'https://provider.example/posters/odyssey.jpg',
            }).posterFile
        ).toBeNull();
    });

    it('never reads kinopoisk_url', () => {
        expect(
            providerSheetFacts({
                kinopoisk_url: 'https://example.invalid/nolan',
            }).directors
        ).toEqual([]);
        let read = false;
        const sheet = { director: '' };
        Object.defineProperty(sheet, 'kinopoisk_url', {
            enumerable: true,
            get: () => {
                read = true;
                return 'https://example.invalid/nolan';
            },
        });
        expect(providerSheetFacts(sheet)).toEqual(NO_FACTS);
        expect(read).toBe(false);
    });

    it('gives the English sheet nothing but its stray id', () => {
        expect(providerSheetFacts(enSheet)).toEqual({
            ...NO_FACTS,
            tmdbId: 1716056,
        });
    });

    it('gives empty facts for an empty or unreadable sheet, never an exception', () => {
        for (const info of [
            undefined,
            null,
            '',
            'tmdb_id=1368337',
            42,
            [],
            {},
            {
                tmdb_id: { id: 1368337 },
                director: ['Christopher Nolan'],
                duration: 10380,
                duration_secs: Symbol('10380'),
                movie_image: 42,
                cover_big: null,
            },
        ]) {
            expect(providerSheetFacts(info)).toEqual(NO_FACTS);
        }
    });
});

describe('partNamesakes', () => {
    let ties: ReturnType<typeof tiedNamesakes>;
    beforeEach(() => {
        ties = tiedNamesakes(
            theThreeOdysseys,
            { title: 'The Odyssey', year: 2026 },
            'movie'
        );
    });
    const nolanSheet = {
        director: 'Christopher Nolan',
        duration: '02:53:00',
    };

    it("(a) takes the provider's own TMDB id among them, without a request", async () => {
        const detailsOf = lookup();
        expect(
            (
                await partNamesakes(
                    ties,
                    providerSheetFacts({ tmdb_id: '1698863' }),
                    detailsOf
                )
            )?.id
        ).toBe(1698863);
        expect(detailsOf).not.toHaveBeenCalled();
        expect(
            (
                await partNamesakes(
                    ties,
                    providerSheetFacts({
                        tmdb_id: '1368337',
                        director: 'Test Director',
                        movie_image: tmdbAddress(HUMPHREYS_POSTER),
                    }),
                    detailsOf,
                    tmdbAddress(ASYLUM_POSTER)
                )
            )?.id
        ).toBe(1368337);
        expect(detailsOf).not.toHaveBeenCalled();
    });

    it('(b) takes the only one whose director and length agree, asking each once', async () => {
        const detailsOf = lookup();
        expect(
            (
                await partNamesakes(
                    ties,
                    providerSheetFacts(nolanSheet),
                    detailsOf
                )
            )?.id
        ).toBe(1368337);
        expect(calledIds(detailsOf)).toEqual([1368337, 1698863, 1756234]);
    });

    it('(b) folds case and accents, and lets one fact speak when the other is unknown', async () => {
        for (const sheet of [
            { director: 'CHRÍSTOPHER  nolan' },
            { director: 'Someone Else, christopher nolan' },
            { duration: '02:53:00' },
            { duration_secs: '10500' },
            {
                director: 'Christopher Nolan',
                duration: '02:53:00',
                duration_secs: '76',
            },
        ]) {
            expect(
                (await partNamesakes(ties, providerSheetFacts(sheet), lookup()))
                    ?.id
            ).toBe(1368337);
        }
        expect(
            (
                await partNamesakes(
                    ties,
                    providerSheetFacts({ director: 'Test Director' }),
                    lookup()
                )
            )?.id
        ).toBe(1698863);
    });

    it('(b) takes none that a known fact contradicts', async () => {
        for (const sheet of [
            { director: 'Christopher Nolan', duration: '01:26:00' },
            { director: 'Test Director', duration: '02:52:00' },
            { duration_secs: '10560' },
            { director: 'Chris Nolan' },
            // one fact agrees, the other contradicts it, and no other film
            // agrees: still none
            { director: 'Christopher Nolan', duration: '01:00:00' },
            { director: 'Someone Unknown', duration: '02:52:00' },
        ]) {
            expect(
                await partNamesakes(ties, providerSheetFacts(sheet), lookup())
            ).toBeNull();
        }
    });

    it('gives null for the English sheet, not Nolan (rather nothing than a wrong film)', async () => {
        const detailsOf = lookup();
        expect(
            await partNamesakes(ties, providerSheetFacts(enSheet), detailsOf)
        ).toBeNull();
        expect(detailsOf).not.toHaveBeenCalled();
    });

    it('(c) lets the poster part two films of one director, else keeps none', async () => {
        const nolanAgain: TmdbSearchResult = {
            id: 9000126,
            title: 'The Odyssey',
            original_title: 'The Odyssey',
            release_date: '2026-12-25',
            poster_path: '/nolan-again.jpg',
        };
        const sameDirector = [theThreeOdysseys[0], nolanAgain];
        const files = {
            1368337: { directors: ['Christopher Nolan'], runtimeMinutes: null },
            9000126: { directors: ['Christopher Nolan'], runtimeMinutes: null },
        };
        const facts = providerSheetFacts({ director: 'Christopher Nolan' });
        const detailsOf = lookup(files);
        expect(
            (
                await partNamesakes(
                    sameDirector,
                    facts,
                    detailsOf,
                    tmdbAddress('/nolan-again.jpg')
                )
            )?.id
        ).toBe(9000126);
        expect(calledIds(detailsOf)).toEqual([1368337, 9000126]);
        expect(
            (
                await partNamesakes(
                    sameDirector,
                    providerSheetFacts({
                        director: 'Christopher Nolan',
                        cover_big: tmdbAddress(NOLAN_POSTER),
                    }),
                    lookup(files)
                )
            )?.id
        ).toBe(1368337);
        expect(
            await partNamesakes(sameDirector, facts, lookup(files))
        ).toBeNull();
        expect(
            await partNamesakes(
                sameDirector,
                facts,
                lookup(files),
                'https://provider.example/nolan-again.jpg'
            )
        ).toBeNull();
    });

    it("(c) keeps none when the card's and the sheet's posters name two films", async () => {
        expect(
            await partNamesakes(
                ties,
                providerSheetFacts({ movie_image: tmdbAddress(ASYLUM_POSTER) }),
                lookup(),
                tmdbAddress(HUMPHREYS_POSTER)
            )
        ).toBeNull();
        expect(
            (
                await partNamesakes(
                    ties,
                    providerSheetFacts({
                        movie_image: tmdbAddress(ASYLUM_POSTER),
                    }),
                    lookup(),
                    tmdbAddress(ASYLUM_POSTER)
                )
            )?.id
        ).toBe(1698863);
    });

    it('falls back to the poster when the lookup fails, never throwing', async () => {
        const failures = [
            jest.fn(() => Promise.reject(new Error('TMDB is down'))),
            jest.fn((): Promise<NamesakeDetails | null> => {
                throw new Error('no network');
            }),
            jest.fn(() => Promise.resolve(null)),
        ];
        for (const detailsOf of failures) {
            await expect(
                partNamesakes(ties, providerSheetFacts(nolanSheet), detailsOf)
            ).resolves.toBeNull();
            expect(
                (
                    await partNamesakes(
                        ties,
                        providerSheetFacts(nolanSheet),
                        detailsOf,
                        tmdbAddress(HUMPHREYS_POSTER)
                    )
                )?.id
            ).toBe(1756234);
        }
    });

    it('counts a failed lookup as no agreement, the others still heard', async () => {
        const detailsOf = jest.fn(
            (tmdbId: number): Promise<NamesakeDetails | null> =>
                tmdbId === 1698863
                    ? Promise.reject(new Error('timeout'))
                    : Promise.resolve(tmdbFiles[tmdbId] ?? null)
        );
        expect(
            (
                await partNamesakes(
                    ties,
                    providerSheetFacts(nolanSheet),
                    detailsOf
                )
            )?.id
        ).toBe(1368337);
        const nolanDown = jest.fn(
            (tmdbId: number): Promise<NamesakeDetails | null> =>
                tmdbId === 1368337
                    ? Promise.reject(new Error('timeout'))
                    : Promise.resolve(tmdbFiles[tmdbId] ?? null)
        );
        expect(
            await partNamesakes(ties, providerSheetFacts(nolanSheet), nolanDown)
        ).toBeNull();
    });

    it('asks each film once, even listed twice, and parts nothing alone', async () => {
        const detailsOf = lookup();
        expect(
            (
                await partNamesakes(
                    [...ties, ...ties],
                    providerSheetFacts(nolanSheet),
                    detailsOf
                )
            )?.id
        ).toBe(1368337);
        expect(calledIds(detailsOf)).toEqual([1368337, 1698863, 1756234]);

        const alone = lookup();
        expect(
            await partNamesakes([ties[1]], providerSheetFacts(enSheet), alone)
        ).toBe(ties[1]);
        for (const nothing of [[], null, undefined]) {
            expect(
                await partNamesakes(
                    nothing,
                    providerSheetFacts(nolanSheet),
                    alone
                )
            ).toBeNull();
        }
        expect(alone).not.toHaveBeenCalled();
    });
});
