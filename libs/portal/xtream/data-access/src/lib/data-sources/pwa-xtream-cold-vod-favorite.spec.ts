import { TestBed } from '@angular/core/testing';
import { PlaylistsService } from '@iptvnator/services';
import { of } from 'rxjs';
import { XtreamApiService } from '../services/xtream-api.service';
import { PwaXtreamDataSource } from './pwa-xtream-data-source';

describe('PWA cold VOD favorite actions', () => {
    const credentials = {
        serverUrl: 'http://demo.example',
        username: 'demo',
        password: 'demo',
    };
    const api = { getStreams: jest.fn() };
    let source: PwaXtreamDataSource;
    beforeEach(() => {
        localStorage.clear();
        api.getStreams.mockReset();
        TestBed.configureTestingModule({
            providers: [
                PwaXtreamDataSource,
                { provide: XtreamApiService, useValue: api },
                {
                    provide: PlaylistsService,
                    useValue: {
                        getPlaylistById: () =>
                            of({ _id: 'p1', title: 'Portal', ...credentials }),
                    },
                },
            ],
        });
        source = TestBed.inject(PwaXtreamDataSource);
    });
    afterEach(() => {
        jest.restoreAllMocks();
        localStorage.clear();
    });

    it('saves a favorite without rewriting independent Recent when history storage is full', async () => {
        api.getStreams.mockResolvedValue([
            { stream_id: 42, name: 'Duna', category_id: '2656' },
        ]);
        const recent = JSON.stringify({
            p1: [
                {
                    id: 'movie:42',
                    viewedAt: '2026-10-26T10:00:00Z',
                    collectionItem: {
                        xtream_id: 42,
                        type: 'movie',
                        title: 'Duna',
                    },
                },
            ],
        });
        localStorage.setItem('xtream-recent-items', recent);
        const set = localStorage.setItem.bind(localStorage);
        const writes = jest
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementation((key, value) => {
                if (key === 'xtream-recent-items')
                    throw new DOMException(
                        'Storage full',
                        'QuotaExceededError'
                    );
                set(key, value);
            });
        const ref = {
            id: 42,
            type: 'movie' as const,
            identity: { tmdbId: 100, releaseYear: 2024 },
        };
        await source.addFavorite(ref, 'p1');
        expect(await source.isFavorite(ref, 'p1')).toBe(true);
        expect((await source.getFavorites('p1'))[0]).toMatchObject({
            tmdb_id: 100,
            release_year: 2024,
        });
        expect(localStorage.getItem('xtream-recent-items')).toBe(recent);
        expect(
            writes.mock.calls.some(([key]) => key === 'xtream-recent-items')
        ).toBe(false);
    });

    it.each([undefined, 100])(
        'hydrates the typed catalog before saving a new cold favorite (tmdb=%p)',
        async (tmdb_id) => {
            api.getStreams.mockResolvedValue([
                {
                    stream_id: 42,
                    name: 'Duna',
                    category_id: '2656',
                    container_extension: null,
                    tmdb_id,
                },
            ]);
            const ref = {
                id: 42,
                type: 'movie' as const,
                identity: { tmdbId: 100, releaseYear: 2024 },
            };
            await source.setContentMetadataIfMissing(ref, 'p1', ref.identity);
            expect(api.getStreams).not.toHaveBeenCalled();
            await source.addFavorite(ref, 'p1');
            expect(api.getStreams).toHaveBeenCalledTimes(1);
            expect(api.getStreams).toHaveBeenCalledWith(
                expect.objectContaining(credentials),
                'movie'
            );
            expect(await source.isFavorite(ref, 'p1')).toBe(true);
            expect((await source.getFavorites('p1'))[0]).toMatchObject({
                xtream_id: 42,
                type: 'movie',
                title: 'Duna',
                tmdb_id: 100,
                release_year: 2024,
            });
        }
    );

    it('applies detail identity when catalog hydration finishes after the initial backfill', async () => {
        api.getStreams.mockResolvedValue([
            {
                stream_id: 42,
                name: 'Duna',
                category_id: '2656',
                container_extension: null,
            },
        ]);
        const ref = {
            id: 42,
            type: 'movie' as const,
            identity: { tmdbId: 100 },
        };
        await source.setContentMetadataIfMissing(ref, 'p1', ref.identity);
        await source.getContent('p1', credentials, 'movie');
        await source.addFavorite(ref, 'p1');
        expect(await source.isFavorite(ref, 'p1')).toBe(true);
        expect((await source.getFavorites('p1'))[0]).toMatchObject({
            tmdb_id: 100,
        });
    });

    // 3R-E2E-XTREAM-FAVORITES-RESTORE-INSTABLE-F4 (xtream-favorites-restore
    // .e2e.ts:540): the star pressed once the detail showed, before the
    // detail's backfill had written its identity into Recent, failed with
    // FAVORITE_SAVE_FAILED while the catalog could not load. The save carries
    // that same detail: either order gives the same favorite.
    const detail = {
        tmdbId: 100,
        releaseYear: 2024,
        originalTitle: 'Dune',
        backdropUrl: 'http://demo.example/dune.jpg',
    };
    const savedWithDetail = {
        xtream_id: 42,
        type: 'movie',
        title: 'Duna',
        tmdb_id: 100,
        release_year: 2024,
        original_title: 'Dune',
        backdrop_url: 'http://demo.example/dune.jpg',
    };
    const backfill = () =>
        source.setContentMetadataIfMissing(
            { id: 42, type: 'movie' },
            'p1',
            detail
        );
    const savedSnapshot = () =>
        JSON.parse(localStorage.getItem('xtream-collection-items') ?? '{}').p1[
            'movie:42'
        ];

    it.each(['before', 'after'] as const)(
        'saves a cold Recent favorite with the detail identity, the Recent backfill %s the press',
        async (when) => {
            api.getStreams.mockRejectedValue(new Error('offline'));
            localStorage.setItem(
                'xtream-recent-items',
                JSON.stringify({
                    p1: [
                        {
                            id: 'movie:42',
                            viewedAt: '2026-10-01T12:00:00.000Z',
                            collectionItem: {
                                id: 42,
                                xtream_id: 42,
                                type: 'movie',
                                title: 'Duna',
                            },
                        },
                    ],
                })
            );
            const ref = { id: 42, type: 'movie' as const, identity: detail };
            if (when === 'before') await backfill();
            await source.addFavorite(ref, 'p1');
            if (when === 'after') await backfill();
            expect(await source.isFavorite(ref, 'p1')).toBe(true);
            expect(savedSnapshot()).toMatchObject(savedWithDetail);
            expect(
                JSON.parse(localStorage.getItem('xtream-recent-items') ?? '{}')
                    .p1[0]
            ).toMatchObject({
                viewedAt: '2026-10-01T12:00:00.000Z',
                collectionItem: { tmdb_id: 100, release_year: 2024 },
            });
        }
    );

    it.each(['before', 'after'] as const)(
        'saves a removed cold favorite again with the detail identity, the backfill %s the press',
        async (when) => {
            api.getStreams.mockRejectedValue(new Error('offline'));
            localStorage.setItem(
                'xtream-favorites',
                JSON.stringify({ p1: ['movie:42'] })
            );
            localStorage.setItem(
                'xtream-collection-items',
                JSON.stringify({
                    p1: {
                        'movie:42': {
                            id: 42,
                            xtream_id: 42,
                            type: 'movie',
                            title: 'Duna',
                        },
                    },
                })
            );
            const ref = { id: 42, type: 'movie' as const, identity: detail };
            if (when === 'before') await backfill();
            await source.removeFavorite(ref, 'p1');
            expect(await source.isFavorite(ref, 'p1')).toBe(false);
            await source.addFavorite(ref, 'p1');
            if (when === 'after') await backfill();
            expect(await source.isFavorite(ref, 'p1')).toBe(true);
            expect(savedSnapshot()).toMatchObject(savedWithDetail);
        }
    );

    it('never completes a cold Recent snapshot the detail contradicts', async () => {
        api.getStreams.mockRejectedValue(new Error('offline'));
        localStorage.setItem(
            'xtream-recent-items',
            JSON.stringify({
                p1: [
                    {
                        id: 'movie:42',
                        viewedAt: '2026-10-01T12:00:00.000Z',
                        collectionItem: {
                            id: 42,
                            xtream_id: 42,
                            type: 'movie',
                            title: 'Duna',
                            tmdb_id: 200,
                        },
                    },
                ],
            })
        );
        const ref = { id: 42, type: 'movie' as const, identity: detail };
        await expect(source.addFavorite(ref, 'p1')).rejects.toThrow();
        expect(await source.isFavorite(ref, 'p1')).toBe(false);
        expect(await source.getFavorites('p1')).toEqual([]);
    });

    it.each([
        { items: [] },
        {
            items: [
                {
                    stream_id: 42,
                    name: 'Replacement',
                    category_id: '2656',
                    tmdb_id: 200,
                },
            ],
        },
    ])(
        'does not save absent or conflicting hydrated content %p',
        async ({ items }) => {
            api.getStreams.mockResolvedValue(items);
            const ref = {
                id: 42,
                type: 'movie' as const,
                identity: { tmdbId: 100 },
            };
            await expect(source.addFavorite(ref, 'p1')).rejects.toThrow();
            expect(await source.isFavorite(ref, 'p1')).toBe(false);
            expect(await source.getFavorites('p1')).toEqual([]);
        }
    );
});
