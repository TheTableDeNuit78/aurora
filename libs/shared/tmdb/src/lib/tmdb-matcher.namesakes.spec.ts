import {
    buildSearchTitleVariants,
    detailsMatchProviderTitle,
    pickConfidentMatch,
    tmdbPosterFile,
} from './tmdb-matcher';
import { TmdbSearchResult } from './tmdb.types';

// S2-17 (Hugo, 28 Nov 2026 at 21:36: « Il faudrait corriger le fait que TMDB
// ne trouve pas ou n'arrive pas à identifier »). Measured on a copy of his
// profile: 48 of the first 170 misses were namesakes left tied in the best
// year tier, « FR - The Odyssey (2026) » among them (three 2026 films of that
// title); the provider's poster is TMDB's own file for 115 757 of its titles.

/** The three 2026 « The Odyssey » TMDB answered in French (29 Nov 2026). */
const odysseys: TmdbSearchResult[] = [
    {
        id: 1368337,
        title: "L'Odyssée",
        original_title: 'The Odyssey',
        release_date: '2026-07-15',
        vote_count: 5597,
        poster_path: '/jKf0p3fhO893ROvRuvuSDsZSvK6.jpg',
    },
    {
        id: 1756234,
        title: 'The Odyssey',
        original_title: 'The Odyssey',
        release_date: '2026-07-14',
        vote_count: 1,
        poster_path: '/5cgEwgV878aqjTxbEApfeGRNvxl.jpg',
    },
    {
        id: 1698863,
        title: 'The Odyssey',
        original_title: 'The Odyssey',
        release_date: '2026-07-03',
        vote_count: 785,
        poster_path: '/b0z3ViIC5AkbJoqxmTpqyjgmoJs.jpg',
    },
];

describe('tmdbPosterFile', () => {
    it("reads TMDB's file out of a provider's TMDB poster address", () => {
        expect(
            tmdbPosterFile(
                'https://image.tmdb.org/t/p/w600_and_h900_bestv2/b0z3ViIC5AkbJoqxmTpqyjgmoJs.jpg'
            )
        ).toBe('/b0z3ViIC5AkbJoqxmTpqyjgmoJs.jpg');
        expect(
            tmdbPosterFile(
                ' http://image.tmdb.org/t/p/original/abc-D_9.png?x=1 '
            )
        ).toBe('/abc-D_9.png');
    });

    it('gives nothing for any other address', () => {
        expect(tmdbPosterFile(null)).toBeNull();
        expect(tmdbPosterFile(undefined)).toBeNull();
        expect(tmdbPosterFile('')).toBeNull();
        expect(
            tmdbPosterFile('https://provider.example/posters/b0z3.jpg')
        ).toBeNull();
        expect(
            tmdbPosterFile('https://image.tmdb.org.evil.example/t/p/w500/a.jpg')
        ).toBeNull();
        expect(tmdbPosterFile('https://image.tmdb.org/t/p/w500/')).toBeNull();
        expect(
            tmdbPosterFile('https://image.tmdb.org/t/p/w500/a/b.jpg')
        ).toBeNull();
    });
});

describe('pickConfidentMatch — namesakes parted by the provider poster', () => {
    const query = { title: 'the odyssey', year: 2026 };

    it('takes the namesake whose poster the provider shows', () => {
        expect(
            pickConfidentMatch(
                odysseys,
                { ...query, posterFile: '/b0z3ViIC5AkbJoqxmTpqyjgmoJs.jpg' },
                'movie'
            )?.id
        ).toBe(1698863);
        expect(
            pickConfidentMatch(
                odysseys,
                { ...query, posterFile: '/jKf0p3fhO893ROvRuvuSDsZSvK6.jpg' },
                'movie'
            )?.id
        ).toBe(1368337);
    });

    it('keeps none without a poster, or with one no namesake has (the 1 at 03:59: « rien » rather than a false name)', () => {
        expect(pickConfidentMatch(odysseys, query, 'movie')).toBeNull();
        expect(
            pickConfidentMatch(
                odysseys,
                { ...query, posterFile: null },
                'movie'
            )
        ).toBeNull();
        expect(
            pickConfidentMatch(
                odysseys,
                { ...query, posterFile: '/someone-else.jpg' },
                'movie'
            )
        ).toBeNull();
    });

    it('keeps none when two namesakes share the poster', () => {
        const twins = [
            odysseys[0],
            { ...odysseys[1], poster_path: odysseys[0].poster_path },
        ];
        expect(
            pickConfidentMatch(
                twins,
                { ...query, posterFile: odysseys[0].poster_path },
                'movie'
            )
        ).toBeNull();
    });

    it('never lets the poster pick outside the best year tier', () => {
        // The poster is the 1991 film's: the 2026 tie stays unparted.
        const older: TmdbSearchResult = {
            id: 219197,
            title: "L'Odyssée",
            original_title: 'The Odyssey',
            release_date: '1991-04-08',
            poster_path: '/a4O1xbjaJfWjspCeXM6EheeWBiw.jpg',
        };
        expect(
            pickConfidentMatch(
                [...odysseys, older],
                { ...query, posterFile: older.poster_path },
                'movie'
            )
        ).toBeNull();
    });

    it('never overrides a lone candidate of the best tier', () => {
        expect(
            pickConfidentMatch(
                [odysseys[2], { ...odysseys[0], release_date: '2027-01-01' }],
                { ...query, posterFile: odysseys[0].poster_path },
                'movie'
            )?.id
        ).toBe(1698863);
    });

    it('parts same-titled series without a year the same way', () => {
        const shows: TmdbSearchResult[] = [
            {
                id: 47663,
                name: 'The Ark',
                first_air_date: '2023-02-01',
                poster_path: '/6pGiYwbSAscG6YyNzxTR6FNtLnO.jpg',
            },
            {
                id: 5001,
                name: 'The Ark',
                first_air_date: '2010-05-01',
                poster_path: '/other.jpg',
            },
        ];
        expect(
            pickConfidentMatch(
                shows,
                {
                    title: 'the ark',
                    year: null,
                    posterFile: '/6pGiYwbSAscG6YyNzxTR6FNtLnO.jpg',
                },
                'tv'
            )?.id
        ).toBe(47663);
        expect(
            pickConfidentMatch(shows, { title: 'the ark', year: null }, 'tv')
        ).toBeNull();
    });
});

describe('buildSearchTitleVariants — what no TMDB title carries', () => {
    const LRM = String.fromCharCode(0x200e);
    const ZWSP = String.fromCharCode(0x200b);
    const RLE = String.fromCharCode(0x202b);
    const ZWNJ = String.fromCharCode(0x200c);

    it('drops the invisible direction marks that hid the language tag', () => {
        // Seen at the start of « FR - La Bataille de Gaulle … (2026) ».
        expect(
            buildSearchTitleVariants(`${LRM}FR - La Bataille de Gaulle (2026)`)
        ).toEqual([
            {
                query: 'La Bataille de Gaulle',
                normalized: 'la bataille de gaulle',
            },
        ]);
        expect(
            buildSearchTitleVariants(`EN - Miracle${ZWSP} of${ZWSP} Istanbul`)
        ).toEqual(buildSearchTitleVariants('EN - Miracle of Istanbul'));
        expect(
            buildSearchTitleVariants(`${RLE}AR - Stranger Things (2026)`)
        ).toEqual(buildSearchTitleVariants('AR - Stranger Things (2026)'));
    });

    it('leaves the Persian joiner to the search cleaning, as before', () => {
        expect(buildSearchTitleVariants(`شیش${ZWNJ} ماهه`)).toEqual([
            { query: 'شیش ماهه', normalized: 'شیش ماهه' },
        ]);
    });

    it('drops the subtitle tags « VSTFR », « vosfr » and « subfr »', () => {
        const plain = buildSearchTitleVariants('FR - Good Boy (2025)');
        expect(buildSearchTitleVariants('FR - Good Boy (2025) subfr')).toEqual(
            plain
        );
        expect(buildSearchTitleVariants('FR - Good Boy VSTFR (2025)')).toEqual(
            plain
        );
        expect(
            buildSearchTitleVariants('FR - Good Boy (vosfr) (2025)')
        ).toEqual(plain);
        // A word that only contains the letters stays.
        expect(buildSearchTitleVariants('Subfrost')[0].query).toBe('Subfrost');
    });

    it('drops the copy-quality tag « HQ » / « LQ » at the end (S2-17-hq)', () => {
        // 214 cards of the real catalogue: « (2026) HQ » was sent to TMDB.
        const scream = buildSearchTitleVariants('FR - Scream 7 (2026)');
        expect(buildSearchTitleVariants('FR - Scream 7 (2026) HQ')).toEqual(
            scream
        );
        expect(buildSearchTitleVariants('FR - Scream 7 (2026) LQ')).toEqual(
            scream
        );
        expect(
            buildSearchTitleVariants('FR - Highest 2 Lowest (2025)LQ')
        ).toEqual(buildSearchTitleVariants('FR - Highest 2 Lowest (2025)'));
        expect(buildSearchTitleVariants('EN - Arena Wars LQ (2024)')).toEqual(
            buildSearchTitleVariants('EN - Arena Wars (2024)')
        );
        expect(
            buildSearchTitleVariants(
                'FR - Avatar : De feu et de cendres (2025) HQ'
            )
        ).toEqual([
            {
                query: 'Avatar De feu et de cendres',
                normalized: 'avatar de feu et de cendres',
            },
        ]);
        // A name that holds the letters, in the middle or inside a word, stays.
        expect(
            buildSearchTitleVariants(
                'EN - Glitch: The Rise & Fall of HQ Trivia (2023)'
            )[0].query
        ).toContain('HQ Trivia');
        expect(buildSearchTitleVariants('IN - Bloody Ishq')[0].query).toBe(
            'Bloody Ishq'
        );
        expect(buildSearchTitleVariants('Mission hq')[0].query).toBe(
            'Mission hq'
        );
    });
});

describe('pickConfidentMatch — « coeur » is « cœur » (S2-17-ligature)', () => {
    // 10 cards of the real catalogue: TMDB returned the right answer, written
    // with the ligature, and the comparison threw it away.
    const coeur: TmdbSearchResult = {
        id: 203247,
        name: 'Vise le cœur',
        original_name: 'Vise le cœur',
        first_air_date: '2022-09-11',
        vote_count: 30,
    };
    const asked = (title: string) => ({
        title: buildSearchTitleVariants(title)[0].normalized,
        year: null,
    });

    it('matches the provider « oe » against TMDB « œ », and the reverse', () => {
        expect(
            pickConfidentMatch([coeur], asked('FR - Vise le coeur'), 'tv')?.id
        ).toBe(203247);
        expect(
            pickConfidentMatch(
                [
                    {
                        ...coeur,
                        name: 'Vise le coeur',
                        original_name: 'Vise le coeur',
                    },
                ],
                asked('FR - Vise le cœur'),
                'tv'
            )?.id
        ).toBe(203247);
        expect(
            pickConfidentMatch(
                [
                    {
                        id: 1563550,
                        title: "Noir comme neige : L'œil du diable",
                        original_title: "Noir comme neige : L'œil du diable",
                        release_date: '2025-10-01',
                        vote_count: 5,
                    },
                ],
                {
                    title: buildSearchTitleVariants(
                        "FR - Noir comme neige : L'oeil du diable (2025)"
                    )[0].normalized,
                    year: 2025,
                },
                'movie'
            )?.id
        ).toBe(1563550);
    });

    it('folds the details check the same way', () => {
        expect(
            detailsMatchProviderTitle(coeur, { title: 'FR - Vise le coeur' })
        ).toBe(true);
    });

    it('still refuses another word', () => {
        expect(
            pickConfidentMatch([coeur], asked('FR - Vise le choeur'), 'tv')
        ).toBeNull();
    });
});

describe('pickConfidentMatch — a leading acronym is part of the name (S2-17-sigle)', () => {
    // ≈ 15 cards of the real catalogue: « FBI : » read as a language tag on
    // TMDB's side only, so TMDB's right answer never equalled the provider's.
    const whiteCollar: TmdbSearchResult = {
        id: 21510,
        name: 'FBI : Duo très spécial',
        original_name: 'White Collar',
        first_air_date: '2009-10-23',
        vote_count: 1652,
    };
    const hpi: TmdbSearchResult = {
        id: 112738,
        name: 'HPI : Haut Potentiel Intellectuel',
        original_name: 'HPI',
        first_air_date: '2021-04-29',
        vote_count: 148,
    };
    const asked = (title: string) => ({
        title: buildSearchTitleVariants(title)[0].normalized,
        year: 2009,
    });

    it('matches « FR - FBI : … » against TMDB « FBI : … »', () => {
        expect(
            pickConfidentMatch(
                [whiteCollar],
                asked('FR - FBI : Duo très spécial (2009) (US)'),
                'tv'
            )?.id
        ).toBe(21510);
        expect(
            pickConfidentMatch(
                [hpi],
                {
                    title: buildSearchTitleVariants(
                        'FR - HPI : Haut Potentiel Intellectuel (2021) (FR)'
                    )[0].normalized,
                    year: 2021,
                },
                'tv'
            )?.id
        ).toBe(112738);
        expect(
            detailsMatchProviderTitle(whiteCollar, {
                title: 'FR - FBI : Duo très spécial (2009) (US)',
            })
        ).toBe(true);
    });

    it('still matches a provider title without the language tag, as before', () => {
        expect(
            pickConfidentMatch(
                [whiteCollar],
                asked('FBI : Duo très spécial (2009)'),
                'tv'
            )?.id
        ).toBe(21510);
    });

    it('never drops the acronym of the provider to meet a shorter title', () => {
        const other: TmdbSearchResult = {
            id: 1,
            name: 'Duo très spécial',
            original_name: 'Duo très spécial',
            first_air_date: '2009-01-01',
            vote_count: 3,
        };
        expect(
            pickConfidentMatch(
                [other],
                asked('FR - FBI : Duo très spécial (2009) (US)'),
                'tv'
            )
        ).toBeNull();
    });
});
