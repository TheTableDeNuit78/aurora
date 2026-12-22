import { TmdbApiError } from './tmdb-api-client';
import { resolveCardTitle, resolveCardTitleById } from './tmdb-card-title';
import type {
    TmdbMovieDetails,
    TmdbSearchResult,
    TmdbTvDetails,
} from './tmdb.types';

// C144 a (Hugo, 25 Nov 2026 at 16:22): a card's name in French, from TMDB,
// under the sheet's confident match (same title, same year).
function fakeApi(answers: Record<string, TmdbSearchResult[]>) {
    const asked: string[] = [];
    const answer = async (
        query: string,
        year: number | null,
        language: string
    ) => {
        asked.push(`${query}|${year}|${language}`);
        return answers[query] ?? [];
    };
    return {
        asked,
        api: { searchMovie: jest.fn(answer), searchTv: jest.fn(answer) },
    };
}

describe('resolveCardTitle', () => {
    it("takes TMDB's French name of the same title and the same year", async () => {
        const { api, asked } = fakeApi({
            'The Odyssey': [
                {
                    id: 11,
                    title: "L'Odyssée",
                    original_title: 'The Odyssey',
                    release_date: '2026-07-17',
                },
                {
                    id: 12,
                    title: "L'Odyssée",
                    original_title: 'The Odyssey',
                    release_date: '1997-05-18',
                },
            ],
        });
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'movie',
                'FR - The Odyssey (2026)'
            )
        ).resolves.toEqual({ tmdbId: 11, title: "L'Odyssée", poster: null });
        // French only, the year left to the match, never to TMDB's filter.
        expect(asked[0]).toBe('The Odyssey|null|fr-FR');
        expect(api.searchTv).not.toHaveBeenCalled();
    });

    it('reads a series under its TV name', async () => {
        const { api } = fakeApi({
            'Squid Game': [
                {
                    id: 93405,
                    name: 'Squid Game',
                    original_name: '오징어 게임',
                    first_air_date: '2021-09-17',
                },
            ],
            'The Bear': [
                {
                    id: 136315,
                    name: 'The Bear : Sur le grill',
                    original_name: 'The Bear',
                    first_air_date: '2022-06-23',
                },
            ],
        });
        await expect(
            resolveCardTitle(api, 'key', 'fr-FR', 'tv', 'FR - The Bear (2022)')
        ).resolves.toEqual({
            tmdbId: 136315,
            title: 'The Bear : Sur le grill',
            poster: null,
        });
        // The provider's words again: the match kept, no name to wear.
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'tv',
                'FR - Squid Game (2021)'
            )
        ).resolves.toEqual({ tmdbId: 93405, title: null, poster: null });
    });

    // The trial on 200 real titles (25 Nov 2026 at 19:13): « Star Trek :
    // Section 31 » is French typography, not a French name.
    it('wears no name that only changes the punctuation or drops a tag', async () => {
        const { api } = fakeApi({
            'Star Trek Section 31': [
                {
                    id: 1114894,
                    title: 'Star Trek : Section 31',
                    original_title: 'Star Trek: Section 31',
                    release_date: '2025-01-24',
                },
            ],
            'Watch the Sound with Mark Ronson': [
                {
                    id: 131927,
                    name: 'Watch the Sound with Mark Ronson',
                    original_name: 'Watch the Sound with Mark Ronson',
                    first_air_date: '2021-07-30',
                },
            ],
        });
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'movie',
                'FR - Star Trek: Section 31 (2025)'
            )
        ).resolves.toEqual({ tmdbId: 1114894, title: null, poster: null });
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'tv',
                'A+ - Watch the Sound with Mark Ronson'
            )
        ).resolves.toEqual({ tmdbId: 131927, title: null, poster: null });
    });

    it('wears no name TMDB answers in a script the provider does not use', async () => {
        const { api } = fakeApi({
            Parasite: [
                {
                    id: 496243,
                    title: '기생충',
                    original_title: 'Parasite',
                    release_date: '2019-05-30',
                },
            ],
        });
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'movie',
                'FR - Parasite (2019)'
            )
        ).resolves.toEqual({ tmdbId: 496243, title: null, poster: null });
    });

    it('finds nothing for another year, nor for two films of the same year', async () => {
        const { api } = fakeApi({
            Dune: [
                {
                    id: 1,
                    title: 'Dune',
                    original_title: 'Dune',
                    release_date: '1984-12-14',
                },
            ],
            Twins: [
                {
                    id: 2,
                    title: 'Jumeaux',
                    original_title: 'Twins',
                    release_date: '2020-01-01',
                },
                {
                    id: 3,
                    title: 'Les Jumeaux',
                    original_title: 'Twins',
                    release_date: '2020-06-01',
                },
            ],
        });
        await expect(
            resolveCardTitle(api, 'key', 'fr-FR', 'movie', 'FR - Dune (2021)')
        ).resolves.toEqual({ tmdbId: null, title: null });
        await expect(
            resolveCardTitle(api, 'key', 'fr-FR', 'movie', 'FR - Twins (2020)')
        ).resolves.toEqual({ tmdbId: null, title: null });
    });

    // C161 c (Hugo, 28 Nov 2026 at 01:30: « 161 C »): the confident match's
    // poster is kept beside its name; a miss has no poster at all.
    it("keeps the confident match's poster, and none for a miss", async () => {
        const { api } = fakeApi({
            'Finding Nemo': [
                {
                    id: 12,
                    title: 'Le Monde de Nemo',
                    original_title: 'Finding Nemo',
                    release_date: '2003-05-30',
                    poster_path: '/nemo.jpg',
                },
            ],
            Twins: [
                {
                    id: 2,
                    title: 'Jumeaux',
                    original_title: 'Twins',
                    release_date: '2020-01-01',
                    poster_path: '/a.jpg',
                },
                {
                    id: 3,
                    title: 'Les Jumeaux',
                    original_title: 'Twins',
                    release_date: '2020-06-01',
                    poster_path: '/b.jpg',
                },
            ],
        });
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'movie',
                'FR - Finding Nemo (2003)'
            )
        ).resolves.toEqual({
            tmdbId: 12,
            title: 'Le Monde de Nemo',
            poster: '/nemo.jpg',
        });
        // Never the poster of one of two films: no sure match, no poster.
        await expect(
            resolveCardTitle(api, 'key', 'fr-FR', 'movie', 'FR - Twins (2020)')
        ).resolves.toStrictEqual({ tmdbId: null, title: null });
    });

    it('lets a TMDB error go up, for the pass to wait or stop', async () => {
        const api = {
            searchMovie: jest.fn(async () => {
                throw new Error('TMDB request failed: 429');
            }),
            searchTv: jest.fn(),
        };
        await expect(
            resolveCardTitle(api, 'key', 'fr-FR', 'movie', 'FR - Wonka (2023)')
        ).rejects.toThrow('429');
    });
});

describe('resolveCardTitleById (C161 c)', () => {
    const summaries = () => ({
        getMovieSummary: jest.fn(
            async (id: number): Promise<TmdbMovieDetails> =>
                ({
                    id,
                    title: 'Le Monde de Nemo',
                    poster_path: '/nemo.jpg',
                }) as TmdbMovieDetails
        ),
        getTvAiring: jest.fn(
            async (id: number): Promise<TmdbTvDetails> =>
                ({
                    id,
                    name: 'The Bear : Sur le grill',
                    poster_path: null,
                }) as TmdbTvDetails
        ),
    });

    it('asks a title matched before by its number, in that language, for its name and its poster', async () => {
        const api = summaries();
        await expect(
            resolveCardTitleById(
                api,
                'key',
                'fr-FR',
                'movie',
                12,
                'FR - Finding Nemo (2003)'
            )
        ).resolves.toEqual({
            tmdbId: 12,
            title: 'Le Monde de Nemo',
            poster: '/nemo.jpg',
        });
        expect(api.getMovieSummary).toHaveBeenCalledWith(12, 'fr-FR', 'key');
        // TMDB has no poster for it: told so, the name kept.
        await expect(
            resolveCardTitleById(api, 'key', 'fr-FR', 'tv', 136315, 'The Bear')
        ).resolves.toEqual({
            tmdbId: 136315,
            title: 'The Bear : Sur le grill',
            poster: null,
        });
        expect(api.getTvAiring).toHaveBeenCalledWith(136315, 'fr-FR', 'key');
        expect(api.getMovieSummary).toHaveBeenCalledTimes(1);
    });

    it('takes a number TMDB no longer knows (404) as a miss, and lets any other error go up', async () => {
        const api = {
            getMovieSummary: jest.fn(async (): Promise<TmdbMovieDetails> => {
                throw new TmdbApiError(404, 'Not Found');
            }),
            getTvAiring: jest.fn(async (): Promise<TmdbTvDetails> => {
                throw new TmdbApiError(401, 'Unauthorized');
            }),
        };
        await expect(
            resolveCardTitleById(
                api,
                'key',
                'fr-FR',
                'movie',
                12,
                'FR - X (2020)'
            )
        ).resolves.toStrictEqual({ tmdbId: null, title: null });
        await expect(
            resolveCardTitleById(api, 'key', 'fr-FR', 'tv', 7, 'Y')
        ).rejects.toThrow('401');
    });
});

// S2-17 (Hugo, 28 Nov 2026 at 21:36): the names TMDB had but could not tell.
describe('resolveCardTitle — S2-17', () => {
    const odysseys: TmdbSearchResult[] = [
        {
            id: 1368337,
            title: "L'Odyssée",
            original_title: 'The Odyssey',
            release_date: '2026-07-15',
            poster_path: '/jKf0p3fhO893ROvRuvuSDsZSvK6.jpg',
        },
        {
            id: 1698863,
            title: 'The Odyssey',
            original_title: 'The Odyssey',
            release_date: '2026-07-03',
            poster_path: '/b0z3ViIC5AkbJoqxmTpqyjgmoJs.jpg',
        },
    ];

    it("parts the year's namesakes by the provider's TMDB poster, else keeps none", async () => {
        const { api } = fakeApi({ 'The Odyssey': odysseys });
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'movie',
                'FR - The Odyssey (2026)',
                'https://image.tmdb.org/t/p/w600_and_h900_bestv2/jKf0p3fhO893ROvRuvuSDsZSvK6.jpg'
            )
        ).resolves.toEqual({
            tmdbId: 1368337,
            title: "L'Odyssée",
            poster: '/jKf0p3fhO893ROvRuvuSDsZSvK6.jpg',
        });
        // TMDB's name is the provider's words again: the card keeps its own.
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'movie',
                'FR - The Odyssey (2026)',
                'https://image.tmdb.org/t/p/w600_and_h900_bestv2/b0z3ViIC5AkbJoqxmTpqyjgmoJs.jpg'
            )
        ).resolves.toEqual({
            tmdbId: 1698863,
            title: null,
            poster: '/b0z3ViIC5AkbJoqxmTpqyjgmoJs.jpg',
        });
        for (const poster of [
            undefined,
            null,
            'https://provider.example/jKf0p3fhO893ROvRuvuSDsZSvK6.jpg',
        ]) {
            await expect(
                resolveCardTitle(
                    api,
                    'key',
                    'fr-FR',
                    'movie',
                    'FR - The Odyssey (2026)',
                    poster
                )
            ).resolves.toStrictEqual({ tmdbId: null, title: null });
        }
    });

    it("reads the year from the release tag, never from the name's words", async () => {
        // The search cleaning sends « Wonder Woman »: only the year parts the
        // 2017 film from the 2020 one, and 1984 admits neither.
        const { api, asked } = fakeApi({
            'Wonder Woman': [
                {
                    id: 297762,
                    title: 'Wonder Woman',
                    release_date: '2017-05-30',
                },
                {
                    id: 464052,
                    title: 'Wonder Woman 1984',
                    release_date: '2020-12-16',
                },
            ],
            'Paris Police': [
                {
                    id: 257166,
                    name: 'Paris Police 1910',
                    first_air_date: '2026-04-27',
                },
                {
                    id: 98000,
                    name: 'Paris Police 1900',
                    first_air_date: '2021-02-01',
                },
            ],
        });
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'movie',
                'NF - Wonder Woman 1984 (Multi-Subs) (2020)'
            )
        ).resolves.toMatchObject({ tmdbId: 464052 });
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'tv',
                'AR - Paris Police 1910 (2026) (FR)'
            )
        ).resolves.toMatchObject({ tmdbId: 257166 });
        expect(asked).toEqual([
            'Wonder Woman|null|fr-FR',
            'Paris Police|null|fr-FR',
        ]);
    });
});

// S2-17-garde (Hugo, 28 Nov 2026 at 21:39: « faire la différence entre les
// films qui sont sortis en anglais en France et les films qui sont sortis en
// France en français ») — TMDB's French name decides, never a guess (a film
// renamed in France: « The Bear : Sur le grill », above).
describe('resolveCardTitle — S2-17-garde', () => {
    it('keeps the English name of a film released so in France', async () => {
        // TMDB's French answer of 29 Nov 2026 (copy of Hugo's profile).
        const { api } = fakeApi({
            'Heart of the Beast': [
                {
                    id: 1263337,
                    title: 'Heart of the Beast',
                    original_title: 'Heart of the Beast',
                    original_language: 'en',
                    release_date: '2026-09-23',
                    poster_path: '/4t1ASmI2IQEAoO8hirEGQ6nMEib.jpg',
                },
            ],
        });
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'movie',
                'FR - Heart of the Beast (2026)',
                'https://image.tmdb.org/t/p/w600_and_h900_bestv2/4t1ASmI2IQEAoO8hirEGQ6nMEib.jpg'
            )
        ).resolves.toEqual({
            tmdbId: 1263337,
            title: null,
            poster: '/4t1ASmI2IQEAoO8hirEGQ6nMEib.jpg',
        });
    });

    it('wears no French name of a namesake the provider poster does not part', async () => {
        // TMDB's French answer of 29 Nov 2026: two 2025 « Relay », and the
        // provider's TMDB poster is the French poster of neither.
        const { api } = fakeApi({
            Relay: [
                {
                    id: 1088166,
                    title: "L'Intermédiaire",
                    original_title: 'Relay',
                    original_language: 'en',
                    release_date: '2025-08-20',
                    poster_path: '/rKCZTC8PBjOHyNGHc9cLGVGZdOI.jpg',
                },
                {
                    id: 1575009,
                    title: 'Relay',
                    original_title: 'Relay',
                    original_language: 'en',
                    release_date: '2025-11-04',
                    poster_path: '/u7SviBHmgqPsS8DMJASLuldAPdv.jpg',
                },
            ],
        });
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'movie',
                'FR - Relay (2025)',
                'https://image.tmdb.org/t/p/w600_and_h900_bestv2/mpwccO2L8LUVtVTJTdgUVgoQqAo.jpg'
            )
        ).resolves.toStrictEqual({ tmdbId: null, title: null });
    });
});

// S2-17-affiche-en (measured on a copy of Hugo's profile, 29 Nov 2026: 280
// tied namesakes whose provider poster is TMDB's, yet the French poster of
// none) — TMDB answers each language with its own posters. Synthetic films
// and posters: the English answer below is made up, not TMDB's.
function fakeApiByLanguage(
    answers: Record<string, Record<string, TmdbSearchResult[]>>
) {
    const asked: string[] = [];
    const answer = async (
        query: string,
        year: number | null,
        language: string
    ) => {
        asked.push(`${query}|${year}|${language}`);
        return answers[language]?.[query] ?? [];
    };
    return {
        asked,
        api: { searchMovie: jest.fn(answer), searchTv: jest.fn(answer) },
    };
}

const TWINS_FR: TmdbSearchResult[] = [
    {
        id: 4343,
        title: 'Le Premier Jumeau',
        original_title: 'Synthetic Twin',
        release_date: '2025-05-06',
        poster_path: '/fr-4343.jpg',
    },
    {
        id: 4344,
        title: 'Le Second Jumeau',
        original_title: 'Synthetic Twin',
        release_date: '2025-09-10',
        poster_path: '/fr-4344.jpg',
    },
];
const TWINS_EN: TmdbSearchResult[] = [
    { ...TWINS_FR[0], title: 'Synthetic Twin', poster_path: '/en-4343.jpg' },
    { ...TWINS_FR[1], title: 'Synthetic Twin', poster_path: '/en-4344.jpg' },
];
const TMDB_POSTER = (file: string) =>
    `https://image.tmdb.org/t/p/w600_and_h900_bestv2${file}`;

describe('resolveCardTitle — S2-17-affiche-en', () => {
    it("parts tied namesakes by TMDB's English poster, the French name and poster worn", async () => {
        const { api, asked } = fakeApiByLanguage({
            'fr-FR': { 'Synthetic Twin': TWINS_FR },
            'en-US': { 'Synthetic Twin': TWINS_EN },
        });
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'movie',
                'FR - Synthetic Twin (2025)',
                TMDB_POSTER('/en-4344.jpg')
            )
        ).resolves.toEqual({
            tmdbId: 4344,
            title: 'Le Second Jumeau',
            poster: '/fr-4344.jpg',
        });
        expect(asked).toEqual([
            'Synthetic Twin|null|fr-FR',
            'Synthetic Twin|null|en-US',
        ]);
    });

    it('parts them even when the namesake has no French poster', async () => {
        const { api } = fakeApiByLanguage({
            'fr-FR': {
                'Synthetic Twin': TWINS_FR.map((twin) => ({
                    ...twin,
                    poster_path: null,
                })),
            },
            'en-US': { 'Synthetic Twin': TWINS_EN },
        });
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'movie',
                'FR - Synthetic Twin (2025)',
                TMDB_POSTER('/en-4343.jpg')
            )
        ).resolves.toEqual({
            tmdbId: 4343,
            title: 'Le Premier Jumeau',
            poster: null,
        });
    });

    it('reads a series tie in English through the TV search', async () => {
        const asTv = (twins: TmdbSearchResult[]) =>
            twins.map(({ title, original_title, release_date, ...rest }) => ({
                ...rest,
                name: title,
                original_name: original_title,
                first_air_date: release_date,
            }));
        const { api, asked } = fakeApiByLanguage({
            'fr-FR': { 'Synthetic Twin': asTv(TWINS_FR) },
            'en-US': { 'Synthetic Twin': asTv(TWINS_EN) },
        });
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'tv',
                'FR - Synthetic Twin (2025)',
                TMDB_POSTER('/en-4344.jpg')
            )
        ).resolves.toMatchObject({ tmdbId: 4344, title: 'Le Second Jumeau' });
        expect(asked[1]).toBe('Synthetic Twin|null|en-US');
        expect(api.searchMovie).not.toHaveBeenCalled();
    });

    it('takes none when no English poster is the provider one', async () => {
        const { api, asked } = fakeApiByLanguage({
            'fr-FR': { 'Synthetic Twin': TWINS_FR },
            'en-US': { 'Synthetic Twin': TWINS_EN },
        });
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'movie',
                'FR - Synthetic Twin (2025)',
                TMDB_POSTER('/someone-else.jpg')
            )
        ).resolves.toStrictEqual({ tmdbId: null, title: null });
        expect(asked).toHaveLength(2);
    });

    it('asks English only for a tie a poster could part', async () => {
        // One confident match, a miss, a tie without a TMDB poster at the
        // provider, and a tie the French poster parts: never in English.
        const { api, asked } = fakeApiByLanguage({
            'fr-FR': {
                'Synthetic Twin': TWINS_FR,
                'Synthetic Single': [TWINS_FR[0]].map((twin) => ({
                    ...twin,
                    title: 'Synthetic Single',
                    original_title: 'Synthetic Single',
                })),
            },
            'en-US': { 'Synthetic Twin': TWINS_EN },
        });
        const ask = (title: string, poster?: string | null) =>
            resolveCardTitle(api, 'key', 'fr-FR', 'movie', title, poster);
        await expect(
            ask('FR - Synthetic Single (2025)', TMDB_POSTER('/en-4343.jpg'))
        ).resolves.toMatchObject({ tmdbId: 4343 });
        await expect(
            ask('FR - Nobody Here (2025)', TMDB_POSTER('/en-4343.jpg'))
        ).resolves.toStrictEqual({ tmdbId: null, title: null });
        await expect(
            ask(
                'FR - Synthetic Twin (2025)',
                'https://provider.example/twin.jpg'
            )
        ).resolves.toStrictEqual({ tmdbId: null, title: null });
        await expect(
            ask('FR - Synthetic Twin (2025)', TMDB_POSTER('/fr-4343.jpg'))
        ).resolves.toMatchObject({ tmdbId: 4343, title: 'Le Premier Jumeau' });
        expect(asked.filter((line) => line.endsWith('|en-US'))).toEqual([]);
    });
});
