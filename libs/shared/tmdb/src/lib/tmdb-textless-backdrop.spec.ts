import { TmdbApiClient } from './tmdb-api-client';
import { TmdbIdResolver } from './tmdb-id-resolver';
import { TmdbMemoryCache } from './tmdb-memory-cache';
import { TmdbMetadataClient } from './tmdb-metadata-client';
import { buildDetailsLookupKey } from './tmdb-matcher';
import {
    pickTextlessBackdrop,
    withTextlessBackdrop,
} from './tmdb-textless-backdrop';

afterEach(() => jest.restoreAllMocks());

describe('pickTextlessBackdrop', () => {
    it('takes the best-voted backdrop that has no text on it', () => {
        expect(
            pickTextlessBackdrop([
                { file_path: '/titled.jpg', iso_639_1: 'fr', vote_average: 9 },
                { file_path: '/plain-low.jpg', iso_639_1: null, vote_average: 5.2 },
                { file_path: '/plain-best.jpg', iso_639_1: null, vote_average: 5.6 },
                { file_path: '/plain-mid.jpg', vote_average: 5.4 },
            ])
        ).toBe('/plain-best.jpg');
    });

    it('breaks a tie on votes, then width, then keeps TMDB order', () => {
        expect(
            pickTextlessBackdrop([
                { file_path: '/a.jpg', iso_639_1: null, vote_average: 5, vote_count: 2 },
                { file_path: '/b.jpg', iso_639_1: null, vote_average: 5, vote_count: 3 },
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
        expect(pickTextlessBackdrop([{ file_path: '', iso_639_1: null }])).toBeNull();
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
        });
    });

    it('marks a payload without images as checked, with no textless backdrop', () => {
        expect(withTextlessBackdrop({ id: 1 })).toEqual({
            id: 1,
            textless_backdrop_path: null,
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
            expect(url.searchParams.get('include_image_language')).toBe(
                'null'
            );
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
        });
        const open = () =>
            client.enrichMovie({ tmdbId: 1, title: 'Northstar Harbor' });

        expect((await open())?.textless_backdrop_path).toBe('/plain.jpg');
        expect((await open())?.textless_backdrop_path).toBe('/plain.jpg');
        expect(request).toHaveBeenCalledTimes(1);
    });
});
