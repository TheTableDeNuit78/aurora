import { TmdbApiClient } from './tmdb-api-client';
import { TmdbIdResolver } from './tmdb-id-resolver';
import { TmdbMemoryCache } from './tmdb-memory-cache';
import { TmdbMetadataClient } from './tmdb-metadata-client';
import { buildDetailsLookupKey } from './tmdb-matcher';
import { withTextlessBackdrop } from './tmdb-textless-backdrop';

const pickSecondTextlessBackdrop = (backdrops?: unknown) =>
    withTextlessBackdrop({ images: { backdrops } } as Parameters<
        typeof withTextlessBackdrop
    >[0]).textless_backdrop_path_2;

const pickTextlessBackdrop = (backdrops?: unknown) =>
    withTextlessBackdrop({ images: { backdrops } } as Parameters<
        typeof withTextlessBackdrop
    >[0]).textless_backdrop_path;

afterEach(() => jest.restoreAllMocks());

describe('pickTextlessBackdrop', () => {
    it('takes the best-voted backdrop that has no text on it', () => {
        expect(
            pickTextlessBackdrop([
                { file_path: '/titled.jpg', iso_639_1: 'fr', vote_average: 9 },
                {
                    file_path: '/plain-low.jpg',
                    iso_639_1: null,
                    vote_average: 5.2,
                },
                {
                    file_path: '/plain-best.jpg',
                    iso_639_1: null,
                    vote_average: 5.6,
                },
                { file_path: '/plain-mid.jpg', vote_average: 5.4 },
            ])
        ).toBe('/plain-best.jpg');
    });

    it('breaks a tie on votes, then width, then keeps TMDB order', () => {
        expect(
            pickTextlessBackdrop([
                {
                    file_path: '/a.jpg',
                    iso_639_1: null,
                    vote_average: 5,
                    vote_count: 2,
                },
                {
                    file_path: '/b.jpg',
                    iso_639_1: null,
                    vote_average: 5,
                    vote_count: 3,
                },
            ])
        ).toBe('/b.jpg');
        expect(
            pickTextlessBackdrop([
                { file_path: '/narrow.jpg', iso_639_1: null, width: 1280 },
                { file_path: '/wide.jpg', iso_639_1: null, width: 3840 },
            ])
        ).toBe('/wide.jpg');
        expect(
            pickTextlessBackdrop([
                { file_path: '/first.jpg', iso_639_1: null },
                { file_path: '/second.jpg', iso_639_1: null },
            ])
        ).toBe('/first.jpg');
    });

    it('has none when every backdrop carries text, or there is no list', () => {
        expect(
            pickTextlessBackdrop([{ file_path: '/x.jpg', iso_639_1: 'en' }])
        ).toBeNull();
        expect(
            pickTextlessBackdrop([{ file_path: '', iso_639_1: null }])
        ).toBeNull();
        expect(pickTextlessBackdrop(undefined)).toBeNull();
    });
});

describe('withTextlessBackdrop', () => {
    it('keeps the chosen path and drops the image list from the payload', () => {
        const details = withTextlessBackdrop({
            id: 1,
            backdrop_path: '/titled.jpg',
            images: {
                backdrops: [{ file_path: '/plain.jpg', iso_639_1: null }],
            },
        });

        expect(details).toEqual({
            id: 1,
            backdrop_path: '/titled.jpg',
            textless_backdrop_path: '/plain.jpg',
            textless_backdrop_path_2: null,
        });
    });

    it('marks a payload without images as checked, with no textless backdrop', () => {
        expect(withTextlessBackdrop({ id: 1 })).toEqual({
            id: 1,
            textless_backdrop_path: null,
            textless_backdrop_path_2: null,
        });
    });
});

describe('TMDB details requests', () => {
    it('ask for the textless images only, and return the chosen one', async () => {
        const urls: URL[] = [];
        jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
            urls.push(new URL(String(input)));
            return Response.json({
                id: 1,
                images: {
                    backdrops: [{ file_path: '/plain.jpg', iso_639_1: null }],
                },
            });
        });
        const api = new TmdbApiClient();

        const movie = await api.getMovieDetails(1, 'fr-FR', 'key');
        const tv = await api.getTvDetails(1, 'fr-FR', 'key');

        for (const url of urls) {
            expect(url.searchParams.get('append_to_response')).toMatch(
                /(^|,)images(,|$)/
            );
            expect(url.searchParams.get('include_image_language')).toBe('null');
        }
        for (const details of [movie, tv]) {
            expect(details.textless_backdrop_path).toBe('/plain.jpg');
            expect(details).not.toHaveProperty('images');
        }
    });

    it('upgrades a fresh payload cached before the textless backdrop, once', async () => {
        const runtime = {
            isEnabled: () => true,
            apiKey: () => 'key',
            language: () => 'en-US',
            appLanguage: () => 'en',
        };
        const cache = new TmdbMemoryCache();
        const api = new TmdbApiClient();
        const client = new TmdbMetadataClient(
            runtime,
            api,
            cache,
            new TmdbIdResolver(runtime, api, cache)
        );
        // Cached with the age classification, before the textless backdrop.
        await cache.set({
            mediaType: 'movie',
            lookupKey: buildDetailsLookupKey(1),
            language: 'en-US',
            tmdbId: 1,
            payload: JSON.stringify({
                id: 1,
                title: 'Northstar Harbor',
                original_language: 'en',
                overview: 'Cached plot',
                release_dates: { results: [] },
            }),
        });
        const request = jest.spyOn(api, 'getMovieDetails').mockResolvedValue({
            id: 1,
            title: 'Northstar Harbor',
            original_language: 'en',
            overview: 'Cached plot',
            release_dates: { results: [] },
            textless_backdrop_path: '/plain.jpg',
            textless_backdrop_path_2: null,
        });
        const open = () =>
            client.enrichMovie({ tmdbId: 1, title: 'Northstar Harbor' });

        expect((await open())?.textless_backdrop_path).toBe('/plain.jpg');
        expect((await open())?.textless_backdrop_path).toBe('/plain.jpg');
        expect(request).toHaveBeenCalledTimes(1);
    });
});

// C261 (Hugo, 1 Dec 2026 at 03:36: « Et la deuxième image, oui »): Films'
// and Series' showcase fades to a second wide image with no text on it.
describe('the second textless backdrop', () => {
    const ranked = [
        { file_path: '/titled-best.jpg', iso_639_1: 'fr', vote_average: 9 },
        { file_path: '/plain-third.jpg', iso_639_1: null, vote_average: 5.2 },
        { file_path: '/plain-best.jpg', iso_639_1: null, vote_average: 5.6 },
        { file_path: '/titled-next.jpg', iso_639_1: 'en', vote_average: 5.5 },
        { file_path: '/plain-second.jpg', vote_average: 5.4 },
    ];

    it('is the second of the same ranking, never one with text on it', () => {
        expect(pickTextlessBackdrop(ranked)).toBe('/plain-best.jpg');
        expect(pickSecondTextlessBackdrop(ranked)).toBe('/plain-second.jpg');
    });

    it('breaks a tie as the first one does: votes, width, then TMDB order', () => {
        expect(
            pickSecondTextlessBackdrop([
                {
                    file_path: '/few-votes.jpg',
                    iso_639_1: null,
                    vote_average: 5,
                    vote_count: 2,
                },
                { file_path: '/best.jpg', iso_639_1: null, vote_average: 6 },
                {
                    file_path: '/more-votes.jpg',
                    iso_639_1: null,
                    vote_average: 5,
                    vote_count: 3,
                },
            ])
        ).toBe('/more-votes.jpg');
        expect(
            pickSecondTextlessBackdrop([
                { file_path: '/first.jpg', iso_639_1: null },
                { file_path: '/second.jpg', iso_639_1: null },
                { file_path: '/third.jpg', iso_639_1: null },
            ])
        ).toBe('/second.jpg');
    });

    it('is never the first one again, even listed twice', () => {
        expect(
            pickSecondTextlessBackdrop([
                { file_path: '/same.jpg', iso_639_1: null, vote_average: 6 },
                { file_path: '/same.jpg', iso_639_1: null, vote_average: 6 },
                { file_path: '/other.jpg', iso_639_1: null, vote_average: 4 },
            ])
        ).toBe('/other.jpg');
    });

    it('has none with one textless backdrop, or none at all', () => {
        expect(
            pickSecondTextlessBackdrop([
                { file_path: '/only.jpg', iso_639_1: null },
                { file_path: '/titled.jpg', iso_639_1: 'fr' },
                { file_path: ' ', iso_639_1: null },
            ])
        ).toBeNull();
        expect(pickSecondTextlessBackdrop([])).toBeNull();
        expect(pickSecondTextlessBackdrop(undefined)).toBeNull();
    });

    it('is kept beside the first one, and the image list dropped', () => {
        expect(
            withTextlessBackdrop({ id: 1, images: { backdrops: ranked } })
        ).toEqual({
            id: 1,
            textless_backdrop_path: '/plain-best.jpg',
            textless_backdrop_path_2: '/plain-second.jpg',
        });
    });

    it('upgrades a fresh payload cached with the first one only, once', async () => {
        const runtime = {
            isEnabled: () => true,
            apiKey: () => 'key',
            language: () => 'en-US',
            appLanguage: () => 'en',
        };
        const cache = new TmdbMemoryCache();
        const api = new TmdbApiClient();
        const client = new TmdbMetadataClient(
            runtime,
            api,
            cache,
            new TmdbIdResolver(runtime, api, cache)
        );
        // Cached with the first textless backdrop, before C261.
        await cache.set({
            mediaType: 'tv',
            lookupKey: buildDetailsLookupKey(2),
            language: 'en-US',
            tmdbId: 2,
            payload: JSON.stringify({
                id: 2,
                name: 'Harbor Lights',
                original_language: 'en',
                overview: 'Cached plot',
                content_ratings: { results: [] },
                textless_backdrop_path: '/plain-best.jpg',
            }),
        });
        jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
            Response.json({
                id: 2,
                name: 'Harbor Lights',
                original_language: 'en',
                overview: 'Cached plot',
                content_ratings: { results: [] },
                images: { backdrops: ranked },
            })
        );
        const request = jest.spyOn(api, 'getTvDetails');
        const open = () =>
            client.enrichTv({ tmdbId: 2, title: 'Harbor Lights' });

        expect((await open())?.textless_backdrop_path_2).toBe(
            '/plain-second.jpg'
        );
        expect((await open())?.textless_backdrop_path_2).toBe(
            '/plain-second.jpg'
        );
        expect(request).toHaveBeenCalledTimes(1);
    });
});
