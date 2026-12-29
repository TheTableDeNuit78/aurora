import { TestBed } from '@angular/core/testing';
import {
    TmdbApiService,
    TmdbCacheService,
    TmdbRuntimeService,
} from '@iptvnator/services';
import type { TmdbCacheEntry } from '@iptvnator/shared/interfaces';
import { knownPlatformsOf } from './known-platforms';
import { PlatformTitlesService } from './platform-titles.service';

const row = (provider_id: number, provider_name: string) => ({
    provider_id,
    provider_name,
});
const NETFLIX = { key: 'netflix', label: 'Netflix', ids: [8, 1796] };

// Idea 65 (Hugo, 22 Dec 2026, #2548): Films and Series by platform.
describe('knownPlatformsOf', () => {
    it('keeps the platforms people name, in the row’s order, with every id of each', () => {
        expect(
            knownPlatformsOf([
                row(381, 'Canal+'),
                row(2, 'Apple TV'),
                row(582, 'Paramount+ Amazon Channel'),
                row(337, 'Disney Plus'),
                row(1796, 'Netflix Standard with Ads'),
                row(8, 'Netflix'),
            ])
        ).toEqual([
            NETFLIX,
            { key: 'disney', label: 'Disney+', ids: [337] },
            { key: 'canal', label: 'Canal+', ids: [381] },
        ]);
    });

    it('knows a platform under a new name by its id, a new offer by its name', () => {
        expect(
            knownPlatformsOf([
                row(2, 'Apple TV'),
                row(350, 'Apple TV'),
                row(4321, 'HBO Max'),
            ])
        ).toEqual([
            { key: 'hbo-max', label: 'HBO Max', ids: [4321] },
            { key: 'apple-tv', label: 'Apple TV+', ids: [350] },
        ]);
    });

    it('offers nothing TMDB does not list', () => {
        expect(knownPlatformsOf([])).toEqual([]);
    });
});

describe('PlatformTitlesService', () => {
    const getPlatforms = jest.fn();
    const getPlatformTitles = jest.fn();
    // The entry asks TMDB a path: read back into what was asked.
    const request = async (
        path: string,
        asked: Record<string, string>,
        key: string
    ) => {
        const kind = path.split('/').pop();
        const { language, watch_region: region, page } = asked;
        if (path.startsWith('/watch/providers/')) {
            const results = await getPlatforms(kind, region, language, key);
            return { results };
        }
        const providers = asked['with_watch_providers'].split('|').map(Number);
        const wanted = { providers, region, page: Number(page) };
        return getPlatformTitles(kind, wanted, language, key);
    };
    const rows = new Map<string, TmdbCacheEntry>();
    let fresh = true;
    let service: PlatformTitlesService;

    beforeEach(() => {
        rows.clear();
        fresh = true;
        getPlatforms.mockReset();
        getPlatformTitles.mockReset();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: TmdbApiService,
                    useValue: { request },
                },
                {
                    provide: TmdbRuntimeService,
                    useValue: {
                        isEnabled: () => true,
                        language: () => 'fr-FR',
                        apiKey: () => 'k',
                    },
                },
                {
                    provide: TmdbCacheService,
                    useValue: {
                        get: async (type: string, key: string) =>
                            rows.get(`${type} ${key}`) ?? null,
                        set: async (entry: TmdbCacheEntry) =>
                            void rows.set(
                                `${entry.mediaType} ${entry.lookupKey}`,
                                entry
                            ),
                        isFresh: () => fresh,
                    },
                },
            ],
        });
        service = TestBed.inject(PlatformTitlesService);
    });

    const pagesAsked = () =>
        getPlatformTitles.mock.calls.map(([, asked]) => asked.page);

    it('asks France’s platforms once, then reads them from the base', async () => {
        getPlatforms.mockResolvedValue([row(8, 'Netflix')]);
        const first = await service.platforms('movie');
        expect(first.map((platform) => platform.key)).toEqual(['netflix']);
        expect(getPlatforms).toHaveBeenCalledWith('movie', 'FR', 'fr-FR', 'k');

        expect(await service.platforms('movie')).toEqual(first);
        expect(getPlatforms).toHaveBeenCalledTimes(1);

        fresh = false;
        await service.platforms('movie');
        expect(getPlatforms).toHaveBeenCalledTimes(2);
    });

    it('asks five pages at a time and never past the last one', async () => {
        getPlatformTitles.mockImplementation(async (_kind, { page }) => ({
            total_pages: 7,
            results: [{ id: page, title: `Film ${page}` }],
        }));
        const first = await service.titles('movie', NETFLIX, 0);
        expect(pagesAsked()).toEqual([1, 2, 3, 4, 5]);
        expect(first.titles.map(({ title }) => title)).toEqual(
            [1, 2, 3, 4, 5].map((page) => `Film ${page}`)
        );
        expect(first.more).toBe(true);
        expect(getPlatformTitles).toHaveBeenCalledWith(
            'movie',
            { providers: [8, 1796], region: 'FR', page: 1 },
            'fr-FR',
            'k'
        );

        getPlatformTitles.mockClear();
        const second = await service.titles('movie', NETFLIX, 1);
        expect(pagesAsked()).toEqual([6, 7]);
        expect(second.more).toBe(false);
    });

    it('keeps the French name, the original one when it differs, and the year', async () => {
        getPlatformTitles.mockResolvedValue({
            total_pages: 1,
            results: [
                {
                    id: 1,
                    name: 'Mercredi',
                    original_name: 'Wednesday',
                    first_air_date: '2022-11-23',
                },
                { id: 2, name: 'Lupin', original_name: 'Lupin' },
                { id: 3 },
            ],
        });
        expect(await service.titles('tv', NETFLIX, 0)).toEqual({
            titles: [
                { title: 'Mercredi', originalTitle: 'Wednesday', year: 2022 },
                { title: 'Lupin', year: null },
            ],
            more: false,
        });
    });

    it('keeps nothing of a refusal: the next ask goes back to TMDB', async () => {
        getPlatformTitles.mockRejectedValueOnce(new Error('429'));
        await expect(service.titles('movie', NETFLIX, 0)).rejects.toThrow(
            '429'
        );
        expect(rows.size).toBe(0);
        getPlatformTitles.mockResolvedValue({ total_pages: 1, results: [] });
        expect(await service.titles('movie', NETFLIX, 0)).toEqual({
            titles: [],
            more: false,
        });
    });
});
