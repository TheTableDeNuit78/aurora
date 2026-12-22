import { TmdbApiError } from './tmdb-api-client';
import {
    cardTitleOfMatch,
    resolveCardTitle,
    resolveCardTitleById,
} from './tmdb-card-title';
import type {
    TmdbMovieDetails,
    TmdbSearchResult,
    TmdbTvDetails,
} from './tmdb.types';

// 3B-RECHERCHE-TITRE-ORIGINE (C320 b; Hugo, 3 Dec 2026 at 14:14: « Que si le
// nom a été traduit en français et que moi je cherche dans l'application avec
// le nom en anglais, j'imagine que je ne le trouverai pas. » ; 14:18 :
// « 320B »): TMDB's original title comes with the same answer as its French
// name — no request more — to be searched by, never worn by a card.
const FIGURES = "FR - Les Figures de l'ombre (2016)";
const COLLAR = 'FR - FBI : Duo très spécial';
/** The left-to-right and right-to-left marks, never written as such here. */
const LRM = String.fromCharCode(0x200e);
const RLM = String.fromCharCode(0x200f);

function fakeApi(results: TmdbSearchResult[]) {
    const answer = async (): Promise<TmdbSearchResult[]> => results;
    return {
        searchMovie: jest.fn(answer),
        searchTv: jest.fn(answer),
        getPosterFiles: jest.fn(async (): Promise<string[]> => []),
    };
}

function summaries(
    movie: Partial<TmdbMovieDetails>,
    show: Partial<TmdbTvDetails>
) {
    return {
        getMovieSummary: jest.fn(
            async (id: number): Promise<TmdbMovieDetails> =>
                ({ id, poster_path: null, ...movie }) as TmdbMovieDetails
        ),
        getTvAiring: jest.fn(
            async (id: number): Promise<TmdbTvDetails> =>
                ({ id, poster_path: null, ...show }) as TmdbTvDetails
        ),
    };
}

describe('the original title of a card (C320 b)', () => {
    it('takes a film’s original_title from the search that matched it', async () => {
        const api = fakeApi([
            {
                id: 381284,
                title: "Les Figures de l'ombre",
                original_title: 'Hidden Figures',
                release_date: '2016-12-10',
            },
        ]);
        const verdict = await resolveCardTitle(
            api,
            'key',
            'fr-FR',
            'movie',
            FIGURES
        );
        expect(verdict.original).toBe('Hidden Figures');
        expect(verdict.tmdbId).toBe(381284);
        // The provider already names it in French: the card keeps its name.
        expect(verdict.title).toBeNull();
        // The same answer: one search, nothing more.
        expect(api.searchMovie).toHaveBeenCalledTimes(1);
    });

    it('takes a series’ original_name from the search that matched it', async () => {
        const api = fakeApi([
            {
                id: 108,
                name: 'FBI : Duo très spécial',
                original_name: 'White Collar',
                first_air_date: '2009-10-23',
            },
        ]);
        const verdict = await resolveCardTitle(
            api,
            'key',
            'fr-FR',
            'tv',
            COLLAR
        );
        expect(verdict.original).toBe('White Collar');
        expect(verdict.tmdbId).toBe(108);
    });

    it('takes the original title from the summary asked by number', async () => {
        const api = summaries(
            {
                title: "Les Figures de l'ombre",
                original_title: 'Hidden Figures',
            },
            { name: 'FBI : Duo très spécial', original_name: 'White Collar' }
        );
        const verdict = await resolveCardTitleById(
            api,
            'key',
            'fr-FR',
            'movie',
            381284,
            FIGURES
        );
        expect(verdict.original).toBe('Hidden Figures');
        expect(api.getMovieSummary).toHaveBeenCalledTimes(1);
        const show = await resolveCardTitleById(
            api,
            'key',
            'fr-FR',
            'tv',
            108,
            COLLAR
        );
        expect(show.original).toBe('White Collar');
        expect(api.getTvAiring).toHaveBeenCalledTimes(1);
    });

    it('a miss has no original title', async () => {
        const verdict = await resolveCardTitle(
            fakeApi([]),
            'key',
            'fr-FR',
            'movie',
            FIGURES
        );
        expect(verdict.original ?? null).toBeNull();
        const gone = summaries({}, {});
        gone.getMovieSummary.mockRejectedValue(
            new TmdbApiError(404, 'Not found')
        );
        const byNumber = await resolveCardTitleById(
            gone,
            'key',
            'fr-FR',
            'movie',
            381284,
            FIGURES
        );
        expect(byNumber.tmdbId).toBeNull();
        expect(byNumber.original ?? null).toBeNull();
    });

    it('keeps no original that adds no name to search by', async () => {
        // The provider's own name again, its tag and year aside.
        const same = await resolveCardTitle(
            fakeApi([
                {
                    id: 12,
                    title: 'Le Monde de Nemo',
                    original_title: 'Finding Nemo',
                    release_date: '2003-05-30',
                },
            ]),
            'key',
            'fr-FR',
            'movie',
            'FR - Finding Nemo (2003)'
        );
        expect(same.tmdbId).toBe(12);
        expect(same.original ?? null).toBeNull();
        // The French name the card wears again.
        const worn = await resolveCardTitleById(
            summaries({ title: 'Amélie', original_title: 'Amelie' }, {}),
            'key',
            'fr-FR',
            'movie',
            194,
            'EN - The Fabulous Destiny (2001)'
        );
        expect(worn.title).toBe('Amélie');
        expect(worn.original ?? null).toBeNull();
        // A script the provider's name does not use: never typed.
        const unread = await resolveCardTitle(
            fakeApi([
                {
                    id: 93405,
                    name: 'Squid Game',
                    original_name: '오징어 게임',
                    first_air_date: '2021-09-17',
                },
            ]),
            'key',
            'fr-FR',
            'tv',
            'Squid Game'
        );
        expect(unread.tmdbId).toBe(93405);
        expect(unread.original ?? null).toBeNull();
    });

    it('keeps the original title without its invisible marks', async () => {
        const verdict = await resolveCardTitleById(
            summaries(
                {
                    title: "Les Figures de l'ombre",
                    original_title: `${LRM}Hidden Figures${RLM} `,
                },
                {}
            ),
            'key',
            'fr-FR',
            'movie',
            381284,
            FIGURES
        );
        expect(verdict.original).toBe('Hidden Figures');
    });
});

// C419 A (3R-RECHERCHE-NOM-FR-FICHE-F5): a sheet's TMDB page names the cards
// of its match as the page asked by number would — no poster, nothing asked.
describe('a card judged from a TMDB page already read (C419 A)', () => {
    it('wears the French name TMDB gave after the match (« Venimeuses »)', () => {
        expect(
            cardTitleOfMatch(
                1376400,
                'Venimeuses',
                'FR - Crawlers (2026)',
                'Crawlers'
            )
        ).toStrictEqual({ tmdbId: 1376400, title: 'Venimeuses' });
    });

    it('keeps the original to search by, and no name the provider already gives', () => {
        expect(
            cardTitleOfMatch(
                381284,
                "Les Figures de l'ombre",
                FIGURES,
                'Hidden Figures'
            )
        ).toStrictEqual({
            tmdbId: 381284,
            title: null,
            original: 'Hidden Figures',
        });
    });

    it('judges as the page asked by number, without its poster', async () => {
        const api = summaries(
            {
                title: 'Venimeuses',
                original_title: 'Crawlers',
                poster_path: '/crawlers.jpg',
            },
            {}
        );
        const byNumber = await resolveCardTitleById(
            api,
            'key',
            'fr-FR',
            'movie',
            1376400,
            'FR - Crawlers (2026)'
        );
        expect(byNumber.poster).toBe('/crawlers.jpg');
        const judged = { ...byNumber };
        delete judged.poster;
        expect(
            cardTitleOfMatch(
                1376400,
                'Venimeuses',
                'FR - Crawlers (2026)',
                'Crawlers'
            )
        ).toStrictEqual(judged);
    });
});
