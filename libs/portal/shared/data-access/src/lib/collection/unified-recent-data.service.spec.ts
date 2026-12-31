import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { of } from 'rxjs';
import {
    DatabaseService,
    PlaylistsService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { HISTORY_PLAYLIST_BRIDGE } from '@iptvnator/services/history-events';
import {
    Channel,
    M3uRecentlyViewedItem,
    Playlist,
    PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import {
    collectionWriteStamp,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import { UnifiedRecentDataService } from './unified-recent-data.service';

describe('UnifiedRecentDataService', () => {
    let service: UnifiedRecentDataService;
    let store: { select: jest.Mock; dispatch: jest.Mock };
    let playlistsService: {
        getPlaylistById: jest.Mock;
        addM3uRecentlyViewed: jest.Mock;
        removeFromM3uRecentlyViewed: jest.Mock;
        removeFromPortalRecentlyViewed: jest.Mock;
        removeFromPlaylistRecentlyViewedBatch: jest.Mock;
    };
    let dbService: {
        getGlobalRecentlyViewed: jest.Mock;
        getRecentItems: jest.Mock;
        getRecentItemsOrThrow: jest.Mock;
        clearPlaylistRecentItems: jest.Mock;
        removeRecentItem: jest.Mock;
        removeRecentItemsBatch: jest.Mock;
        addRecentItem: jest.Mock;
        getContentByXtreamId: jest.Mock;
    };
    let xtreamDataSource: {
        addRecentItem: jest.Mock;
        getContentByXtreamId: jest.Mock;
        getRecentItems: jest.Mock;
        removeRecentItem: jest.Mock;
    };

    const playlistMeta = {
        _id: 'm3u-1',
        title: 'M3U List',
        count: 0,
        importDate: '2026-01-01T00:00:00.000Z',
        autoRefresh: false,
        recentlyViewed: [
            {
                source: 'm3u',
                id: 'https://example.com/2.m3u8',
                url: 'https://example.com/2.m3u8',
                title: 'Recent Channel',
                channel_id: 'channel-2',
                tvg_id: 'recent-two',
                category_id: 'live',
                added_at: '2026-03-26T11:00:00.000Z',
            },
        ],
    } satisfies PlaylistMeta;

    const channels: Channel[] = [
        {
            id: 'channel-1',
            name: 'Channel One',
            url: 'https://example.com/1.m3u8',
            group: { title: 'News' },
            tvg: {
                id: 'one',
                name: 'Channel One',
                url: '',
                logo: 'one.png',
                rec: '',
            },
            http: { referrer: '', 'user-agent': '', origin: '' },
            radio: 'false',
            epgParams: '',
        },
        {
            id: 'channel-2',
            name: 'Channel Two',
            url: 'https://example.com/2.m3u8',
            group: { title: 'Sports' },
            tvg: {
                id: '',
                name: 'Channel Two',
                url: '',
                logo: 'two.png',
                rec: '',
            },
            http: { referrer: '', 'user-agent': '', origin: '' },
            radio: 'false',
            epgParams: '',
        },
    ];

    const createPortalActivityElectronApi = (): Window['electron'] =>
        ({
            dbGetPlaylist: jest.fn(),
            dbRestoreXtreamFavorites: jest.fn(),
            dbGetRecentlyViewed: jest.fn(),
            dbClearRecentlyViewed: jest.fn(),
            dbGetAllGlobalFavorites: jest.fn(),
            dbGetGlobalRecentlyAdded: jest.fn(),
            dbAddFavorite: jest.fn(),
            dbRemoveFavorite: jest.fn(),
            dbGetFavorites: jest.fn(),
            dbReorderGlobalFavorites: jest.fn(),
            dbGetRecentItems: jest.fn(),
            dbAddRecentItem: jest.fn(),
            dbClearPlaylistRecentItems: jest.fn(),
            dbRemoveRecentItem: jest.fn(),
            dbRemoveRecentItemsBatch: jest.fn(),
            dbGetContentByXtreamId: jest.fn(),
        }) as unknown as Window['electron'];

    beforeEach(() => {
        Object.defineProperty(window, 'electron', {
            value: createPortalActivityElectronApi(),
            configurable: true,
        });
        store = {
            select: jest.fn(() => of([playlistMeta])),
            dispatch: jest.fn(),
        };
        playlistsService = {
            getPlaylistById: jest.fn().mockReturnValue(
                of({
                    _id: 'm3u-1',
                    playlist: { items: channels },
                } satisfies Partial<Playlist>)
            ),
            addM3uRecentlyViewed: jest.fn().mockReturnValue(
                of({
                    recentlyViewed: [
                        {
                            source: 'm3u',
                            id: 'https://example.com/1.m3u8',
                            url: 'https://example.com/1.m3u8',
                            title: 'Channel One',
                            category_id: 'live',
                            added_at: '2026-03-26T12:00:00.000Z',
                        },
                    ],
                })
            ),
            removeFromM3uRecentlyViewed: jest
                .fn()
                .mockReturnValue(of({ recentlyViewed: [] })),
            removeFromPortalRecentlyViewed: jest
                .fn()
                .mockReturnValue(of({ recentlyViewed: [] })),
            removeFromPlaylistRecentlyViewedBatch: jest
                .fn()
                .mockReturnValue(of({ recentlyViewed: [] })),
        };
        dbService = {
            getGlobalRecentlyViewed: jest.fn().mockResolvedValue([]),
            getRecentItems: jest.fn().mockResolvedValue([]),
            getRecentItemsOrThrow: jest.fn().mockResolvedValue([]),
            clearPlaylistRecentItems: jest.fn().mockResolvedValue(true),
            removeRecentItem: jest.fn().mockResolvedValue(true),
            removeRecentItemsBatch: jest.fn().mockResolvedValue(true),
            addRecentItem: jest.fn().mockResolvedValue(true),
            getContentByXtreamId: jest.fn().mockResolvedValue(null),
        };
        xtreamDataSource = {
            addRecentItem: jest.fn().mockResolvedValue(undefined),
            getContentByXtreamId: jest.fn().mockResolvedValue(null),
            getRecentItems: jest.fn().mockResolvedValue([]),
            removeRecentItem: jest.fn().mockResolvedValue(undefined),
        };

        TestBed.configureTestingModule({
            providers: [
                UnifiedRecentDataService,
                { provide: Store, useValue: store },
                { provide: PlaylistsService, useValue: playlistsService },
                { provide: DatabaseService, useValue: dbService },
                {
                    provide: XTREAM_DATA_SOURCE,
                    useValue: xtreamDataSource,
                },
            ],
        });

        service = TestBed.inject(UnifiedRecentDataService);
    });

    it.each([
        ['all', true],
        ['playlist', true],
        ['all', false],
        ['playlist', false],
    ] as const)(
        'closes the kinds the PC left out of its catalog, none on the phone (scope=%s, pc=%s)',
        async (scope, pc) => {
            const active = jest
                .spyOn(TestBed.inject(HISTORY_PLAYLIST_BRIDGE), 'active')
                .mockReturnValue(!pc);
            const storage = jest
                .spyOn(
                    TestBed.inject(RuntimeCapabilitiesService),
                    'supportsPortalActivityStorage',
                    'get'
                )
                .mockReturnValue(pc);
            try {
                store.select.mockReturnValue(
                    of([
                        {
                            _id: 'synthetic-xtream',
                            title: 'Synthetic source',
                            serverUrl: 'https://portal.example',
                            xtreamContentTypes: ['live'],
                        } satisfies Partial<PlaylistMeta>,
                    ])
                );
                const rows = ['movie', 'live'].map((type, index) => ({
                    id: index + 1,
                    xtream_id: index + 42,
                    playlist_id: 'synthetic-xtream',
                    type,
                    title: `Synthetic ${type}`,
                    category_id: 7,
                    poster_url: '',
                    catalog_status: 'present',
                    viewed_at: '2026-11-06T12:00:00Z',
                }));
                xtreamDataSource.getRecentItems.mockResolvedValue(
                    pc ? [] : rows
                );
                dbService.getRecentItems.mockResolvedValue(pc ? rows : []);
                dbService.getGlobalRecentlyViewed.mockResolvedValue(
                    pc ? rows : []
                );
                const items = await service.getRecentItems(
                    scope,
                    scope === 'playlist' ? 'synthetic-xtream' : undefined,
                    'xtream'
                );
                expect(items).toHaveLength(2);
                expect(
                    items
                        .filter((item) => item.catalogDisabled)
                        .map((item) => item.contentType)
                ).toEqual(pc ? ['movie'] : []);
                if (!pc)
                    expect(
                        items.every((item) => item.catalogStatus === 'present')
                    ).toBe(true);
            } finally {
                active.mockRestore();
                storage.mockRestore();
            }
        }
    );

    it('rehydrates M3U recent items with stream and channel metadata', async () => {
        const items = await service.getRecentItems('playlist', 'm3u-1', 'm3u');

        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({
            uid: 'm3u::m3u-1::https://example.com/2.m3u8',
            sourceType: 'm3u',
            streamUrl: 'https://example.com/2.m3u8',
            channelId: 'channel-2',
            name: 'Recent Channel',
            tvgId: 'recent-two',
            logo: 'two.png',
            m3uChannel: channels[1],
        });
    });

    it('never lists an M3U radio station seen before Aurora dropped the radio (Hugo, 17 Nov 2026 at 03:16)', async () => {
        playlistsService.getPlaylistById.mockReturnValue(
            of({
                _id: 'm3u-1',
                playlist: {
                    items: [channels[0], { ...channels[1], radio: 'true' }],
                },
            } satisfies Partial<Playlist>)
        );

        const items = await service.getRecentItems('playlist', 'm3u-1', 'm3u');

        expect(items).toEqual([]);
    });

    it('records M3U live playback through playlist recently viewed storage', async () => {
        const item = {
            uid: 'm3u::m3u-1::https://example.com/1.m3u8',
            name: 'Channel One',
            contentType: 'live',
            sourceType: 'm3u',
            playlistId: 'm3u-1',
            playlistName: 'M3U List',
            streamUrl: 'https://example.com/1.m3u8',
            channelId: 'channel-1',
            tvgId: 'one',
            logo: 'one.png',
        } satisfies UnifiedCollectionItem;

        const recorded = await service.recordLivePlayback(item);

        expect(playlistsService.addM3uRecentlyViewed).toHaveBeenCalledWith(
            'm3u-1',
            expect.objectContaining<Partial<M3uRecentlyViewedItem>>({
                source: 'm3u',
                url: 'https://example.com/1.m3u8',
                channel_id: 'channel-1',
                tvg_id: 'one',
            })
        );
        expect(store.dispatch).toHaveBeenCalledWith(
            expect.objectContaining({
                type: expect.stringContaining('Update Playlist Meta'),
            })
        );
        expect(recorded.viewedAt).toBeTruthy();
    });

    it('records Xtream playback with a type-aware fallback lookup', async () => {
        dbService.getContentByXtreamId.mockResolvedValue({
            id: 3867578,
            xtream_id: 290,
            type: 'live',
            title: 'SE: V Film Premiere FHD',
        });

        const item = {
            uid: 'xtream::xtream-1::live:290',
            name: 'SE: V Film Premiere FHD',
            contentType: 'live',
            sourceType: 'xtream',
            playlistId: 'xtream-1',
            playlistName: 'Xtream One',
            xtreamId: 290,
        } satisfies UnifiedCollectionItem;
        const kept = collectionWriteStamp('recent');

        const recorded = await service.recordLivePlayback(item);

        // The rows the history kept from its last visit miss this one.
        expect(collectionWriteStamp('recent')).not.toBe(kept);
        expect(dbService.getContentByXtreamId).toHaveBeenCalledWith(
            290,
            'xtream-1',
            'live'
        );
        expect(dbService.addRecentItem).toHaveBeenCalledWith(
            3867578,
            'xtream-1'
        );
        expect(recorded).toEqual(
            expect.objectContaining({
                contentId: 3867578,
                viewedAt: expect.any(String),
            })
        );
    });

    it('passes the displayed live identity to cold PWA playback history', async () => {
        Object.defineProperty(window, 'electron', {
            value: undefined,
            configurable: true,
        });
        const item = {
            uid: 'xtream::xtream-1::live:290',
            name: 'Played B',
            contentType: 'live',
            sourceType: 'xtream',
            playlistId: 'xtream-1',
            playlistName: 'Xtream One',
            contentId: 290,
            xtreamId: 290,
            logo: 'b.jpg',
            categoryId: '2',
            xtreamIdentity: { tmdbId: 200, releaseYear: 2002 },
        } satisfies UnifiedCollectionItem;
        await service.recordLivePlayback(item);
        expect(xtreamDataSource.addRecentItem).toHaveBeenCalledWith(
            { id: 290, type: 'live', providerId: 290 },
            'xtream-1',
            undefined,
            {
                title: 'Played B',
                posterUrl: 'b.jpg',
                categoryId: '2',
                tmdbId: 200,
                releaseYear: 2002,
            }
        );
    });

    it('uses the Xtream id as the PWA recent key when cached content is cold', async () => {
        Object.defineProperty(window, 'electron', {
            value: undefined,
            configurable: true,
        });
        xtreamDataSource.getContentByXtreamId.mockResolvedValue(null);

        const item = {
            uid: 'xtream::xtream-1::movie:290',
            name: 'PWA Movie',
            contentType: 'movie',
            sourceType: 'xtream',
            playlistId: 'xtream-1',
            playlistName: 'Xtream One',
            xtreamId: 290,
        } satisfies UnifiedCollectionItem;

        const recorded = await service.recordLivePlayback(item);

        expect(xtreamDataSource.getContentByXtreamId).toHaveBeenCalledWith(
            290,
            'xtream-1',
            'movie'
        );
        expect(xtreamDataSource.addRecentItem).toHaveBeenCalledWith(
            { id: 290, type: 'movie', providerId: 290 },
            'xtream-1',
            undefined,
            { title: 'PWA Movie', posterUrl: undefined, categoryId: undefined }
        );
        expect(dbService.addRecentItem).not.toHaveBeenCalled();
        expect(recorded).toEqual(
            expect.objectContaining({
                contentId: 290,
                viewedAt: expect.any(String),
            })
        );
    });

    it('uses the active Xtream data source when the Electron bridge lacks activity storage methods', async () => {
        Object.defineProperty(window, 'electron', {
            value: {} as Window['electron'],
            configurable: true,
        });

        await service.removeRecentItem({
            uid: 'xtream::xtream-1::movie:290',
            name: 'Partial Bridge Movie',
            contentType: 'movie',
            sourceType: 'xtream',
            playlistId: 'xtream-1',
            playlistName: 'Xtream One',
            xtreamId: 290,
            contentId: 444,
        } satisfies UnifiedCollectionItem);

        expect(xtreamDataSource.removeRecentItem).toHaveBeenCalledWith(
            { id: 444, type: 'movie', providerId: 290 },
            'xtream-1'
        );
        expect(dbService.removeRecentItem).not.toHaveBeenCalled();
    });

    it('builds distinct Xtream recent UIDs when live and series share an xtream id', async () => {
        store.select.mockReturnValue(
            of([
                {
                    _id: 'xtream-1',
                    title: 'Xtream One',
                    serverUrl: 'https://example.com',
                } satisfies Partial<PlaylistMeta>,
            ])
        );
        dbService.getRecentItems.mockResolvedValue([
            {
                id: 3867578,
                category_id: 11,
                title: 'SE: V Film Premiere FHD',
                poster_url: 'https://example.com/live.png',
                xtream_id: 290,
                type: 'live',
                tv_archive: 1,
                tv_archive_duration: 3,
                epg_channel_id: 'live.fr',
                viewed_at: '2026-04-21T20:42:27.000Z',
            },
            {
                id: 3941697,
                category_id: 17,
                title: 'Krypton',
                poster_url: 'https://example.com/krypton.png',
                xtream_id: 290,
                type: 'series',
                viewed_at: '2026-04-21T20:43:27.000Z',
            },
        ]);

        const items = await service.getRecentItems(
            'playlist',
            'xtream-1',
            'xtream'
        );

        expect(items).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    uid: 'xtream::xtream-1::live:290',
                    contentType: 'live',
                    contentId: 3867578,
                    // Regression for issue #1138: archive metadata must
                    // survive the recent mapping for catch-up.
                    tvArchive: 1,
                    tvArchiveDuration: 3,
                    epgChannelId: 'live.fr',
                }),
                expect.objectContaining({
                    uid: 'xtream::xtream-1::series:290',
                    contentType: 'series',
                    contentId: 3941697,
                }),
            ])
        );
    });

    it.each(['present', 'missing', 'unknown'] as const)(
        'carries %s PWA Xtream availability into Recent',
        async (catalogStatus) => {
            Object.defineProperty(window, 'electron', {
                value: undefined,
                configurable: true,
            });
            store.select.mockReturnValue(
                of([
                    {
                        _id: 'xtream-1',
                        title: 'Xtream PWA',
                        serverUrl: 'https://example.com',
                    } satisfies Partial<PlaylistMeta>,
                ])
            );
            xtreamDataSource.getRecentItems.mockResolvedValue([
                {
                    id: 202,
                    catalog_status: catalogStatus,
                    category_id: 20,
                    title: 'Movie One',
                    type: 'movie',
                    poster_url: 'movie.png',
                    backdrop_url: 'backdrop.png',
                    xtream_id: 202,
                    epg_channel_id: 'guide.fr',
                    viewed_at: '2026-05-21T12:00:00.000Z',
                },
            ]);

            const items = await service.getRecentItems(
                'playlist',
                'xtream-1',
                'xtream'
            );

            expect(xtreamDataSource.getRecentItems).toHaveBeenCalledWith(
                'xtream-1'
            );
            expect(dbService.getRecentItems).not.toHaveBeenCalled();
            expect(items).toEqual([
                expect.objectContaining({
                    uid: 'xtream::xtream-1::movie:202',
                    catalogStatus,
                    sourceType: 'xtream',
                    contentType: 'movie',
                    name: 'Movie One',
                    playlistName: 'Xtream PWA',
                    posterUrl: 'movie.png',
                    epgChannelId: 'guide.fr',
                    viewedAt: '2026-05-21T12:00:00.000Z',
                }),
            ]);
        }
    );

    it('does not load Stalker portals through the PWA Xtream global recent path', async () => {
        Object.defineProperty(window, 'electron', {
            value: undefined,
            configurable: true,
        });
        store.select.mockReturnValue(
            of([
                {
                    _id: 'xtream-1',
                    title: 'Xtream PWA',
                    serverUrl: 'https://xtream.example.com',
                },
                {
                    _id: 'stalker-1',
                    title: 'Stalker Portal',
                    serverUrl: 'https://stalker.example.com',
                    macAddress: '00:11:22:33:44:55',
                },
            ] satisfies Partial<PlaylistMeta>[])
        );

        await service.getRecentItems('all');

        expect(xtreamDataSource.getRecentItems).toHaveBeenCalledTimes(1);
        expect(xtreamDataSource.getRecentItems).toHaveBeenCalledWith(
            'xtream-1'
        );
    });

    it.each([
        [
            'one list',
            (s: UnifiedRecentDataService) =>
                s.getRecentItems('playlist', 'stalker-1', 'stalker'),
        ],
        [
            'every list',
            (s: UnifiedRecentDataService) => s.getRecentItems('all'),
        ],
    ])(
        'never lists a Stalker radio station seen before Aurora dropped the radio, in %s (Hugo, 17 Nov 2026 at 03:16)',
        async (_scope, read) => {
            store.select.mockReturnValue(
                of([
                    {
                        _id: 'stalker-1',
                        title: 'Stalker Portal',
                        macAddress: '00:11:22:33:44:55',
                        recentlyViewed: [
                            {
                                id: '40001',
                                title: 'Jazz Radio',
                                name: 'Jazz Radio',
                                category_id: 'radio-genre-1',
                                cmd: 'ffrt4://radio/40001/index.mp3',
                                logo: 'jazz.png',
                                radio: true,
                                added_at: '2026-03-26T12:00:00.000Z',
                            },
                            {
                                id: '101',
                                title: 'Stalker One',
                                name: 'Stalker One',
                                category_id: 'itv',
                                cmd: 'ffmpeg http://stalker/101',
                                logo: 'one.png',
                                added_at: '2026-03-26T11:00:00.000Z',
                            },
                        ],
                    } satisfies Partial<PlaylistMeta>,
                ])
            );
            playlistsService.getPlaylistById.mockReturnValue(
                of({
                    _id: 'stalker-1',
                    title: 'Stalker Portal',
                    portalUrl: 'https://stalker.example.com/portal.php',
                    macAddress: '00:11:22:33:44:55',
                } satisfies Partial<Playlist>)
            );

            const items = await read(service);

            expect(items).toEqual([
                expect.objectContaining({
                    uid: 'stalker::stalker-1::101',
                    name: 'Stalker One',
                }),
            ]);
        }
    );

    it('coalesces multiple M3U items from one playlist into a single batched removal', async () => {
        const items: UnifiedCollectionItem[] = [
            {
                uid: 'm3u::m3u-1::https://example.com/1.m3u8',
                name: 'Channel One',
                contentType: 'live',
                sourceType: 'm3u',
                playlistId: 'm3u-1',
                playlistName: 'M3U List',
                streamUrl: 'https://example.com/1.m3u8',
            },
            {
                uid: 'm3u::m3u-1::https://example.com/2.m3u8',
                name: 'Channel Two',
                contentType: 'live',
                sourceType: 'm3u',
                playlistId: 'm3u-1',
                playlistName: 'M3U List',
                streamUrl: 'https://example.com/2.m3u8',
            },
        ];

        await service.removeRecentItemsBatch(items);

        expect(
            playlistsService.removeFromPlaylistRecentlyViewedBatch
        ).toHaveBeenCalledTimes(1);
        expect(
            playlistsService.removeFromPlaylistRecentlyViewedBatch
        ).toHaveBeenCalledWith('m3u-1', [
            'https://example.com/1.m3u8',
            'https://example.com/2.m3u8',
        ]);
        expect(
            playlistsService.removeFromM3uRecentlyViewed
        ).not.toHaveBeenCalled();
        expect(store.dispatch).toHaveBeenCalledTimes(1);
    });

    it('groups Stalker items by their stalker id and skips entries without an identity', async () => {
        const items: UnifiedCollectionItem[] = [
            {
                uid: 'stalker::stalker-1::42',
                name: 'Stalker Live A',
                contentType: 'live',
                sourceType: 'stalker',
                playlistId: 'stalker-1',
                playlistName: 'Stalker',
                stalkerId: '42',
            },
            {
                uid: 'stalker::stalker-1::43',
                name: 'Stalker Live B',
                contentType: 'live',
                sourceType: 'stalker',
                playlistId: 'stalker-1',
                playlistName: 'Stalker',
                stalkerId: '43',
            },
        ];

        await service.removeRecentItemsBatch(items);

        expect(
            playlistsService.removeFromPlaylistRecentlyViewedBatch
        ).toHaveBeenCalledTimes(1);
        expect(
            playlistsService.removeFromPlaylistRecentlyViewedBatch
        ).toHaveBeenCalledWith('stalker-1', ['42', '43']);
    });

    it('routes Xtream items through dbService and m3u items through the batch helper', async () => {
        const items: UnifiedCollectionItem[] = [
            {
                uid: 'xtream::xtream-1::live:290',
                name: 'Xtream Live',
                contentType: 'live',
                sourceType: 'xtream',
                playlistId: 'xtream-1',
                playlistName: 'Xtream',
                contentId: 3867578,
                xtreamId: 290,
            },
            {
                uid: 'm3u::m3u-1::https://example.com/1.m3u8',
                name: 'Channel One',
                contentType: 'live',
                sourceType: 'm3u',
                playlistId: 'm3u-1',
                playlistName: 'M3U List',
                streamUrl: 'https://example.com/1.m3u8',
            },
        ];

        await service.removeRecentItemsBatch(items);

        expect(dbService.removeRecentItemsBatch).toHaveBeenCalledTimes(1);
        expect(dbService.removeRecentItemsBatch).toHaveBeenCalledWith([
            { contentId: 3867578, playlistId: 'xtream-1' },
        ]);
        expect(
            playlistsService.removeFromPlaylistRecentlyViewedBatch
        ).toHaveBeenCalledTimes(1);
        expect(
            playlistsService.removeFromPlaylistRecentlyViewedBatch
        ).toHaveBeenCalledWith('m3u-1', ['https://example.com/1.m3u8']);
    });

    // 3R-COLLECTION-ECRITURE-RATEE-MUETTE-F6: the database's `false` was
    // read by nobody, and the row left the screen, still stored.
    it('fails when the database refuses to take a title off, alone or with others', async () => {
        const item: UnifiedCollectionItem = {
            uid: 'xtream::xtream-1::movie:290',
            name: 'Kept Movie',
            contentType: 'movie',
            sourceType: 'xtream',
            playlistId: 'xtream-1',
            playlistName: 'Xtream One',
            xtreamId: 290,
            contentId: 444,
        };
        await expect(service.removeRecentItem(item)).resolves.toBeUndefined();
        await expect(
            service.removeRecentItemsBatch([item])
        ).resolves.toBeUndefined();

        dbService.removeRecentItem.mockResolvedValue(false);
        dbService.removeRecentItemsBatch.mockResolvedValue(false);

        await expect(service.removeRecentItem(item)).rejects.toThrow();
        await expect(service.removeRecentItemsBatch([item])).rejects.toThrow();
    });

    // DEFAUT-HISTORIQUE-TOUT-EFFACER-EN-LAISSE-F6: the page reads a hundred
    // titles, and « Tout vider » took those alone out of the database.
    describe('clearHistory', () => {
        const stored = (id: number, type: string, title = `Title ${id}`) => ({
            id,
            xtream_id: id + 1000,
            type,
            title,
            category_id: 7,
            poster_url: '',
            viewed_at: '2026-12-31 12:00:00',
        });
        /** The page's own filter (C56 B): it hides this one. */
        const shown = (rows: readonly UnifiedCollectionItem[]) =>
            rows.filter((row) => row.name !== 'Hidden');
        const account = (id: string) => ({
            _id: id,
            title: id,
            serverUrl: 'https://portal.example',
        });

        beforeEach(() => {
            store.select.mockReturnValue(
                of([account('p'), account('q'), playlistMeta])
            );
            const films = Array.from({ length: 150 }, (_, id) =>
                stored(id, 'movie', id === 120 ? 'Hidden' : undefined)
            );
            const rows: Record<string, unknown[]> = {
                p: [...films, stored(500, 'live')],
                q: [stored(900, 'series')],
            };
            dbService.getRecentItemsOrThrow.mockImplementation(
                async (id: string) => rows[id]
            );
        });

        it('empties every account whole, and keeps what the page hides', async () => {
            await service.clearHistory({ scope: 'all' }, shown);

            expect(dbService.clearPlaylistRecentItems.mock.calls).toEqual([
                ['p', [120]],
                ['q', []],
            ]);
            expect(
                playlistsService.removeFromPlaylistRecentlyViewedBatch.mock
                    .calls
            ).toEqual([['m3u-1', ['https://example.com/2.m3u8']]]);
            expect(dbService.removeRecentItemsBatch).not.toHaveBeenCalled();
        });

        it('empties one kind of one account whole, the others untouched', async () => {
            await service.clearHistory(
                { scope: 'playlist', playlistId: 'p', portalType: 'xtream' },
                shown,
                'movie'
            );

            const [[batch]] = dbService.removeRecentItemsBatch.mock.calls;
            expect(batch).toHaveLength(149);
            expect(batch).not.toContainEqual({
                contentId: 120,
                playlistId: 'p',
            });
            expect(batch).not.toContainEqual({
                contentId: 500,
                playlistId: 'p',
            });
            expect(dbService.clearPlaylistRecentItems).not.toHaveBeenCalled();
            expect(
                playlistsService.removeFromPlaylistRecentlyViewedBatch
            ).not.toHaveBeenCalled();
        });

        it('fails when the history cannot be read or emptied', async () => {
            dbService.clearPlaylistRecentItems.mockResolvedValue(false);
            await expect(
                service.clearHistory({ scope: 'all' }, shown)
            ).rejects.toThrow();

            dbService.clearPlaylistRecentItems.mockClear();
            dbService.getRecentItemsOrThrow.mockRejectedValue(
                new Error('SQLite read failed')
            );
            await expect(
                service.clearHistory({ scope: 'all' }, shown)
            ).rejects.toThrow('SQLite read failed');
            expect(dbService.clearPlaylistRecentItems).not.toHaveBeenCalled();
        });

        it('takes each title off the browser’s own storage without the database', async () => {
            const storage = jest
                .spyOn(
                    TestBed.inject(RuntimeCapabilitiesService),
                    'supportsPortalActivityStorage',
                    'get'
                )
                .mockReturnValue(false);
            try {
                xtreamDataSource.getRecentItems.mockImplementation(
                    async (id: string) =>
                        id === 'p'
                            ? [stored(1, 'movie'), stored(2, 'movie', 'Hidden')]
                            : []
                );
                await service.clearHistory({ scope: 'all' }, shown);

                expect(xtreamDataSource.removeRecentItem.mock.calls).toEqual([
                    [{ id: 1, type: 'movie', providerId: 1001 }, 'p'],
                ]);
                expect(dbService.getRecentItemsOrThrow).not.toHaveBeenCalled();
            } finally {
                storage.mockRestore();
            }
        });
    });

    it('normalizes SQLite-style Xtream recent timestamps to ISO before exposing them', async () => {
        store.select.mockReturnValue(
            of([
                playlistMeta,
                {
                    _id: 'xtream-1',
                    title: 'Xtream One',
                    serverUrl: 'https://example.com',
                } satisfies Partial<PlaylistMeta>,
            ])
        );
        dbService.getGlobalRecentlyViewed.mockResolvedValue([
            {
                id: 3940227,
                category_id: 18,
                title: 'Unter Nachbarn - 2011',
                poster_url: 'https://example.com/unter.png',
                xtream_id: 815302,
                type: 'movie',
                playlist_id: 'xtream-1',
                playlist_name: 'Xtream One',
                viewed_at: '2026-04-21 22:49:02',
            },
            {
                id: 3867578,
                category_id: 11,
                title: 'Live With Archive',
                poster_url: 'https://example.com/live.png',
                xtream_id: 290,
                type: 'live',
                tv_archive: 1,
                tv_archive_duration: 3,
                epg_channel_id: 'live.fr',
                playlist_id: 'xtream-1',
                playlist_name: 'Xtream One',
                viewed_at: '2026-04-21 20:42:27',
            },
        ]);

        const items = await service.getRecentItems('all');
        const xtreamItem = items.find(
            (item) => item.name === 'Unter Nachbarn - 2011'
        );

        expect(xtreamItem).toEqual(
            expect.objectContaining({
                name: 'Unter Nachbarn - 2011',
                viewedAt: '2026-04-21T22:49:02.000Z',
            })
        );
        // Regression for issue #1138: archive metadata must survive the
        // global recent mapping for catch-up.
        expect(items).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    name: 'Live With Archive',
                    tvArchive: 1,
                    tvArchiveDuration: 3,
                    epgChannelId: 'live.fr',
                }),
            ])
        );
    });
});
