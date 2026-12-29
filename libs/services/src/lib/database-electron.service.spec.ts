import { materializePendingXtreamFavorites } from './xtream-pending-favorites';
import { DatabaseService } from './database-electron.service';
import { xtreamContentToColumns } from '@iptvnator/shared/interfaces';
import { Injector, runInInjectionContext } from '@angular/core';

describe('DatabaseService browser guards', () => {
    const originalElectron = window.electron;
    let service: DatabaseService;
    let consoleErrorSpy: jest.SpyInstance;

    beforeEach(() => {
        localStorage.clear();
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: undefined,
        });
        consoleErrorSpy = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);

        const injector = Injector.create({
            providers: [],
        });
        service = runInInjectionContext(injector, () => new DatabaseService());
    });

    // T19d: the « Catalogue » box of Comptes.
    it('counts a playlist’s catalogue through the bridge, and gives null where it cannot', async () => {
        // The web: no bridge.
        await expect(service.countContent('p1')).resolves.toBeNull();

        const dbCountContentByType = jest
            .fn()
            .mockResolvedValueOnce({ live: 1, movie: 2, series: 3 })
            .mockRejectedValueOnce(new Error('worker gone'));
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: { dbCountContentByType },
        });
        await expect(service.countContent('p1')).resolves.toEqual({
            live: 1,
            movie: 2,
            series: 3,
        });
        expect(dbCountContentByType).toHaveBeenCalledWith('p1');
        // An error leaves the box without a count, not the page broken.
        await expect(service.countContent('p1')).resolves.toBeNull();

        // An older bridge, without the count.
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: {},
        });
        await expect(service.countContent('p1')).resolves.toBeNull();
    });

    afterEach(() => {
        jest.restoreAllMocks();
        localStorage.clear();
        consoleErrorSpy.mockRestore();
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: originalElectron,
        });
    });

    // 5-TRAJET-DES-LISTES-F3: one text instead of 9,484 objects copied thrice.
    it('reads a whole list from one text, or from the rows a bridge gives', async () => {
        const film = {
            id: 7,
            category_id: 3,
            title: 'FR - Synthétique',
            rating: '7.1',
            added: '1766400000',
            poster_url: '',
            epg_channel_id: null,
            tv_archive: null,
            tv_archive_duration: null,
            direct_source: null,
            xtream_id: 70,
            type: 'movie',
        };
        const dbGetContent = jest
            .fn()
            .mockResolvedValueOnce(xtreamContentToColumns([film]))
            .mockResolvedValueOnce([film]);
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: { dbGetContent },
        });

        await expect(service.getXtreamContent('p1', 'movie')).resolves.toEqual([
            film,
        ]);
        expect(dbGetContent).toHaveBeenCalledWith('p1', 'movie', 'columns');
        await expect(service.getXtreamContent('p1', 'movie')).resolves.toEqual([
            film,
        ]);
    });

    it('forwards a local category selector without fabricating metadata identity', async () => {
        const lookup = jest.fn().mockResolvedValue({ id: 81, category_id: 8 });
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: { dbGetContentByXtreamId: lookup },
        });
        await expect(
            service.getContentByXtreamId(
                42,
                'synthetic-source',
                'movie',
                undefined,
                8
            )
        ).resolves.toEqual({ id: 81, category_id: 8 });
        expect(lookup).toHaveBeenCalledWith(
            42,
            'synthetic-source',
            'movie',
            undefined,
            8
        );
    });

    // 5-NOUVEAUTES-LUES-UNE-PAR-UNE-F5: « Nouveautés » asked 215 times for the
    // titles of one day (18 Dec 2026).
    it('reads several titles in one request; refused, each on its own, one unreadable leaving out itself only', async () => {
        const lookup = jest.fn(async (xtreamId: number) => {
            if (xtreamId === 2) throw new Error('unreadable');
            return { id: xtreamId * 10 };
        });
        const together = jest
            .fn()
            .mockResolvedValueOnce([{ id: 30 }, null, { id: 10 }])
            .mockRejectedValueOnce(new Error('refused'));
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: {
                dbGetContentByXtreamId: lookup,
                dbGetContentByXtreamIds: together,
            },
        });
        const read = (ids: number[]) =>
            service.getContentByXtreamIds(ids, 'synthetic-source', 'movie');

        await expect(read([3, 2, 1])).resolves.toEqual([
            { id: 30 },
            null,
            { id: 10 },
        ]);
        expect(together.mock.calls).toEqual([
            [[3, 2, 1], 'synthetic-source', 'movie'],
        ]);
        expect(lookup).not.toHaveBeenCalled();

        await expect(read([3, 2, 1])).resolves.toEqual([
            { id: 30 },
            null,
            { id: 10 },
        ]);
        expect(lookup).toHaveBeenCalledTimes(3);

        await expect(read([])).resolves.toEqual([]);
        expect(together).toHaveBeenCalledTimes(2);
    });

    // The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19): no lock
    // filter travels to the worker any more.
    it('forwards no lock filter through the renderer bridge', async () => {
        const lookup = jest.fn().mockResolvedValue(null);
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: { dbGetContentByXtreamId: lookup },
        });
        await service.getContentByXtreamId(42, 'synthetic-source', 'movie');
        expect(lookup.mock.calls).toEqual([[42, 'synthetic-source', 'movie']]);
    });

    // Idea 115: a word lost here, and a typo hides the film again.
    it('forwards every word of a search, the titles near it too', async () => {
        const dbSearchContent = jest.fn().mockResolvedValue([]);
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: { dbSearchContent },
        });
        await service.searchXtreamContent('p1', 'news', ['live'], false, true);
        expect(dbSearchContent.mock.calls).toEqual([
            ['p1', 'news', ['live'], false, true],
        ]);
    });

    it('does not report success when the favorites worker rejects a conflicting identity', async () => {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: {
                dbAddFavorite: jest.fn().mockResolvedValue({
                    success: false,
                    error: 'XTREAM_FAVORITE_IDENTITY_CONFLICT',
                }),
            },
        });
        await expect(service.addToFavorites(42, 'playlist-1')).resolves.toBe(
            false
        );
        await expect(
            service.addToFavoritesOrThrow(42, 'playlist-1')
        ).rejects.toThrow('XTREAM_FAVORITE_IDENTITY_CONFLICT');
    });

    it('recovers legacy favorites on collection reads without a portal status or catalog request', async () => {
        const pending = {
            favorites: [{ contentType: 'movie', xtreamId: 7 }],
            hiddenCategories: [],
            recentlyViewed: [],
            playbackPositions: [],
        };
        localStorage.setItem(
            'xtream-restore-playlist-1',
            JSON.stringify(pending)
        );
        const bridge = {
            dbReplaceAllPlaybackPositions: jest.fn(),
            dbGetPlaylist: jest.fn().mockResolvedValue({ type: 'xtream' }),
            dbRestoreXtreamFavorites: jest
                .fn()
                .mockResolvedValue({ success: true }),
            dbGetFavorites: jest.fn().mockResolvedValue([]),
            dbGetAllGlobalFavorites: jest.fn().mockResolvedValue([]),
        };
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: bridge,
        });
        await service.getFavorites('playlist-1');
        expect(bridge.dbRestoreXtreamFavorites).toHaveBeenCalledWith(
            'playlist-1',
            pending.favorites,
            undefined
        );
        expect(
            bridge.dbRestoreXtreamFavorites.mock.invocationCallOrder[0]
        ).toBeLessThan(bridge.dbGetFavorites.mock.invocationCallOrder[0]);
        await service.getAllGlobalFavorites();
        expect(bridge.dbRestoreXtreamFavorites).toHaveBeenCalledTimes(2);
        expect(localStorage.getItem('xtream-restore-playlist-1')).toBe(
            JSON.stringify(pending)
        );
    });

    // 5-LANCEMENT-FAVORIS-SANS-ATTENDRE-LE-CODE-F4: the conversion's code, loaded
    // for nothing, held the home page's favorites back at every launch.
    it.each(['getAllGlobalFavorites', 'getFavorites'] as const)(
        '%s asks in the same tick when nothing is parked, and waits when something is',
        async (method) => {
            const rows = [{ favorite_id: 1, title: 'Saved favorite' }];
            const read = jest.fn().mockResolvedValue(rows);
            Object.defineProperty(window, 'electron', {
                configurable: true,
                value: {
                    dbReplaceAllPlaybackPositions: jest.fn(),
                    dbGetPlaylist: jest
                        .fn()
                        .mockResolvedValue({ type: 'xtream' }),
                    dbRestoreXtreamFavorites: jest
                        .fn()
                        .mockResolvedValue({ success: true }),
                    dbGetAllGlobalFavorites: read,
                    dbGetFavorites: read,
                },
            });
            localStorage.setItem('language', 'fr');
            if (method === 'getFavorites') {
                // Another playlist's restore is not this one's to wait for.
                localStorage.setItem('xtream-restore-other', '{}');
            }

            const answer = service[method]('playlist-1');
            expect(read).toHaveBeenCalledTimes(1);
            await expect(answer).resolves.toEqual(rows);

            localStorage.setItem(
                'xtream-restore-playlist-1',
                JSON.stringify({
                    favorites: [{ contentType: 'movie', xtreamId: 7 }],
                })
            );
            const after = service[method]('playlist-1');
            expect(read).toHaveBeenCalledTimes(1);
            await expect(after).resolves.toEqual(rows);
            expect(
                window.electron.dbRestoreXtreamFavorites
            ).toHaveBeenCalledTimes(1);
            expect(read).toHaveBeenCalledTimes(2);
        }
    );

    it.each(['getAllGlobalFavorites', 'getFavorites'] as const)(
        '%s still reads healthy favorites when a pending conversion fails',
        async (method) => {
            const pending = JSON.stringify({
                favorites: [{ contentType: 'movie', xtreamId: 7.5 }],
            });
            localStorage.setItem('xtream-restore-broken', pending);
            localStorage.setItem(
                'xtream-restore-healthy',
                JSON.stringify({
                    favorites: [{ contentType: 'movie', xtreamId: 9 }],
                })
            );
            const rows = [{ favorite_id: 1, title: 'Saved favorite' }];
            const read = jest.fn().mockResolvedValue(rows);
            const restore = jest.fn(async (id: string) => {
                if (id === 'broken')
                    throw new Error('Invalid favorite identity');
                return { success: true };
            });
            Object.defineProperty(window, 'electron', {
                configurable: true,
                value: {
                    dbReplaceAllPlaybackPositions: jest.fn(),
                    dbGetPlaylist: jest
                        .fn()
                        .mockResolvedValue({ type: 'xtream' }),
                    dbRestoreXtreamFavorites: restore,
                    dbGetAllGlobalFavorites: read,
                    dbGetFavorites: read,
                    dbGetFavoritesForBackup: jest.fn(),
                },
            });
            await expect(service[method]('broken')).resolves.toEqual(rows);
            expect(read).toHaveBeenCalledTimes(1);
            if (method !== 'getFavorites') {
                expect(restore).toHaveBeenCalledWith(
                    'healthy',
                    [{ contentType: 'movie', xtreamId: 9 }],
                    undefined
                );
            }
            expect(localStorage.getItem('xtream-restore-broken')).toBe(pending);
            restore.mockResolvedValueOnce({ success: false });
            await expect(service.getFavorites('broken')).resolves.toEqual(rows);
            await expect(service.getFavoritesOrThrow('broken')).rejects.toThrow(
                'Invalid favorite identity'
            );
            expect(
                window.electron.dbGetFavoritesForBackup
            ).not.toHaveBeenCalled();
        }
    );

    it.each(['storage', 'length', 'key', 'getItem'] as const)(
        'reads SQLite despite a failing localStorage %s, but rejects strict conversion',
        async (failure) => {
            localStorage.setItem(
                'xtream-restore-broken',
                JSON.stringify({
                    favorites: [{ contentType: 'movie', xtreamId: 7 }],
                })
            );
            localStorage.setItem(
                'xtream-restore-healthy',
                JSON.stringify({
                    favorites: [{ contentType: 'movie', xtreamId: 9 }],
                })
            );
            const rows = [{ favorite_id: 1, title: 'Saved favorite' }];
            const read = jest.fn().mockResolvedValue(rows);
            const bridge = {
                dbReplaceAllPlaybackPositions: jest.fn(),
                dbGetPlaylist: jest.fn().mockResolvedValue({ type: 'xtream' }),
                dbRestoreXtreamFavorites: jest
                    .fn()
                    .mockResolvedValue({ success: true }),
                dbGetFavorites: read,
                dbGetAllGlobalFavorites: read,
                dbGetFavoritesForBackup: jest.fn(),
            };
            Object.defineProperty(window, 'electron', {
                configurable: true,
                value: bridge,
            });
            const unavailable = () => {
                throw new Error('Storage unavailable');
            };
            if (failure === 'storage') {
                jest.spyOn(window, 'localStorage', 'get').mockImplementation(
                    unavailable
                );
            } else if (failure === 'length') {
                jest.spyOn(
                    Storage.prototype,
                    'length',
                    'get'
                ).mockImplementation(unavailable);
            } else if (failure === 'key') {
                jest.spyOn(Storage.prototype, 'key').mockImplementation(
                    unavailable
                );
            } else {
                const getItem = Storage.prototype.getItem;
                jest.spyOn(Storage.prototype, 'getItem').mockImplementation(
                    function (this: Storage, key) {
                        if (key === 'xtream-restore-broken')
                            return unavailable();
                        return getItem.call(this, key);
                    }
                );
            }
            for (const method of [
                'getAllGlobalFavorites',
                'getFavorites',
            ] as const) {
                await expect(service[method]('broken')).resolves.toEqual(rows);
            }
            expect(read).toHaveBeenCalledTimes(2);
            if (failure === 'getItem') {
                expect(bridge.dbRestoreXtreamFavorites).toHaveBeenCalledWith(
                    'healthy',
                    [{ contentType: 'movie', xtreamId: 9 }],
                    undefined
                );
            }
            await expect(
                materializePendingXtreamFavorites(bridge)
            ).rejects.toThrow('Storage unavailable');
            if (failure === 'storage' || failure === 'getItem') {
                await expect(
                    service.getFavoritesOrThrow('broken')
                ).rejects.toThrow('Storage unavailable');
                expect(bridge.dbGetFavoritesForBackup).not.toHaveBeenCalled();
            }
        }
    );

    it('does not replay a parked backup through collection, export or direct snapshot reads until restore is supported', async () => {
        const favorites = [{ contentType: 'movie' as const, xtreamId: 7 }];
        const pending = JSON.stringify({
            favorites,
            favoritesRestoreId: 'parked-backup',
        });
        localStorage.setItem('xtream-restore-playlist-1', pending);
        const rows = [{ favorite_id: 1, title: 'Previously saved favorite' }];
        const bridge = {
            dbGetPlaylist: jest.fn().mockResolvedValue({ type: 'xtream' }),
            dbRestoreXtreamFavorites: jest
                .fn()
                .mockResolvedValue({ success: true }),
            dbGetFavorites: jest.fn().mockResolvedValue(rows),
            dbGetAllGlobalFavorites: jest.fn().mockResolvedValue(rows),
            dbGetFavoritesForBackup: jest.fn().mockResolvedValue(rows),
            dbReplaceAllPlaybackPositions: undefined as jest.Mock | undefined,
        };
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: bridge,
        });
        for (const method of [
            'getFavorites',
            'getAllGlobalFavorites',
        ] as const) {
            await expect(service[method]('playlist-1')).resolves.toEqual(rows);
        }
        expect(bridge.dbRestoreXtreamFavorites).not.toHaveBeenCalled();
        await expect(service.getFavoritesOrThrow('playlist-1')).rejects.toThrow(
            'replacement method is unavailable'
        );
        await expect(
            service.restoreXtreamFavoriteSnapshots(
                'playlist-1',
                favorites,
                'parked-backup'
            )
        ).rejects.toThrow('replacement method is unavailable');
        expect(bridge.dbRestoreXtreamFavorites).not.toHaveBeenCalled();
        expect(bridge.dbGetFavoritesForBackup).not.toHaveBeenCalled();
        expect(localStorage.getItem('xtream-restore-playlist-1')).toBe(pending);
        bridge.dbReplaceAllPlaybackPositions = jest.fn();
        await expect(
            service.getFavoritesOrThrow('playlist-1')
        ).resolves.toEqual(rows);
        expect(bridge.dbRestoreXtreamFavorites).toHaveBeenCalledWith(
            'playlist-1',
            favorites,
            'parked-backup'
        );
        expect(bridge.dbReplaceAllPlaybackPositions).not.toHaveBeenCalled();
    });

    it('ignores orphan legacy state but never treats failed conversion as an empty backup', async () => {
        localStorage.setItem(
            'xtream-restore-orphan',
            JSON.stringify({
                favorites: [{ contentType: 'movie', xtreamId: 7 }],
            })
        );
        const bridge = {
            dbReplaceAllPlaybackPositions: jest.fn(),
            dbGetPlaylist: jest.fn().mockResolvedValue(null),
            dbRestoreXtreamFavorites: jest
                .fn()
                .mockRejectedValue(new Error('SQLite unavailable')),
            dbGetFavoritesForBackup: jest.fn().mockResolvedValue([]),
        };
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: bridge,
        });
        await expect(service.getFavoritesOrThrow('orphan')).resolves.toEqual(
            []
        );
        expect(bridge.dbRestoreXtreamFavorites).not.toHaveBeenCalled();
        bridge.dbGetPlaylist.mockResolvedValue({ type: 'xtream' });
        await expect(service.getFavoritesOrThrow('orphan')).rejects.toThrow(
            'SQLite unavailable'
        );
        expect(bridge.dbGetFavoritesForBackup).toHaveBeenCalledTimes(1);
    });

    it('treats app state persistence as unavailable without the Electron bridge', async () => {
        await expect(service.getAppState('xtream-key')).resolves.toBeNull();
        await expect(
            service.setAppState('xtream-key', 'completed')
        ).resolves.toBe(false);
        await expect(
            service.getXtreamImportStatus('playlist-1', 'movie')
        ).resolves.toBe('idle');
        await expect(
            service.setXtreamImportStatus('playlist-1', 'movie', 'completed')
        ).resolves.toBe(false);
        await expect(
            service.getContentByXtreamId(20229, 'playlist-1', 'movie')
        ).resolves.toBeNull();
        await expect(service.getGlobalRecentlyViewed()).resolves.toEqual([]);
        await expect(service.getAllGlobalFavorites()).resolves.toEqual([]);
        await expect(
            service.clearGlobalRecentlyViewed()
        ).resolves.toBeUndefined();
        await expect(service.addToFavorites(20229, 'playlist-1')).resolves.toBe(
            false
        );
        await expect(
            service.removeFromFavorites(20229, 'playlist-1')
        ).resolves.toBe(false);
        await expect(service.isFavorite(20229, 'playlist-1')).resolves.toBe(
            false
        );
        await expect(service.getFavorites('playlist-1')).resolves.toEqual([]);
        await expect(service.getRecentItems('playlist-1')).resolves.toEqual([]);
        await expect(service.addRecentItem(20229, 'playlist-1')).resolves.toBe(
            false
        );
        await expect(
            service.clearPlaylistRecentItems('playlist-1')
        ).resolves.toBe(false);
        await expect(
            service.removeRecentItem(20229, 'playlist-1')
        ).resolves.toBe(false);
        await expect(
            service.removeRecentItemsBatch([
                { contentId: 20229, playlistId: 'playlist-1' },
            ])
        ).resolves.toBe(false);

        expect(consoleErrorSpy).not.toHaveBeenCalled();
    });
});
