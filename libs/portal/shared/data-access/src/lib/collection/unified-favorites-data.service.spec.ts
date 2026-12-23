import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { firstValueFrom, from, of } from 'rxjs';
import { DatabaseService, PlaylistsService } from '@iptvnator/services';
import {
    Channel,
    Playlist,
    PlaylistMeta,
    StalkerPortalItem,
} from '@iptvnator/shared/interfaces';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import { UnifiedFavoritesDataService } from './unified-favorites-data.service';
import { UnifiedCollectionDataService } from './unified-collection-data.service';
import { UnifiedRecentDataService } from './unified-recent-data.service';

describe('UnifiedFavoritesDataService', () => {
    let service: UnifiedFavoritesDataService;
    let electronApi: {
        dbGetPlaylist: jest.Mock;
        dbRestoreXtreamFavorites: jest.Mock;
        dbAddFavorite: jest.Mock;
        dbAddRecentItem: jest.Mock;
        dbClearPlaylistRecentItems: jest.Mock;
        dbClearRecentlyViewed: jest.Mock;
        dbGetAllGlobalFavorites: jest.Mock;
        dbGetContentByXtreamId: jest.Mock;
        dbGetFavorites: jest.Mock;
        dbGetGlobalRecentlyAdded: jest.Mock;
        dbGetRecentItems: jest.Mock;
        dbGetRecentlyViewed: jest.Mock;
        dbReorderGlobalFavorites: jest.Mock;
        dbRemoveFavorite: jest.Mock;
        dbRemoveRecentItem: jest.Mock;
        dbRemoveRecentItemsBatch: jest.Mock;
    };
    let databaseService: {
        isFavorite: jest.Mock;
        getAllGlobalFavorites: jest.Mock;
        getContentByXtreamId: jest.Mock;
        getFavorites: jest.Mock;
    };
    let xtreamDataSource: {
        isFavorite: jest.Mock;
        addFavorite: jest.Mock;
        getContentByXtreamId: jest.Mock;
        getFavorites: jest.Mock;
        removeFavorite: jest.Mock;
    };
    let store: {
        dispatch: jest.Mock;
        select: jest.Mock;
    };
    let playlistsService: {
        preparePortalFavoriteActions: jest.Mock;
        addPortalFavorite: jest.Mock;
        getPlaylistById: jest.Mock;
        transformPlaylistFavorites: jest.Mock;
    };

    const m3uChannels: Channel[] = [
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
                id: 'two',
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

    const stalkerFavorites: StalkerPortalItem[] = [
        {
            id: '101',
            title: 'Stalker One',
            category_id: 'itv',
            cmd: 'ffmpeg http://stalker/101',
            logo: 'one.png',
            added_at: '2026-03-26T10:00:00.000Z',
        },
        {
            id: '202',
            title: 'Stalker Two',
            category_id: 'itv',
            cmd: 'ffmpeg http://stalker/202',
            logo: 'two.png',
            added_at: '2026-03-26T11:00:00.000Z',
        },
    ];

    beforeEach(() => {
        electronApi = {
            dbGetPlaylist: jest.fn(),
            dbRestoreXtreamFavorites: jest.fn(),
            dbAddFavorite: jest.fn().mockResolvedValue({ success: true }),
            dbAddRecentItem: jest.fn(),
            dbClearPlaylistRecentItems: jest.fn(),
            dbClearRecentlyViewed: jest.fn(),
            dbGetAllGlobalFavorites: jest.fn(),
            dbGetContentByXtreamId: jest.fn(),
            dbGetFavorites: jest.fn(),
            dbGetGlobalRecentlyAdded: jest.fn(),
            dbGetRecentItems: jest.fn(),
            dbGetRecentlyViewed: jest.fn(),
            dbReorderGlobalFavorites: jest.fn().mockResolvedValue({
                success: true,
            }),
            dbRemoveFavorite: jest.fn().mockResolvedValue(undefined),
            dbRemoveRecentItem: jest.fn(),
            dbRemoveRecentItemsBatch: jest.fn(),
        };
        Object.defineProperty(window, 'electron', {
            value: electronApi as unknown as Window['electron'],
            configurable: true,
        });

        playlistsService = {
            preparePortalFavoriteActions: jest
                .fn()
                .mockResolvedValue(undefined),
            addPortalFavorite: jest.fn().mockReturnValue(of({})),
            getPlaylistById: jest.fn(),
            // Faithful default: read the playlist through the configured
            // getPlaylistById mock and apply the transform to its favorites,
            // like the real queued PlaylistsService implementation.
            transformPlaylistFavorites: jest.fn(
                (
                    playlistId: string,
                    transform: (current: unknown[]) => unknown[]
                ) =>
                    from(
                        (async () => {
                            const playlist = (await firstValueFrom(
                                playlistsService.getPlaylistById(playlistId) ??
                                    of(undefined)
                            )) as Partial<Playlist> | undefined;
                            const current = Array.isArray(playlist?.favorites)
                                ? playlist.favorites
                                : [];
                            return {
                                ...playlist,
                                _id: playlistId,
                                favorites: transform(current),
                            };
                        })()
                    )
            ),
        };
        databaseService = {
            isFavorite: jest.fn().mockResolvedValue(true),
            getAllGlobalFavorites: jest.fn().mockResolvedValue([]),
            getContentByXtreamId: jest.fn().mockResolvedValue(null),
            getFavorites: jest.fn().mockResolvedValue([]),
        };
        xtreamDataSource = {
            isFavorite: jest.fn().mockResolvedValue(true),
            addFavorite: jest.fn().mockResolvedValue(undefined),
            getContentByXtreamId: jest.fn().mockResolvedValue(null),
            getFavorites: jest.fn().mockResolvedValue([]),
            removeFavorite: jest.fn().mockResolvedValue(undefined),
        };
        store = {
            dispatch: jest.fn(),
            select: jest.fn(() =>
                of([
                    {
                        _id: 'm3u-1',
                        title: 'M3U List',
                        count: 0,
                        importDate: '2026-01-01T00:00:00.000Z',
                        autoRefresh: false,
                        favorites: ['https://example.com/2.m3u8', 'channel-1'],
                    },
                    {
                        _id: 'stalker-1',
                        title: 'Stalker List',
                        count: 0,
                        importDate: '2026-01-01T00:00:00.000Z',
                        autoRefresh: false,
                        macAddress: '00:11:22:33:44:55',
                        favorites: stalkerFavorites,
                    },
                ] satisfies PlaylistMeta[])
            ),
        };

        TestBed.configureTestingModule({
            providers: [
                UnifiedFavoritesDataService,
                UnifiedCollectionDataService,
                {
                    provide: UnifiedRecentDataService,
                    useValue: { getRecentItems: jest.fn() },
                },
                {
                    provide: Store,
                    useValue: store,
                },
                {
                    provide: DatabaseService,
                    useValue: databaseService,
                },
                {
                    provide: XTREAM_DATA_SOURCE,
                    useValue: xtreamDataSource,
                },
                {
                    provide: PlaylistsService,
                    useValue: playlistsService,
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                    },
                },
            ],
        });

        service = TestBed.inject(UnifiedFavoritesDataService);
    });

    it('keeps an unavailable Xtream favorite readable and removable without a catalog row', async () => {
        databaseService.getAllGlobalFavorites.mockResolvedValue([
            {
                id: null,
                category_id: null,
                favorite_id: 77,
                catalog_status: 'missing',
                playlist_id: 'xtream-1',
                playlist_name: 'Xtream One',
                xtream_id: 101,
                title: 'ABC',
                type: 'movie',
                poster_url: 'abc.png',
                position: 3,
            },
        ]);

        const [item] = await service.getFavorites('all');
        expect(item).toEqual(
            expect.objectContaining({
                name: 'ABC',
                favoriteId: 77,
                catalogStatus: 'missing',
                contentId: undefined,
                posterUrl: 'abc.png',
                position: 3,
            })
        );
        await service.removeFavorite(item);
        expect(electronApi.dbRemoveFavorite).toHaveBeenCalledWith(
            { favoriteId: 77 },
            'xtream-1'
        );
        await service.reorder([item], {
            scope: 'playlist',
            playlistId: 'xtream-1',
            portalType: 'xtream',
        });
        expect(electronApi.dbReorderGlobalFavorites).toHaveBeenCalledWith([
            { favorite_id: 77, playlist_id: 'xtream-1', position: 0 },
        ]);
        electronApi.dbRemoveFavorite.mockClear();
        await service.clearFavorites([item]);
        expect(electronApi.dbRemoveFavorite).toHaveBeenCalledWith(
            { favoriteId: 77 },
            'xtream-1'
        );
    });

    it('maps global Xtream favorites across live, movie, and series content types', async () => {
        databaseService.getAllGlobalFavorites.mockResolvedValue([
            {
                id: 10,
                category_id: 1,
                playlist_id: 'xtream-1',
                playlist_name: 'Xtream One',
                xtream_id: 101,
                title: 'Live One',
                type: 'live',
                poster_url: 'live.png',
                tv_archive: 1,
                tv_archive_duration: 7,
                added_at: '2026-03-26T09:00:00.000Z',
                position: 0,
            },
            {
                id: 11,
                category_id: 2,
                playlist_id: 'xtream-1',
                playlist_name: 'Xtream One',
                xtream_id: 102,
                title: 'Movie One',
                type: 'movie',
                poster_url: 'movie.png',
                added_at: '2026-03-26T08:00:00.000Z',
                position: 1,
            },
            {
                id: 12,
                category_id: 3,
                playlist_id: 'xtream-1',
                playlist_name: 'Xtream One',
                xtream_id: 103,
                title: 'Series One',
                type: 'series',
                poster_url: 'series.png',
                added_at: '2026-03-26T07:00:00.000Z',
                position: 2,
            },
        ]);

        const items = await service.getFavorites('all');

        expect(items).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    name: 'Live One',
                    contentType: 'live',
                    logo: 'live.png',
                    posterUrl: null,
                    // Regression for issue #1138: archive metadata must
                    // survive the global favorites mapping for catch-up.
                    tvArchive: 1,
                    tvArchiveDuration: 7,
                }),
                expect.objectContaining({
                    name: 'Movie One',
                    contentType: 'movie',
                    logo: null,
                    posterUrl: 'movie.png',
                }),
                expect.objectContaining({
                    name: 'Series One',
                    contentType: 'series',
                    logo: null,
                    posterUrl: 'series.png',
                }),
            ])
        );
    });

    it('loads Xtream playlist favorites through the active data source in PWA', async () => {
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
        xtreamDataSource.getFavorites.mockResolvedValue([
            {
                id: 202,
                category_id: 20,
                title: 'Movie One',
                type: 'movie',
                poster_url: 'movie.png',
                xtream_id: 202,
                added_at: '2026-05-21T12:00:00.000Z',
            },
        ]);

        const items = await service.getFavorites(
            'playlist',
            'xtream-1',
            'xtream'
        );

        expect(xtreamDataSource.getFavorites).toHaveBeenCalledWith('xtream-1');
        expect(databaseService.getFavorites).not.toHaveBeenCalled();
        expect(items).toEqual([
            expect.objectContaining({
                uid: 'xtream::xtream-1::movie:202',
                sourceType: 'xtream',
                contentType: 'movie',
                name: 'Movie One',
                playlistName: 'Xtream PWA',
                posterUrl: 'movie.png',
            }),
        ]);
    });

    it('does not load Stalker portals through the PWA Xtream global favorites path', async () => {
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
                    favorites: stalkerFavorites,
                },
            ] satisfies Partial<PlaylistMeta>[])
        );

        await service.getFavorites('all');

        expect(xtreamDataSource.getFavorites).toHaveBeenCalledTimes(1);
        expect(xtreamDataSource.getFavorites).toHaveBeenCalledWith('xtream-1');
    });

    it('preserves persisted M3U favorites order when extracting playlist favorites', async () => {
        playlistsService.getPlaylistById.mockReturnValue(
            of({
                _id: 'm3u-1',
                favorites: ['https://example.com/2.m3u8', 'channel-1'],
                playlist: {
                    items: m3uChannels,
                },
            } satisfies Partial<Playlist>)
        );

        const items = await service.getFavorites('playlist', 'm3u-1', 'm3u');

        expect(items.map((item) => item.streamUrl)).toEqual([
            'https://example.com/2.m3u8',
            'https://example.com/1.m3u8',
        ]);
        expect(items.map((item) => item.uid)).toEqual([
            'm3u::m3u-1::https://example.com/2.m3u8',
            'm3u::m3u-1::https://example.com/1.m3u8',
        ]);
        expect(items[1].channelId).toBe('channel-1');
        expect(items[0].m3uChannel).toBe(m3uChannels[1]);
        expect(items[1].m3uChannel).toBe(m3uChannels[0]);
    });

    it('never lists an M3U radio station saved as a favorite before Aurora dropped the radio (Hugo, 17 Nov 2026 at 03:16)', async () => {
        const station = {
            ...m3uChannels[1],
            id: 'radio-1',
            name: 'Radio One',
            url: 'https://example.com/radio1',
            radio: 'true',
        } satisfies Channel;
        playlistsService.getPlaylistById.mockReturnValue(
            of({
                _id: 'm3u-1',
                favorites: ['https://example.com/radio1', 'channel-1'],
                playlist: {
                    items: [station, m3uChannels[0]],
                },
            } satisfies Partial<Playlist>)
        );

        const items = await service.getFavorites('playlist', 'm3u-1', 'm3u');

        expect(items.map((item) => item.streamUrl)).toEqual([
            'https://example.com/1.m3u8',
        ]);
    });

    it.each([
        [
            'one list',
            (s: UnifiedFavoritesDataService) =>
                s.getFavorites('playlist', 'stalker-1', 'stalker'),
        ],
        [
            'every list',
            (s: UnifiedFavoritesDataService) => s.getFavorites('all'),
        ],
    ])(
        'never lists a Stalker radio favorite saved before Aurora dropped the radio, in %s (Hugo, 17 Nov 2026 at 03:16)',
        async (_scope, read) => {
            const radioFavorite = {
                id: '40001',
                title: 'Jazz Radio',
                name: 'Jazz Radio',
                category_id: 'radio-genre-1',
                cmd: 'ffrt4://radio/40001/index.mp3',
                logo: 'jazz.png',
                radio: true,
                added_at: '2026-03-26T12:00:00.000Z',
            } satisfies StalkerPortalItem;
            store.select.mockReturnValue(
                of([
                    {
                        _id: 'stalker-1',
                        title: 'Stalker List',
                        count: 0,
                        importDate: '2026-01-01T00:00:00.000Z',
                        autoRefresh: false,
                        macAddress: '00:11:22:33:44:55',
                        favorites: [radioFavorite, stalkerFavorites[0]],
                    },
                ] satisfies PlaylistMeta[])
            );
            playlistsService.getPlaylistById.mockReturnValue(
                of({
                    _id: 'stalker-1',
                    title: 'Stalker List',
                    portalUrl: 'https://stalker.example.com/portal.php',
                    macAddress: '00:11:22:33:44:55',
                    favorites: [radioFavorite, stalkerFavorites[0]],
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

    it('persists M3U playlist reorders through an atomic favorites transform', async () => {
        const reorderedItems = [
            {
                uid: 'm3u::m3u-1::https://example.com/2.m3u8',
                name: 'Channel Two',
                contentType: 'live',
                sourceType: 'm3u',
                playlistId: 'm3u-1',
                playlistName: 'M3U List',
                streamUrl: 'https://example.com/2.m3u8',
                channelId: 'channel-2',
            },
            {
                uid: 'm3u::m3u-1::https://example.com/1.m3u8',
                name: 'Channel One',
                contentType: 'live',
                sourceType: 'm3u',
                playlistId: 'm3u-1',
                playlistName: 'M3U List',
                streamUrl: 'https://example.com/1.m3u8',
                channelId: 'channel-1',
            },
        ] satisfies UnifiedCollectionItem[];

        await service.reorder(reorderedItems, {
            scope: 'playlist',
            playlistId: 'm3u-1',
            portalType: 'm3u',
        });

        expect(
            playlistsService.transformPlaylistFavorites
        ).toHaveBeenCalledWith('m3u-1', expect.any(Function));
        const [, transform] =
            playlistsService.transformPlaylistFavorites.mock.calls[0];
        // The reordered ids come first; favorites added concurrently (not part
        // of the drag list) are preserved at the end instead of being dropped.
        expect(
            transform([
                'https://example.com/1.m3u8',
                'https://example.com/2.m3u8',
                'https://example.com/concurrent.m3u8',
            ])
        ).toEqual([
            'https://example.com/2.m3u8',
            'https://example.com/1.m3u8',
            'https://example.com/concurrent.m3u8',
        ]);
    });

    it('adds M3U favorites through an atomic transform without duplicating existing entries', async () => {
        playlistsService.getPlaylistById.mockReturnValue(
            of({
                _id: 'm3u-1',
                favorites: ['https://example.com/existing.m3u8'],
            } satisfies Partial<Playlist>)
        );

        await service.addFavorite({
            uid: 'm3u::m3u-1::https://example.com/new.m3u8',
            name: 'New Channel',
            contentType: 'live',
            sourceType: 'm3u',
            playlistId: 'm3u-1',
            playlistName: 'M3U List',
            streamUrl: 'https://example.com/new.m3u8',
            channelId: 'new-channel',
        } satisfies UnifiedCollectionItem);

        expect(
            playlistsService.transformPlaylistFavorites
        ).toHaveBeenCalledWith('m3u-1', expect.any(Function));
        expect(store.dispatch).toHaveBeenCalledWith(
            expect.objectContaining({
                type: '[Playlists] Update Playlist Meta',
                persist: false,
                playlist: expect.objectContaining({
                    _id: 'm3u-1',
                    favorites: [
                        'https://example.com/existing.m3u8',
                        'https://example.com/new.m3u8',
                    ],
                }),
            })
        );

        await service.addFavorite({
            uid: 'm3u::m3u-1::https://example.com/existing.m3u8',
            name: 'Existing Channel',
            contentType: 'live',
            sourceType: 'm3u',
            playlistId: 'm3u-1',
            playlistName: 'M3U List',
            streamUrl: 'https://example.com/existing.m3u8',
        } satisfies UnifiedCollectionItem);

        // The duplicate add still runs atomically, but its transform leaves
        // the favorites unchanged.
        const [, duplicateTransform] =
            playlistsService.transformPlaylistFavorites.mock.calls[1];
        expect(
            duplicateTransform(['https://example.com/existing.m3u8'])
        ).toEqual(['https://example.com/existing.m3u8']);
    });

    it('does not lose a rapid favorite toggle through the public M3U add flow', async () => {
        const backingStore = {
            favorites: ['https://example.com/existing.m3u8'],
        };
        let queue: Promise<unknown> = Promise.resolve();
        playlistsService.transformPlaylistFavorites.mockImplementation(
            (
                playlistId: string,
                transform: (current: string[]) => string[]
            ) => {
                // Emulate the real queued read-transform-write semantics.
                const run = queue.then(async () => {
                    await Promise.resolve();
                    backingStore.favorites = transform(backingStore.favorites);
                    return {
                        _id: playlistId,
                        favorites: backingStore.favorites,
                    };
                });
                queue = run.then(
                    () => undefined,
                    () => undefined
                );
                return from(run);
            }
        );

        const baseItem = {
            contentType: 'live',
            sourceType: 'm3u',
            playlistId: 'm3u-1',
            playlistName: 'M3U List',
        } as const;

        await Promise.all([
            service.addFavorite({
                ...baseItem,
                uid: 'm3u::m3u-1::https://example.com/a.m3u8',
                name: 'Channel A',
                streamUrl: 'https://example.com/a.m3u8',
            } satisfies UnifiedCollectionItem),
            service.addFavorite({
                ...baseItem,
                uid: 'm3u::m3u-1::https://example.com/b.m3u8',
                name: 'Channel B',
                streamUrl: 'https://example.com/b.m3u8',
            } satisfies UnifiedCollectionItem),
        ]);

        expect(backingStore.favorites).toEqual([
            'https://example.com/existing.m3u8',
            'https://example.com/a.m3u8',
            'https://example.com/b.m3u8',
        ]);
    });

    it('adds Xtream favorites after resolving the content id', async () => {
        databaseService.getContentByXtreamId.mockResolvedValue({
            id: 42,
        });

        await service.addFavorite({
            uid: 'xtream::xtream-1::101',
            name: 'Xtream Live',
            contentType: 'live',
            sourceType: 'xtream',
            playlistId: 'xtream-1',
            playlistName: 'Xtream One',
            logo: 'live.png',
            xtreamId: 101,
        } satisfies UnifiedCollectionItem);

        expect(databaseService.getContentByXtreamId).toHaveBeenCalledWith(
            101,
            'xtream-1',
            'live'
        );
        expect(electronApi.dbAddFavorite).toHaveBeenCalledWith(
            42,
            'xtream-1',
            'live.png'
        );
    });

    it('looks an unlinked item up by its saved identity, and keeps its heart empty when no row matches', async () => {
        const item: UnifiedCollectionItem = {
            uid: 'xtream::xtream-1::movie:101',
            name: 'Retained movie',
            contentType: 'movie',
            sourceType: 'xtream',
            playlistId: 'xtream-1',
            playlistName: 'Xtream One',
            xtreamId: 101,
            xtreamIdentity: { tmdbId: 900, releaseYear: 2020 },
            catalogStatus: 'missing',
        };
        databaseService.getContentByXtreamId.mockResolvedValue(null);
        const collection = TestBed.inject(UnifiedCollectionDataService);
        await expect(collection.toggleFavorite(item)).rejects.toThrow(
            'Favorite could not be saved'
        );
        expect(databaseService.getContentByXtreamId).toHaveBeenCalledWith(
            101,
            'xtream-1',
            'movie',
            item.xtreamIdentity
        );
        expect(electronApi.dbAddFavorite).not.toHaveBeenCalled();
        expect(collection.favoriteUidSet().has(item.uid)).toBe(false);
    });

    it('keeps a recent item heart empty when SQLite rejects its saved identity', async () => {
        const item: UnifiedCollectionItem = {
            uid: 'xtream::xtream-1::movie:101',
            name: 'Replacement movie',
            contentType: 'movie',
            sourceType: 'xtream',
            playlistId: 'xtream-1',
            playlistName: 'Xtream One',
            xtreamId: 101,
            contentId: 42,
        };
        electronApi.dbAddFavorite.mockResolvedValue({
            success: false,
            error: 'XTREAM_FAVORITE_IDENTITY_CONFLICT',
        });
        const collection = TestBed.inject(UnifiedCollectionDataService);
        await expect(collection.toggleFavorite(item)).rejects.toThrow(
            'XTREAM_FAVORITE_IDENTITY_CONFLICT'
        );
        expect(collection.favoriteUidSet().has(item.uid)).toBe(false);
        electronApi.dbAddFavorite.mockResolvedValue({ success: true });
        await collection.toggleFavorite(item);
        expect(collection.favoriteUidSet().has(item.uid)).toBe(true);
    });

    it.each([undefined, 99])(
        'checks the recent row identity against a saved favorite resolved to %s before setting its heart',
        async (savedContentId) => {
            const item: UnifiedCollectionItem = {
                uid: 'xtream::xtream-1::movie:101',
                name: 'Replacement movie',
                contentType: 'movie',
                sourceType: 'xtream',
                playlistId: 'xtream-1',
                playlistName: 'Xtream One',
                xtreamId: 101,
                contentId: 42,
            };
            jest.spyOn(service, 'getFavorites').mockResolvedValue([
                {
                    ...item,
                    name: 'Older favorite',
                    contentId: savedContentId,
                    favoriteId: 5,
                },
            ]);
            jest.spyOn(
                TestBed.inject(UnifiedRecentDataService),
                'getRecentItems'
            ).mockResolvedValue([item]);
            databaseService.isFavorite.mockResolvedValue(false);
            electronApi.dbAddFavorite.mockResolvedValue({
                success: false,
                error: 'XTREAM_FAVORITE_IDENTITY_CONFLICT',
            });
            const collection = TestBed.inject(UnifiedCollectionDataService);
            const request = { mode: 'recent', scope: 'all' } as const;
            await collection.load(request);
            await collection.heartsRead();
            expect(collection.favoriteUidSet().has(item.uid)).toBe(false);
            expect(databaseService.isFavorite).toHaveBeenCalledWith(
                42,
                'xtream-1'
            );
            await expect(collection.toggleFavorite(item)).rejects.toThrow(
                'XTREAM_FAVORITE_IDENTITY_CONFLICT'
            );
            expect(electronApi.dbRemoveFavorite).not.toHaveBeenCalled();
            await collection.load(request);
            await collection.heartsRead();
            expect(collection.favoriteUidSet().has(item.uid)).toBe(false);
            databaseService.isFavorite.mockResolvedValue(true);
            await collection.load(request);
            await collection.heartsRead();
            expect(collection.favoriteUidSet().has(item.uid)).toBe(true);
        }
    );

    const row = (xtreamId: number): UnifiedCollectionItem => ({
        uid: `xtream::xtream-1::movie:${xtreamId}`,
        name: `Movie ${xtreamId}`,
        contentType: 'movie',
        sourceType: 'xtream',
        playlistId: 'xtream-1',
        playlistName: 'Xtream One',
        xtreamId,
    });

    // 3R-HISTORIQUE-DEUX-ETOILES-F1: each click wrote back the hearts it had
    // read, so the last write to end took the other one's away.
    it('keeps both hearts when a second row is clicked before the first is saved', async () => {
        const collection = TestBed.inject(UnifiedCollectionDataService);
        const clickBoth = async (write: 'addFavorite' | 'removeFavorite') => {
            let endFirst: () => void = () => undefined;
            jest.spyOn(service, write)
                .mockReturnValueOnce(
                    new Promise<void>((resolve) => (endFirst = resolve))
                )
                .mockResolvedValueOnce(undefined);
            const first = collection.toggleFavorite(row(1));
            await collection.toggleFavorite(row(2));
            endFirst();
            await first;
        };

        await clickBoth('addFavorite');
        expect([...collection.favoriteUidSet()].sort()).toEqual([
            row(1).uid,
            row(2).uid,
        ]);

        await clickBoth('removeFavorite');
        expect(collection.favoriteUidSet().size).toBe(0);
    });

    it('shows the history before its hearts are read, draws none meanwhile, and never takes off a favorite not shown; then turns one at the click, a double click written once each way', async () => {
        const item = { ...row(101), contentId: 42 };
        let answer: (rows: UnifiedCollectionItem[]) => void = () => undefined;
        const saved = jest
            .spyOn(service, 'getFavorites')
            .mockReturnValue(new Promise((resolve) => (answer = resolve)));
        jest.spyOn(
            TestBed.inject(UnifiedRecentDataService),
            'getRecentItems'
        ).mockResolvedValue([item]);
        databaseService.isFavorite.mockResolvedValue(true);
        const collection = TestBed.inject(UnifiedCollectionDataService);

        await collection.load({ mode: 'recent', scope: 'all' });
        expect(collection.allItems()).toEqual([item]);
        expect(collection.isLoading()).toBe(false);
        expect(collection.shownHearts()).toBeNull();

        const click = collection.toggleFavorite(item);
        answer([{ ...item, favoriteId: 5 }]);
        await click;
        expect(electronApi.dbAddFavorite).not.toHaveBeenCalled();
        expect(electronApi.dbRemoveFavorite).not.toHaveBeenCalled();
        expect(collection.shownHearts()?.has(item.uid)).toBe(true);

        // The same list again: its hearts stay on screen while they are read.
        await collection.load({ mode: 'recent', scope: 'all' });
        expect(collection.shownHearts()?.has(item.uid)).toBe(true);
        // Another list: the hearts of the last one say nothing of its rows.
        const list = {
            mode: 'recent',
            scope: 'playlist',
            playlistId: 'xtream-1',
        } as const;
        await collection.load(list);
        expect(collection.shownHearts()).toBeNull();

        // 5-GESTES-F1: the heart waited for its write, and a double click
        // wrote the same thing twice.
        await collection.heartsRead();
        const shown = () => collection.shownHearts()?.has(item.uid);
        const turn = () => new Promise((resolve) => setTimeout(resolve));
        let end: () => void = () => undefined;
        const remove = jest
            .spyOn(service, 'removeFavorite')
            .mockImplementation(
                () => new Promise((resolve) => (end = resolve))
            );
        const add = jest.spyOn(service, 'addFavorite').mockResolvedValue();
        const off = collection.toggleFavorite(item);
        expect(shown()).toBe(false);
        const on = collection.toggleFavorite(item);
        expect(shown()).toBe(true);
        await turn();
        end();
        await off;
        expect(shown()).toBe(true);
        await on;
        expect(remove).toHaveBeenCalledTimes(1);
        expect(add).toHaveBeenCalledTimes(1);
        expect(shown()).toBe(true);

        // Refused: the heart comes back, and the click that asked for just
        // that has nothing left to write, nor to say.
        remove.mockRejectedValueOnce(new Error('busy'));
        const refused = collection.toggleFavorite(item);
        const back = collection.toggleFavorite(item);
        await expect(refused).rejects.toThrow('busy');
        await back;
        expect(shown()).toBe(true);
        expect(add).toHaveBeenCalledTimes(1);

        // The hearts read again while it is written are from before it.
        const again = collection.toggleFavorite(item);
        await turn();
        saved
            .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
            .mockResolvedValueOnce([]);
        await collection.load(list);
        end();
        await again;
        answer([item]);
        await collection.heartsRead();
        expect(shown()).toBe(false);
    });

    it('passes the rendered PWA identity to status, add and stale-heart removal', async () => {
        Object.defineProperty(window, 'electron', {
            value: undefined,
            configurable: true,
        });
        const item: UnifiedCollectionItem = {
            uid: 'xtream::xtream-1::movie:101',
            name: 'Replacement',
            sourceType: 'xtream',
            contentType: 'movie',
            playlistId: 'xtream-1',
            playlistName: 'Test',
            contentId: 101,
            xtreamId: 101,
            xtreamIdentity: { tmdbId: 200, releaseYear: 2026 },
        };
        const ref = {
            id: 101,
            providerId: 101,
            type: 'movie',
            identity: item.xtreamIdentity,
        };
        await service.isXtreamFavorite(item);
        expect(xtreamDataSource.isFavorite).toHaveBeenCalledWith(
            ref,
            'xtream-1'
        );
        await service.addFavorite(item);
        expect(xtreamDataSource.addFavorite).toHaveBeenCalledWith(
            ref,
            'xtream-1',
            undefined
        );
        xtreamDataSource.removeFavorite.mockRejectedValue(
            new Error('XTREAM_FAVORITE_IDENTITY_CONFLICT')
        );
        const collection = TestBed.inject(UnifiedCollectionDataService);
        collection.favoriteUidSet.set(new Set([item.uid]));
        await expect(collection.toggleFavorite(item)).rejects.toThrow(
            'XTREAM_FAVORITE_IDENTITY_CONFLICT'
        );
        expect(xtreamDataSource.removeFavorite).toHaveBeenCalledWith(
            ref,
            'xtream-1'
        );
        expect(collection.favoriteUidSet().has(item.uid)).toBe(true);
    });

    it('uses the Xtream id as the favorite key in PWA when cached content is cold', async () => {
        Object.defineProperty(window, 'electron', {
            value: undefined,
            configurable: true,
        });
        xtreamDataSource.getContentByXtreamId.mockResolvedValue(null);

        await service.addFavorite({
            uid: 'xtream::xtream-1::movie:101',
            name: 'Xtream Movie',
            contentType: 'movie',
            sourceType: 'xtream',
            playlistId: 'xtream-1',
            playlistName: 'Xtream One',
            posterUrl: 'movie.png',
            xtreamId: 101,
        } satisfies UnifiedCollectionItem);

        expect(xtreamDataSource.getContentByXtreamId).toHaveBeenCalledWith(
            101,
            'xtream-1',
            'movie'
        );
        expect(xtreamDataSource.addFavorite).toHaveBeenCalledWith(
            { id: 101, providerId: 101, type: 'movie' },
            'xtream-1',
            'movie.png'
        );
        expect(electronApi.dbAddFavorite).not.toHaveBeenCalled();
    });

    it('uses the active Xtream data source when the Electron bridge lacks activity storage methods', async () => {
        Object.defineProperty(window, 'electron', {
            value: {} as Window['electron'],
            configurable: true,
        });

        await service.removeFavorite({
            uid: 'xtream::xtream-1::movie:101',
            name: 'Partial Bridge Movie',
            contentType: 'movie',
            sourceType: 'xtream',
            playlistId: 'xtream-1',
            playlistName: 'Xtream One',
            posterUrl: 'movie.png',
            xtreamId: 101,
            contentId: 1010,
        } satisfies UnifiedCollectionItem);

        expect(xtreamDataSource.removeFavorite).toHaveBeenCalledWith(
            { id: 1010, providerId: 101, type: 'movie' },
            'xtream-1'
        );
        expect(electronApi.dbRemoveFavorite).not.toHaveBeenCalled();
    });

    it('adds Stalker favorites through portal favorites', async () => {
        await service.addFavorite({
            uid: 'stalker::stalker-1::101',
            name: 'Stalker One',
            contentType: 'live',
            sourceType: 'stalker',
            playlistId: 'stalker-1',
            playlistName: 'Stalker List',
            logo: 'one.png',
            stalkerId: '101',
            stalkerCmd: 'ffmpeg http://stalker/101',
            categoryId: 'itv',
        } satisfies UnifiedCollectionItem);

        expect(playlistsService.addPortalFavorite).toHaveBeenCalledWith(
            'stalker-1',
            expect.objectContaining({
                id: '101',
                title: 'Stalker One',
                name: 'Stalker One',
                o_name: 'Stalker One',
                category_id: 'itv',
                cmd: 'ffmpeg http://stalker/101',
                logo: 'one.png',
            })
        );
    });

    it('persists Stalker playlist reorders through an atomic favorites transform', async () => {
        playlistsService.getPlaylistById.mockReturnValue(
            of({
                _id: 'stalker-1',
                macAddress: '00:11:22:33:44:55',
                favorites: stalkerFavorites,
            } satisfies Partial<Playlist>)
        );

        await service.reorder(
            [
                {
                    uid: 'stalker::stalker-1::202',
                    name: 'Stalker Two',
                    contentType: 'live',
                    sourceType: 'stalker',
                    playlistId: 'stalker-1',
                    playlistName: 'Stalker List',
                    stalkerId: '202',
                },
                {
                    uid: 'stalker::stalker-1::101',
                    name: 'Stalker One',
                    contentType: 'live',
                    sourceType: 'stalker',
                    playlistId: 'stalker-1',
                    playlistName: 'Stalker List',
                    stalkerId: '101',
                },
            ] satisfies UnifiedCollectionItem[],
            {
                scope: 'playlist',
                playlistId: 'stalker-1',
                portalType: 'stalker',
            }
        );

        expect(
            playlistsService.transformPlaylistFavorites
        ).toHaveBeenCalledWith('stalker-1', expect.any(Function));
        const [, transform] =
            playlistsService.transformPlaylistFavorites.mock.calls[0];
        expect(transform(stalkerFavorites)).toEqual([
            stalkerFavorites[1],
            stalkerFavorites[0],
        ]);
    });

    it('clears M3U favorites once per playlist with the remaining favorites preserved', async () => {
        playlistsService.getPlaylistById.mockReturnValue(
            of({
                _id: 'm3u-1',
                favorites: [
                    'https://example.com/2.m3u8',
                    'channel-1',
                    'https://example.com/3.m3u8',
                ],
            } satisfies Partial<Playlist>)
        );

        await service.clearFavorites([
            {
                uid: 'm3u::m3u-1::https://example.com/2.m3u8',
                name: 'Channel Two',
                contentType: 'live',
                sourceType: 'm3u',
                playlistId: 'm3u-1',
                playlistName: 'M3U List',
                streamUrl: 'https://example.com/2.m3u8',
                channelId: 'channel-2',
            },
            {
                uid: 'm3u::m3u-1::channel-1',
                name: 'Channel One',
                contentType: 'live',
                sourceType: 'm3u',
                playlistId: 'm3u-1',
                playlistName: 'M3U List',
                streamUrl: 'https://example.com/1.m3u8',
                channelId: 'channel-1',
            },
        ] satisfies UnifiedCollectionItem[]);

        expect(
            playlistsService.transformPlaylistFavorites
        ).toHaveBeenCalledTimes(1);
        expect(
            playlistsService.transformPlaylistFavorites
        ).toHaveBeenCalledWith('m3u-1', expect.any(Function));
        expect(store.dispatch).toHaveBeenCalledWith(
            expect.objectContaining({
                type: '[Playlists] Update Playlist Meta',
                persist: false,
                playlist: expect.objectContaining({
                    _id: 'm3u-1',
                    favorites: ['https://example.com/3.m3u8'],
                }),
            })
        );
    });

    it('clears Stalker favorites once per playlist with the remaining favorites preserved', async () => {
        const remainingFavorite: StalkerPortalItem = {
            id: '303',
            title: 'Stalker Three',
            category_id: 'itv',
            cmd: 'ffmpeg http://stalker/303',
            logo: 'three.png',
            added_at: '2026-03-26T12:00:00.000Z',
        };
        playlistsService.getPlaylistById.mockReturnValue(
            of({
                _id: 'stalker-1',
                macAddress: '00:11:22:33:44:55',
                favorites: [...stalkerFavorites, remainingFavorite],
            } satisfies Partial<Playlist>)
        );

        await service.clearFavorites([
            {
                uid: 'stalker::stalker-1::101',
                name: 'Stalker One',
                contentType: 'live',
                sourceType: 'stalker',
                playlistId: 'stalker-1',
                playlistName: 'Stalker List',
                stalkerId: '101',
            },
            {
                uid: 'stalker::stalker-1::202',
                name: 'Stalker Two',
                contentType: 'live',
                sourceType: 'stalker',
                playlistId: 'stalker-1',
                playlistName: 'Stalker List',
                stalkerId: '202',
            },
        ] satisfies UnifiedCollectionItem[]);

        expect(
            playlistsService.transformPlaylistFavorites
        ).toHaveBeenCalledTimes(1);
        const [transformedPlaylistId, transform] =
            playlistsService.transformPlaylistFavorites.mock.calls[0];
        expect(transformedPlaylistId).toBe('stalker-1');
        expect(transform([...stalkerFavorites, remainingFavorite])).toEqual([
            remainingFavorite,
        ]);
    });

    it('clears Xtream favorites through the bulk removal path', async () => {
        await service.clearFavorites([
            {
                uid: 'xtream::xtream-1::101',
                name: 'Xtream One',
                contentType: 'live',
                sourceType: 'xtream',
                playlistId: 'xtream-1',
                playlistName: 'Xtream One',
                xtreamId: 101,
                contentId: 10,
            },
            {
                uid: 'xtream::xtream-1::102',
                name: 'Xtream Two',
                contentType: 'movie',
                sourceType: 'xtream',
                playlistId: 'xtream-1',
                playlistName: 'Xtream One',
                xtreamId: 102,
                contentId: 11,
            },
        ] satisfies UnifiedCollectionItem[]);

        expect(electronApi.dbRemoveFavorite).toHaveBeenCalledTimes(2);
        expect(electronApi.dbRemoveFavorite).toHaveBeenNthCalledWith(
            1,
            10,
            'xtream-1'
        );
        expect(electronApi.dbRemoveFavorite).toHaveBeenNthCalledWith(
            2,
            11,
            'xtream-1'
        );
    });
});
