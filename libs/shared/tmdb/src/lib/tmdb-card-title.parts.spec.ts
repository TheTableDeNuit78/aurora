import { resolveCardTitle } from './tmdb-card-title';
import { buildSearchTitleVariants } from './tmdb-matcher';
import type { TmdbSearchResult } from './tmdb.types';
// The coder's own checks, at the end of the file.
import { providerTitleDisplay } from '@iptvnator/shared/interfaces';
import { TmdbApiError } from './tmdb-api-client';
import { resolveCardTitleById } from './tmdb-card-title';
import type { TmdbMovieDetails, TmdbTvDetails } from './tmdb.types';

// 3B-P1P2-RECHERCHE (the 5th window, 4 Dec 2026): a film the provider splits
// in two (« FR - L'Odyssée du loup (2019) p1 », « … p2 ») sent its part mark
// to TMDB and found nothing — 8 cards of the real catalogue, 6 found once the
// mark is left out of the search (3 Dec 2026). The mark stays on the name a
// card wears, so the two parts never share one name.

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
        api: {
            searchMovie: jest.fn(answer),
            searchTv: jest.fn(answer),
            getPosterFiles: jest.fn(async (): Promise<string[]> => []),
        },
    };
}

const WOLF: TmdbSearchResult[] = [
    {
        id: 21,
        title: "L'Odyssée du loup",
        original_title: 'The Wolf Odyssey',
        release_date: '2019-02-20',
    },
    {
        id: 22,
        title: "L'Odyssée du loup",
        original_title: 'The Wolf Odyssey',
        release_date: '2005-06-01',
    },
];

describe('resolveCardTitle — a film in two parts (3B-P1P2-RECHERCHE)', () => {
    it('leaves the part mark out of the search, after the year only', () => {
        const queries = (name: string) =>
            buildSearchTitleVariants(name).map((variant) => variant.query);
        expect(queries("FR - L'Odyssée du loup (2019) p1")).toEqual(
            queries("FR - L'Odyssée du loup (2019)")
        );
        expect(queries('FR - Nos meilleures années (2003) P2')).toEqual(
            queries('FR - Nos meilleures années (2003)')
        );
        expect(queries('FR - WWE Payback 2023 [2023] P1')).toEqual(
            queries('FR - WWE Payback 2023 [2023]')
        );
        // A name that is, or ends with, a « Pn » of its own keeps it.
        expect(queries('FR - P2 (2007)').some((q) => /\bP2\b/i.test(q))).toBe(
            true
        );
        expect(queries('FR - Area P1').some((q) => /\bP1\b/i.test(q))).toBe(
            true
        );
        expect(
            queries('FR - Mission (2019) P123').some((q) => /P123/i.test(q))
        ).toBe(true);
    });

    it('finds each part under the year and keeps its mark on the worn name', async () => {
        const one = fakeApi({ 'The Wolf Odyssey': WOLF });
        await expect(
            resolveCardTitle(
                one.api,
                'key',
                'fr-FR',
                'movie',
                'FR - The Wolf Odyssey (2019) p1'
            )
        ).resolves.toEqual({
            tmdbId: 21,
            title: "L'Odyssée du loup P1",
            poster: null,
        });
        expect(one.asked[0]).toBe('The Wolf Odyssey|null|fr-FR');
        expect(one.asked.some((a) => /\bp1\b/i.test(a))).toBe(false);

        const two = fakeApi({ 'The Wolf Odyssey': WOLF });
        await expect(
            resolveCardTitle(
                two.api,
                'key',
                'fr-FR',
                'movie',
                'FR - The Wolf Odyssey (2019) P2'
            )
        ).resolves.toEqual({
            tmdbId: 21,
            title: "L'Odyssée du loup P2",
            poster: null,
        });
    });

    it('wears no mark when the card has none, and keeps a worn name of null as null', async () => {
        const whole = fakeApi({ 'The Wolf Odyssey': WOLF });
        await expect(
            resolveCardTitle(
                whole.api,
                'key',
                'fr-FR',
                'movie',
                'FR - The Wolf Odyssey (2019)'
            )
        ).resolves.toEqual({
            tmdbId: 21,
            title: "L'Odyssée du loup",
            poster: null,
        });

        const same = fakeApi({
            'Nos meilleures années': [
                {
                    id: 11659,
                    title: 'Nos meilleures années',
                    original_title: 'La meglio gioventù',
                    release_date: '2003-06-20',
                },
            ],
        });
        const verdict = await resolveCardTitle(
            same.api,
            'key',
            'fr-FR',
            'movie',
            'FR - Nos meilleures années (2003) P2'
        );
        expect(verdict.tmdbId).toBe(11659);
        // Either the card keeps the provider's name (which wears « P2 »), or
        // TMDB's with the mark — never the bare name the other part wears.
        expect([null, 'Nos meilleures années P2']).toContain(verdict.title);
    });

    it('still searches a title that is « P2 » with its letters', async () => {
        const film = fakeApi({
            P2: [
                {
                    id: 9,
                    title: 'P2',
                    original_title: 'P2',
                    release_date: '2007-11-09',
                },
            ],
        });
        const verdict = await resolveCardTitle(
            film.api,
            'key',
            'fr-FR',
            'movie',
            'FR - P2 (2007)'
        );
        expect(film.asked[0]).toBe('P2|null|fr-FR');
        expect(verdict.tmdbId).toBe(9);
    });
});

// The coder's own checks (3B-P1P2-RECHERCHE), beside the 5th window's.
describe('resolveCardTitle — the two parts, seen on the cards', () => {
    const shown = (providerTitle: string, worn: string | null) =>
        worn ?? providerTitleDisplay(providerTitle).name;

    it('shows each part under a name of its own, TMDB’s or the provider’s', async () => {
        for (const [answers, parts] of [
            [
                { 'The Wolf Odyssey': WOLF },
                [
                    'FR - The Wolf Odyssey (2019) p1',
                    'FR - The Wolf Odyssey (2019) p2',
                ],
            ],
            [
                {
                    'Nos meilleures années': [
                        {
                            id: 11659,
                            title: 'Nos meilleures années',
                            original_title: 'La meglio gioventù',
                            release_date: '2003-06-20',
                        },
                    ],
                },
                [
                    'FR - Nos meilleures années (2003) P1',
                    'FR - Nos meilleures années (2003) P2',
                ],
            ],
        ] as [Record<string, TmdbSearchResult[]>, string[]][]) {
            const names: string[] = [];
            for (const part of parts) {
                const { api, asked } = fakeApi(answers);
                const verdict = await resolveCardTitle(
                    api,
                    'key',
                    'fr-FR',
                    'movie',
                    part
                );
                expect(verdict.tmdbId).not.toBeNull();
                // The same search for both parts.
                expect(asked).toEqual([
                    `${Object.keys(answers)[0]}|null|fr-FR`,
                ]);
                names.push(shown(part, verdict.title));
            }
            expect(names[0]).not.toBe(names[1]);
            expect(names[0]).toMatch(/\bP1$/);
            expect(names[1]).toMatch(/\bP2$/);
        }
    });

    it('reads the mark behind invisible direction marks and trailing blanks, as the search drops it', async () => {
        const queries = (name: string) =>
            buildSearchTitleVariants(name).map((variant) => variant.query);
        const hidden = 'FR - The Wolf Odyssey (2019)‎ p1‬ ';
        expect(queries(hidden)).toEqual(
            queries('FR - The Wolf Odyssey (2019)')
        );
        const { api } = fakeApi({ 'The Wolf Odyssey': WOLF });
        await expect(
            resolveCardTitle(api, 'key', 'fr-FR', 'movie', hidden)
        ).resolves.toEqual({
            tmdbId: 21,
            title: "L'Odyssée du loup P1",
            poster: null,
        });
    });

    it('keeps a miss a miss, and lets a TMDB error go up', async () => {
        const { api, asked } = fakeApi({});
        await expect(
            resolveCardTitle(
                api,
                'key',
                'fr-FR',
                'movie',
                'FR - WWE SummerSlam 2023 (2023) P1'
            )
        ).resolves.toEqual({ tmdbId: null, title: null });
        expect(asked.length).toBeGreaterThan(0);
        expect(asked.some((a) => /\bP1\b/i.test(a))).toBe(false);

        const failing = fakeApi({});
        failing.api.searchMovie.mockRejectedValue(
            new TmdbApiError(503, 'Unavailable')
        );
        await expect(
            resolveCardTitle(
                failing.api,
                'key',
                'fr-FR',
                'movie',
                'FR - The Wolf Odyssey (2019) p1'
            )
        ).rejects.toBeInstanceOf(TmdbApiError);
    });

    it('a match asked by its number (« Choisir la bonne fiche ») keeps the mark too', async () => {
        const api = {
            getMovieSummary: jest.fn(
                async (id: number): Promise<TmdbMovieDetails> =>
                    ({
                        id,
                        title: "L'Odyssée du loup",
                        original_title: 'The Wolf Odyssey',
                        poster_path: '/loup.jpg',
                    }) as TmdbMovieDetails
            ),
            getTvAiring: jest.fn(
                async (id: number): Promise<TmdbTvDetails> =>
                    ({
                        id,
                        name: 'Nos meilleures années',
                        original_name: 'La meglio gioventù',
                    }) as TmdbTvDetails
            ),
        };
        await expect(
            resolveCardTitleById(
                api,
                'key',
                'fr-FR',
                'movie',
                21,
                'FR - The Wolf Odyssey (2019) P2'
            )
        ).resolves.toEqual({
            tmdbId: 21,
            title: "L'Odyssée du loup P2",
            poster: '/loup.jpg',
        });
        // TMDB's name is the provider's words: none to wear, the mark not
        // made into a name of its own.
        const same = await resolveCardTitleById(
            api,
            'key',
            'fr-FR',
            'tv',
            11659,
            'FR - Nos meilleures années (2003) P1'
        );
        expect(same.tmdbId).toBe(11659);
        expect(same.title).toBeNull();
    });
});
