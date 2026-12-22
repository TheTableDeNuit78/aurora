import { TmdbApiError } from './tmdb-api-client';
import { resolveCardTitle } from './tmdb-card-title';
import { sheetParting } from './tmdb-card-title-sheet';
import type { TmdbMovieDetails, TmdbSearchResult } from './tmdb.types';

/**
 * C204 c (Hugo, 29 Nov 2026 at 18:36): a film the search leaves tied with its
 * namesakes is parted by its provider's sheet first — its TMDB number, else
 * its director and length —, then by its poster, else none. « FR - The
 * Odyssey (2026) » is The Asylum's film (1698863), not Nolan's (1368337): the
 * provider's `get_vod_info` sheet says `tmdb_id` 1698863.
 */
const ODYSSEY = 'FR - The Odyssey (2026)';
const NOLAN = 1368337;
const ASYLUM = 1698863;
const TMDB_IMAGES = 'https://image.tmdb.org/t/p/w500';

// TMDB's French answer of 29 Nov 2026 (tmdb-card-title.spec.ts, S2-17).
const ODYSSEYS_FR: TmdbSearchResult[] = [
    {
        id: NOLAN,
        title: "L'Odyssée",
        original_title: 'The Odyssey',
        release_date: '2026-07-15',
        poster_path: '/jKf0p3fhO893ROvRuvuSDsZSvK6.jpg',
    },
    {
        id: ASYLUM,
        title: 'The Odyssey',
        original_title: 'The Odyssey',
        release_date: '2026-07-03',
        poster_path: '/b0z3ViIC5AkbJoqxmTpqyjgmoJs.jpg',
    },
];

// Synthetic English posters: none of the French ones.
const ODYSSEYS_EN: TmdbSearchResult[] = [
    { ...ODYSSEYS_FR[0], poster_path: '/nolanEnglish.jpg' },
    { ...ODYSSEYS_FR[1], poster_path: '/asylumEnglish.jpg' },
];

// TMDB's files of the two namesakes (synthetic: their director, runtime).
const FILES: Record<number, TmdbMovieDetails> = {
    [NOLAN]: {
        id: NOLAN,
        runtime: 173,
        credits: { crew: [{ name: 'Christopher Nolan', job: 'Director' }] },
    },
    [ASYLUM]: {
        id: ASYLUM,
        runtime: 88,
        credits: {
            crew: [
                { name: 'Synthetic Asylum', job: 'Director' },
                { name: 'Synthetic Writer', job: 'Screenplay' },
            ],
        },
    },
};

function fakeApi(
    french: TmdbSearchResult[] = ODYSSEYS_FR,
    english: TmdbSearchResult[] = ODYSSEYS_EN,
    files: Record<number, TmdbMovieDetails | TmdbApiError> = FILES
) {
    const answer = async (
        query: string,
        year: number | null,
        language: string
    ): Promise<TmdbSearchResult[]> => (language === 'en-US' ? english : french);
    return {
        searchMovie: jest.fn(answer),
        searchTv: jest.fn(answer),
        getPosterFiles: jest.fn(async (): Promise<string[]> => []),
        getMovieWithCredits: jest.fn(
            async (tmdbId: number): Promise<TmdbMovieDetails> => {
                const file = files[tmdbId];
                if (!file) throw new TmdbApiError(404, 'Not Found');
                if (file instanceof TmdbApiError) throw file;
                return file;
            }
        ),
    };
}

describe('resolveCardTitle — C204 c, the provider’s sheet', () => {
    it('takes the namesake the sheet names by its TMDB number, without asking TMDB more', async () => {
        const api = fakeApi();
        const sheet = jest.fn(async () => ({ tmdb_id: '1698863' }));
        const verdict = await resolveCardTitle(
            api,
            'key',
            'fr-FR',
            'movie',
            ODYSSEY,
            null,
            sheet
        );
        expect(verdict.tmdbId).toBe(1698863);
        expect(sheet).toHaveBeenCalledTimes(1);
        expect(api.getMovieWithCredits).not.toHaveBeenCalled();
        // Asked in French only: no English search, no posters.
        expect(
            api.searchMovie.mock.calls.every((call) => call[2] === 'fr-FR')
        ).toBe(true);
        expect(api.getPosterFiles).not.toHaveBeenCalled();
    });

    it('puts the sheet before the poster (« la fiche d’abord, puis son affiche »)', async () => {
        const api = fakeApi();
        const sheet = jest.fn(async () => ({ tmdb_id: 1698863 }));
        const verdict = await resolveCardTitle(
            api,
            'key',
            'fr-FR',
            'movie',
            ODYSSEY,
            // Nolan's English poster: alone, it would name Nolan's film.
            `${TMDB_IMAGES}/nolanEnglish.jpg`,
            sheet
        );
        expect(verdict.tmdbId).toBe(ASYLUM);
        expect(sheet).toHaveBeenCalledTimes(1);
    });

    it('parts them by the director and the length only one TMDB file agrees with, each file asked once', async () => {
        const api = fakeApi();
        const sheet = jest.fn(async () => ({
            director: 'Synthetic Asylum',
            duration: '01:28:00',
        }));
        const verdict = await resolveCardTitle(
            api,
            'key',
            'fr-FR',
            'movie',
            ODYSSEY,
            null,
            sheet
        );
        expect(verdict.tmdbId).toBe(ASYLUM);
        expect(sheet).toHaveBeenCalledTimes(1);
        expect(api.getMovieWithCredits).toHaveBeenCalledTimes(2);
        expect(api.getMovieWithCredits).toHaveBeenCalledWith(NOLAN, 'key');
        expect(api.getMovieWithCredits).toHaveBeenCalledWith(ASYLUM, 'key');
    });

    it('keeps none when the sheet’s director is neither namesake’s', async () => {
        const api = fakeApi();
        const sheet = jest.fn(async () => ({ director: 'Nobody Synthetic' }));
        const verdict = await resolveCardTitle(
            api,
            'key',
            'fr-FR',
            'movie',
            ODYSSEY,
            null,
            sheet
        );
        expect(verdict).toEqual({ tmdbId: null, title: null });
        expect(sheet).toHaveBeenCalledTimes(1);
        expect(api.getMovieWithCredits).toHaveBeenCalledTimes(2);
    });

    it('asks the sheet and each TMDB file once per card, however many variants tie', async () => {
        const api = fakeApi();
        const sheet = jest.fn(async () => ({ director: 'Nobody Synthetic' }));
        const part = sheetParting(api, 'key', sheet, null);
        const query = { title: 'the odyssey', year: 2026 };
        await expect(part(ODYSSEYS_FR, query)).resolves.toBeNull();
        await expect(part(ODYSSEYS_FR, query)).resolves.toBeNull();
        expect(sheet).toHaveBeenCalledTimes(1);
        expect(api.getMovieWithCredits).toHaveBeenCalledTimes(2);
    });

    it('asks nothing for a tie wider than 8', async () => {
        const api = fakeApi();
        const sheet = jest.fn(async () => ({ tmdb_id: '9' }));
        const wide: TmdbSearchResult[] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(
            (id) => ({ ...ODYSSEYS_FR[1], id })
        );
        const part = sheetParting(api, 'key', sheet, null);
        await expect(
            part(wide, { title: 'the odyssey', year: 2026 })
        ).resolves.toBeNull();
        expect(sheet).not.toHaveBeenCalled();
    });

    it('never asks the sheet of a film the search names alone, nor of one it does not find', async () => {
        const sure = fakeApi([ODYSSEYS_FR[1]], [ODYSSEYS_EN[1]]);
        const sheet = jest.fn(async () => ({ tmdb_id: '1368337' }));
        const verdict = await resolveCardTitle(
            sure,
            'key',
            'fr-FR',
            'movie',
            ODYSSEY,
            null,
            sheet
        );
        expect(verdict.tmdbId).toBe(ASYLUM);
        expect(sheet).not.toHaveBeenCalled();

        const none = fakeApi([], []);
        await expect(
            resolveCardTitle(
                none,
                'key',
                'fr-FR',
                'movie',
                ODYSSEY,
                null,
                sheet
            )
        ).resolves.toEqual({ tmdbId: null, title: null });
        expect(sheet).not.toHaveBeenCalled();
    });

    it.each<[string, () => Promise<unknown>]>([
        ['rejects', () => Promise.reject(new Error('get_vod_info: HTTP 503'))],
        ['has no sheet', () => Promise.resolve(null)],
        ['answers an empty sheet', () => Promise.resolve({})],
    ])(
        'parts them by the poster as before when the sheet %s',
        async (_, read) => {
            const api = fakeApi();
            const sheet = jest.fn(read);
            const verdict = await resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'movie',
                ODYSSEY,
                `${TMDB_IMAGES}/nolanEnglish.jpg`,
                sheet
            );
            expect(verdict.tmdbId).toBe(1368337);
            expect(sheet).toHaveBeenCalledTimes(1);
        }
    );

    it('keeps none when the sheet rejects and the provider has no poster', async () => {
        const api = fakeApi();
        const sheet = jest.fn(() =>
            Promise.reject(new Error('get_vod_info: unreachable'))
        );
        const verdict = await resolveCardTitle(
            api,
            'key',
            'fr-FR',
            'movie',
            ODYSSEY,
            null,
            sheet
        );
        expect(verdict).toEqual({ tmdbId: null, title: null });
        expect(sheet).toHaveBeenCalledTimes(1);
    });

    it('never asks the sheet of a series', async () => {
        const arks: TmdbSearchResult[] = [
            { id: 1, name: 'The Ark', first_air_date: '2023-02-01' },
            { id: 2, name: 'The Ark', first_air_date: '2023-09-01' },
        ];
        const api = fakeApi(arks, arks);
        const sheet = jest.fn(async () => ({ tmdb_id: '2' }));
        const verdict = await resolveCardTitle(
            api,
            'key',
            'fr-FR',
            'tv',
            'FR - The Ark (2023)',
            null,
            sheet
        );
        expect(verdict.tmdbId).toBeNull();
        expect(sheet).not.toHaveBeenCalled();
        expect(api.getMovieWithCredits).not.toHaveBeenCalled();
    });

    it('lets a TMDB error on a namesake’s file go up to the pass, never a verdict on half the files', async () => {
        const api = fakeApi(ODYSSEYS_FR, ODYSSEYS_EN, {
            [NOLAN]: new TmdbApiError(429, 'Too Many Requests'),
            [ASYLUM]: FILES[ASYLUM],
        });
        const sheet = jest.fn(async () => ({ director: 'Synthetic Asylum' }));
        await expect(
            resolveCardTitle(api, 'key', 'fr-FR', 'movie', ODYSSEY, null, sheet)
        ).rejects.toMatchObject({ status: 429 });
    });

    it('counts a namesake TMDB no longer knows (404) as no agreement', async () => {
        const api = fakeApi(ODYSSEYS_FR, ODYSSEYS_EN, {
            [ASYLUM]: FILES[ASYLUM],
        });
        const sheet = jest.fn(async () => ({ director: 'Synthetic Asylum' }));
        const verdict = await resolveCardTitle(
            api,
            'key',
            'fr-FR',
            'movie',
            ODYSSEY,
            null,
            sheet
        );
        expect(verdict.tmdbId).toBe(ASYLUM);
    });
});
