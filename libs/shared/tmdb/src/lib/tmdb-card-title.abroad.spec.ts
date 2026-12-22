import { TmdbApiError } from './tmdb-api-client';
import { resolveCardTitle, resolveCardTitleById } from './tmdb-card-title';
import { titleLanguagesAbroad } from './tmdb-card-title-abroad';
import type { TmdbSearchResult } from './tmdb.types';

// 3R-AUSSI-EN-FRANCAIS-TITRE-TMDB (Hugo, 20 Dec 2026 at 01:55: « changer
// l'étiquette en français. Et voir si on peut pas mettre un titre français
// avec le TMDB »): a film of another language heard in French is listed under
// that language's name, which TMDB spells neither in French nor in English.
// Of the 729 names of his profile heard in French, 143 wore a French name.

const TMDB = 'https://image.tmdb.org/t/p/w500';

/** TMDB's answers by « language|searched », pages by number, posters kept. */
function fakeApi(
    answers: Record<string, TmdbSearchResult[]>,
    pages: Record<number, Omit<TmdbSearchResult, 'id'> | TmdbApiError> = {},
    files: Record<number, string[]> = {}
) {
    const asked: string[] = [];
    const search = async (
        query: string,
        _year: number | null,
        language: string
    ) => {
        asked.push(`${language}|${query}`);
        return answers[`${language}|${query}`] ?? [];
    };
    const page = async (tmdbId: number, language: string) => {
        asked.push(`${language}|#${tmdbId}`);
        const found = pages[tmdbId];
        if (!found) throw new TmdbApiError(404, 'Not found');
        if (found instanceof TmdbApiError) throw found;
        return { id: tmdbId, ...found } as never;
    };
    return {
        asked,
        api: {
            searchMovie: jest.fn(search),
            searchTv: jest.fn(search),
            getMovieSummary: jest.fn(page),
            getTvAiring: jest.fn(page),
            getPosterFiles: jest.fn(
                async (_type: 'movie' | 'tv', id: number) => {
                    asked.push(`images|#${id}`);
                    return files[id] ?? [];
                }
            ),
        },
    };
}

type FakeApi = ReturnType<typeof fakeApi>['api'];
const film = (api: FakeApi, title: string, poster?: string) =>
    resolveCardTitle(api, 'key', 'fr-FR', 'movie', title, poster);
const show = (api: FakeApi, title: string, poster?: string) =>
    resolveCardTitle(api, 'key', 'fr-FR', 'tv', title, poster);
const MISS = { tmdbId: null, title: null };

describe('titleLanguagesAbroad', () => {
    it('reads the label: its language first, then English', () => {
        expect(titleLanguagesAbroad('DE - Gipfel der Götter (2021)')).toEqual([
            'de-DE',
            'en-US',
        ]);
        expect(titleLanguagesAbroad('LAT - Sin aliento (2022)')).toEqual([
            'es-MX',
            'es-ES',
            'en-US',
        ]);
        // Shelves that write most of their names in English.
        expect(titleLanguagesAbroad('AR - The Bureau (2015)')?.[0]).toBe(
            'en-US'
        );
        expect(titleLanguagesAbroad('NF - DNA (2020)')).toEqual(['en-US']);
    });

    it('leaves a French title and one without a label alone', () => {
        expect(titleLanguagesAbroad('FR - Le Sommet des dieux')).toBeNull();
        expect(titleLanguagesAbroad('Gipfel der Götter (2021)')).toBeNull();
    });
});

describe('resolveCardTitle — a title of another language', () => {
    const SUMMIT = {
        id: 728754,
        title: 'Gipfel der Götter',
        original_title: 'Le Sommet des dieux',
        release_date: '2021-09-22',
        poster_path: '/de.jpg',
    };
    const SUMMIT_PAGE = {
        title: 'Le Sommet des dieux',
        original_title: 'Le Sommet des dieux',
        original_language: 'fr',
        overview: 'Un alpiniste disparu.',
        poster_path: '/fr.jpg',
    };

    it('finds it in its own language and wears its French name', async () => {
        const { api, asked } = fakeApi(
            { 'de-DE|Gipfel der Götter': [SUMMIT] },
            { 728754: SUMMIT_PAGE }
        );
        await expect(
            film(api, 'DE - Gipfel der Götter (2021)')
        ).resolves.toEqual({
            tmdbId: 728754,
            title: 'Le Sommet des dieux',
            poster: '/fr.jpg',
        });
        // Each language once, English (asked by the search before) not again.
        expect(asked).toEqual([
            'fr-FR|Gipfel der Götter',
            'en-US|Gipfel der Götter',
            'de-DE|Gipfel der Götter',
            'fr-FR|#728754',
        ]);
    });

    it('sends each search once, however many tries read its answer', async () => {
        const { api, asked } = fakeApi({});
        await expect(
            film(api, 'DE - Gipfel der Götter (2021)', `${TMDB}/none.jpg`)
        ).resolves.toEqual(MISS);
        // English and German are read by the match, then by the poster.
        expect(asked).toEqual([
            'fr-FR|Gipfel der Götter',
            'en-US|Gipfel der Götter',
            'de-DE|Gipfel der Götter',
        ]);
    });

    it('reads its French name from the French answer when it is there', async () => {
        const { api, asked } = fakeApi({
            'fr-FR|Gipfel der Götter': [{ ...SUMMIT, ...SUMMIT_PAGE }],
            'de-DE|Gipfel der Götter': [SUMMIT],
        });
        const verdict = await film(api, 'DE - Gipfel der Götter (2021)');
        expect(verdict.title).toBe('Le Sommet des dieux');
        expect(asked.some((ask) => ask.includes('#'))).toBe(false);
    });

    it('asks a title labelled « FR », or not at all, nothing more', async () => {
        for (const title of [
            'FR - Gipfel der Götter (2021)',
            'Gipfel der Götter (2021)',
        ]) {
            const { api, asked } = fakeApi(
                { 'de-DE|Gipfel der Götter': [SUMMIT] },
                { 728754: SUMMIT_PAGE }
            );
            await expect(film(api, title)).resolves.toEqual(MISS);
            expect(asked).toEqual([
                'fr-FR|Gipfel der Götter',
                'en-US|Gipfel der Götter',
            ]);
        }
    });

    it('asks English again when the French answer only has a namesake of another year', async () => {
        const { api } = fakeApi(
            {
                'fr-FR|Dangerous Liaisons': [
                    {
                        id: 859,
                        title: 'Les Liaisons dangereuses',
                        original_title: 'Dangerous Liaisons',
                        release_date: '1988-12-16',
                    },
                ],
                'en-US|Dangerous Liaisons': [
                    {
                        id: 926899,
                        title: 'Dangerous Liaisons',
                        original_title: 'Les Liaisons dangereuses',
                        release_date: '2022-07-05',
                    },
                ],
            },
            {
                926899: {
                    title: 'Les Liaisons dangereuses',
                    original_title: 'Les Liaisons dangereuses',
                    original_language: 'fr',
                },
            }
        );
        await expect(
            film(api, 'NF - Dangerous Liaisons (2022)')
        ).resolves.toMatchObject({
            tmdbId: 926899,
            title: 'Les Liaisons dangereuses',
        });
    });

    it('is a miss when its number is gone, and for a client without numbers', async () => {
        const answers = { 'de-DE|Gipfel der Götter': [SUMMIT] };
        const gone = fakeApi(answers);
        await expect(
            film(gone.api, 'DE - Gipfel der Götter (2021)')
        ).resolves.toEqual(MISS);
        const { searchMovie, searchTv, getPosterFiles } = fakeApi(answers).api;
        await expect(
            resolveCardTitle(
                { searchMovie, searchTv, getPosterFiles },
                'key',
                'fr-FR',
                'movie',
                'DE - Gipfel der Götter (2021)'
            )
        ).resolves.toEqual(MISS);
    });

    it('lets any other TMDB error up: the pass waits or stops', async () => {
        const { api } = fakeApi(
            { 'de-DE|Gipfel der Götter': [SUMMIT] },
            { 728754: new TmdbApiError(429, 'Too many') }
        );
        await expect(
            film(api, 'DE - Gipfel der Götter (2021)')
        ).rejects.toMatchObject({ status: 429 });
    });
});

describe('resolveCardTitle — the provider’s poster names a film abroad', () => {
    const SK1 = {
        id: 291264,
        title: 'SK1',
        original_title: "L'Affaire SK1",
        release_date: '2014-11-20',
        poster_path: '/sk1-en.jpg',
    };
    const SK1_PAGE = {
        title: "L'Affaire SK1",
        original_title: "L'Affaire SK1",
        original_language: 'fr',
        poster_path: '/sk1-fr.jpg',
    };

    it('takes the one that shows it in a language, no other request', async () => {
        const { api, asked } = fakeApi(
            { 'en-US|Serial Killer 1': [SK1] },
            { 291264: SK1_PAGE }
        );
        await expect(
            film(api, 'AL - Serial Killer 1 (2014)', `${TMDB}/sk1-en.jpg`)
        ).resolves.toEqual({
            tmdbId: 291264,
            title: "L'Affaire SK1",
            poster: '/sk1-fr.jpg',
        });
        expect(asked.some((ask) => ask.startsWith('images'))).toBe(false);
    });

    it('else the one that keeps it, asked among those of its year only', async () => {
        const { api, asked } = fakeApi(
            {
                'en-US|Serial Killer 1': [
                    { id: 1, title: 'A Killer', release_date: '1999-01-01' },
                    { id: 2, title: 'Serial', release_date: '2015-01-01' },
                    SK1,
                ],
            },
            { 291264: SK1_PAGE },
            { 1: ['/kept.jpg'], 291264: ['/sk1-en.jpg', '/kept.jpg'] }
        );
        await expect(
            film(api, 'AL - Serial Killer 1 (2014)', `${TMDB}/kept.jpg`)
        ).resolves.toMatchObject({ title: "L'Affaire SK1" });
        expect(asked.filter((ask) => ask.startsWith('images'))).toEqual([
            'images|#2',
            'images|#291264',
        ]);
    });

    it('never from a poster that is not TMDB’s', async () => {
        const { api } = fakeApi(
            { 'en-US|Serial Killer 1': [SK1] },
            { 291264: SK1_PAGE }
        );
        await expect(
            film(
                api,
                'AL - Serial Killer 1 (2014)',
                'https://provider.example/sk1-en.jpg'
            )
        ).resolves.toEqual(MISS);
        expect(api.getPosterFiles).not.toHaveBeenCalled();
    });

    const BRITISH = {
        id: 26921,
        name: 'The Bureau',
        original_name: 'The Bureau',
        first_air_date: '2015-01-01',
        poster_path: '/british.jpg',
        overview: 'Une autre série.',
    };
    const LEGENDS = {
        id: 62476,
        name: 'The Bureau: The Legends',
        original_name: 'Le Bureau des légendes',
        first_air_date: '2015-04-27',
        poster_path: '/legendes.jpg',
    };
    const LEGENDS_PAGE = {
        name: 'Le Bureau des légendes',
        original_name: 'Le Bureau des légendes',
        original_language: 'fr',
        poster_path: '/legendes-fr.jpg',
    };

    it('corrects a namesake that has no name to give', async () => {
        const { api } = fakeApi(
            {
                'fr-FR|The Bureau': [BRITISH],
                'en-US|The Bureau': [BRITISH, LEGENDS],
            },
            { 62476: LEGENDS_PAGE }
        );
        await expect(
            show(api, 'AR - The Bureau (2015) (FR)', `${TMDB}/legendes.jpg`)
        ).resolves.toEqual({
            tmdbId: 62476,
            title: 'Le Bureau des légendes',
            poster: '/legendes-fr.jpg',
        });
    });

    it('keeps that namesake when the poster is its own, nothing more asked', async () => {
        const { api, asked } = fakeApi({
            'fr-FR|The Bureau': [BRITISH],
            'en-US|The Bureau': [BRITISH, LEGENDS],
        });
        await expect(
            show(api, 'AR - The Bureau (2015)', `${TMDB}/british.jpg`)
        ).resolves.toEqual({
            tmdbId: 26921,
            title: null,
            poster: '/british.jpg',
        });
        expect(asked).toEqual(['fr-FR|The Bureau']);
    });

    it('never checks a French title’s match', async () => {
        const { api, asked } = fakeApi({ 'fr-FR|The Bureau': [BRITISH] });
        await expect(
            show(api, 'FR - The Bureau (2015)', `${TMDB}/legendes.jpg`)
        ).resolves.toMatchObject({ tmdbId: 26921, title: null });
        expect(asked).toEqual(['fr-FR|The Bureau']);
    });
});

describe('a film TMDB has no French page of', () => {
    const TITLE = 'DE - Die Kinder aus der Silberstraße (2025)';
    const SEARCHED = 'de-DE|Die Kinder aus der Silberstraße';
    const SILVER = {
        id: 1227608,
        title: 'Die Kinder aus der Silberstraße',
        original_title: 'Børnene fra Sølvgade',
        release_date: '2025-02-06',
        poster_path: '/silver.jpg',
    };
    /** TMDB's answer without a translation: the original title, no synopsis. */
    const UNTOLD = {
        title: 'Børnene fra Sølvgade',
        original_title: 'Børnene fra Sølvgade',
        original_language: 'da',
        overview: '',
        poster_path: '/silver.jpg',
    };

    it('gives no name of a third language', async () => {
        const { api } = fakeApi({ [SEARCHED]: [SILVER] }, { 1227608: UNTOLD });
        await expect(film(api, TITLE)).resolves.toEqual(MISS);
    });

    it('is matched by the provider’s poster, found by its original title', async () => {
        const { api } = fakeApi({ [SEARCHED]: [SILVER] }, { 1227608: UNTOLD });
        await expect(film(api, TITLE, `${TMDB}/silver.jpg`)).resolves.toEqual({
            tmdbId: 1227608,
            title: null,
            poster: '/silver.jpg',
            original: 'Børnene fra Sølvgade',
        });
    });

    it('does not hide the right one: an unknown namesake is passed over', async () => {
        const { api } = fakeApi(
            {
                'hu-HU|The Tiger': [
                    {
                        id: 5,
                        title: 'A tigris',
                        original_title: 'Le Tigre',
                        release_date: '2025-10-01',
                        poster_path: '/tigre.jpg',
                    },
                ],
                'en-US|The Tiger': [
                    {
                        id: 1399843,
                        title: 'The Tiger',
                        original_title: 'The Tiger',
                        release_date: '2024-12-09',
                    },
                ],
            },
            {
                5: {
                    title: 'Le Tigre',
                    original_title: 'Le Tigre',
                    overview: 'Un char seul.',
                },
                1399843: {
                    title: 'The Tiger',
                    original_title: 'The Tiger',
                    original_language: 'en',
                    overview: '',
                },
            }
        );
        await expect(
            film(api, 'HU - The Tiger (2025)', `${TMDB}/tigre.jpg`)
        ).resolves.toMatchObject({ tmdbId: 5, title: 'Le Tigre' });
    });

    it('wears an original title its French page keeps', async () => {
        const HEIST = {
            name: 'La casa de papel',
            original_name: 'La casa de papel',
            original_language: 'es',
            first_air_date: '2017-05-02',
            overview: 'Huit voleurs.',
        };
        const { api } = fakeApi(
            {
                'de-DE|Haus des Geldes': [
                    { id: 71446, ...HEIST, name: 'Haus des Geldes' },
                ],
            },
            { 71446: HEIST }
        );
        await expect(
            show(api, 'DE - Haus des Geldes (2017)')
        ).resolves.toMatchObject({ title: 'La casa de papel' });
    });

    it('by its number: the provider’s name stays, unless Hugo chose the film', async () => {
        const byNumber = (title: string, chosen?: boolean) =>
            resolveCardTitleById(
                fakeApi({}, { 1227608: UNTOLD }).api,
                'key',
                'fr-FR',
                'movie',
                1227608,
                title,
                chosen
            );
        await expect(byNumber(TITLE)).resolves.toMatchObject({
            tmdbId: 1227608,
            title: null,
        });
        await expect(byNumber(TITLE, true)).resolves.toMatchObject({
            title: 'Børnene fra Sølvgade',
        });
        // A title labelled in French: judged as it was.
        await expect(
            byNumber('FR - Les Enfants de la rue (2025)')
        ).resolves.toMatchObject({ title: 'Børnene fra Sølvgade' });
    });
});
