import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import {
    DatabaseService,
    PlaylistsService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { FAVORITES_PLAYLIST_BRIDGE } from '@iptvnator/services/favorites-events';
import { XTREAM_DATA_SOURCE } from '@iptvnator/portal/xtream/data-access';
import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { UnifiedFavoritesDataService } from './unified-favorites-data.service';

const item = (
    playlistId: string,
    favoriteId: number
): UnifiedCollectionItem => ({
    uid: `xtream::${playlistId}::movie:42`,
    name: 'Synthetic retained favorite',
    sourceType: 'xtream',
    playlistId,
    playlistName: 'Synthetic source',
    contentType: 'movie',
    xtreamId: 42,
    favoriteId,
    catalogStatus: 'missing',
});
describe('Xtream favorite storage, on the PC and on the phone', () => {
    const original = window.electron;
    let remove: jest.Mock;
    let reorder: jest.Mock;
    let saveState: jest.Mock;
    let phoneRemove: jest.Mock;
    let getFavorites: jest.Mock;
    let savedFavorites: jest.Mock;
    let select: jest.Mock;
    let capabilities: {
        supportsAppStateStorage?: boolean;
        supportsPortalActivityStorage: boolean;
        supportsXtreamSqliteDataSource: boolean;
    };
    let service: UnifiedFavoritesDataService;
    /** No SQLite, and the favorites shared with the PC. */
    const onThePhone = () => {
        capabilities.supportsPortalActivityStorage = false;
        capabilities.supportsXtreamSqliteDataSource = false;
    };
    beforeEach(() => {
        remove = jest.fn(async () => undefined);
        reorder = jest.fn(async () => ({ success: true }));
        saveState = jest.fn(async () => ({ success: true }));
        phoneRemove = jest.fn(async () => undefined);
        getFavorites = jest.fn(async () => []);
        savedFavorites = jest.fn(async () => []);
        select = jest.fn(() => of([]));
        capabilities = {
            supportsPortalActivityStorage: true,
            supportsXtreamSqliteDataSource: true,
        };
        Object.defineProperty(window, 'electron', {
            configurable: true,
            writable: true,
            value: {
                dbRemoveFavorite: remove,
                dbReorderGlobalFavorites: reorder,
                dbSetAppState: saveState,
            },
        });
        TestBed.configureTestingModule({
            providers: [
                UnifiedFavoritesDataService,
                {
                    provide: FAVORITES_PLAYLIST_BRIDGE,
                    useValue: {
                        active: () =>
                            !capabilities.supportsPortalActivityStorage,
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: capabilities,
                },
                { provide: Store, useValue: { select } },
                { provide: PlaylistsService, useValue: {} },
                {
                    provide: DatabaseService,
                    useValue: {
                        getAllGlobalFavorites: savedFavorites,
                        getFavorites: savedFavorites,
                    },
                },
                {
                    provide: TranslateService,
                    useValue: { instant: (key: string) => key },
                },
                {
                    provide: XTREAM_DATA_SOURCE,
                    useValue: {
                        getFavorites,
                        removeFavorite: phoneRemove,
                    },
                },
            ],
        });
        service = TestBed.inject(UnifiedFavoritesDataService);
    });
    afterEach(() => {
        window.electron = original;
        localStorage.clear();
    });
    it.each([
        { pc: true, scope: 'all' as const },
        { pc: true, scope: 'playlist' as const },
        { pc: false, scope: 'all' as const },
        { pc: false, scope: 'playlist' as const },
    ])(
        'closes the kinds the PC left out of its catalog, none on the phone ($scope, pc=$pc)',
        async ({ pc, scope }) => {
            if (!pc) onThePhone();
            select.mockReturnValue(
                of([
                    {
                        _id: 'synthetic-known',
                        title: 'Synthetic selected source',
                        serverUrl: 'https://synthetic.test',
                        xtreamContentTypes: ['movie'],
                    },
                ])
            );
            (pc ? savedFavorites : getFavorites).mockResolvedValue(
                ['live', 'movie', 'series'].map((type, index) => ({
                    id: index + 1,
                    playlist_id: 'synthetic-known',
                    xtream_id: index + 11,
                    title: `Synthetic retained item ${index}`,
                    type,
                }))
            );
            const rows = await service.getFavorites(
                scope,
                'synthetic-known',
                'xtream'
            );
            expect(rows).toHaveLength(3);
            expect(
                rows
                    .filter((row) => row.catalogDisabled)
                    .map((row) => row.contentType)
            ).toEqual(pc ? ['live', 'series'] : []);
            if (pc) expect(getFavorites).not.toHaveBeenCalled();
            else expect(getFavorites).toHaveBeenCalledWith('synthetic-known');
        }
    );
    it.each(['remove', 'clear'] as const)(
        'uses favorite ID for %s of a retained favorite on the PC',
        async (action) => {
            const retained = item('synthetic-new', 77);
            if (action === 'remove') await service.removeFavorite(retained);
            else await service.clearFavorites([retained]);
            expect(remove).toHaveBeenCalledWith(
                { favoriteId: 77 },
                'synthetic-new'
            );
            expect(phoneRemove).not.toHaveBeenCalled();
        }
    );
    it('clears every account by typed provider ID on the phone', async () => {
        onThePhone();
        await service.clearFavorites([
            item('synthetic-new', 77),
            item('synthetic-known', 78),
        ]);
        expect(remove).not.toHaveBeenCalled();
        expect(phoneRemove).toHaveBeenCalledTimes(2);
        for (const id of ['synthetic-new', 'synthetic-known'])
            expect(phoneRemove).toHaveBeenCalledWith(
                expect.objectContaining({ providerId: 42, type: 'movie' }),
                id
            );
    });
    it.each(['PC', 'phone'] as const)(
        'keeps the order of the whole collection on the %s, its positions in SQLite on the PC only',
        async (device) => {
            if (device === 'phone') onThePhone();
            const rows = [
                item('synthetic-new', 77),
                item('synthetic-known', 78),
            ];
            await service.reorder(rows, { scope: 'all' });
            expect(reorder.mock.calls).toEqual(
                device === 'phone'
                    ? []
                    : [
                          [
                              [
                                  {
                                      favorite_id: 77,
                                      playlist_id: 'synthetic-new',
                                      position: 0,
                                  },
                                  {
                                      favorite_id: 78,
                                      playlist_id: 'synthetic-known',
                                      position: 1,
                                  },
                              ],
                          ],
                      ]
            );
            expect(
                JSON.parse(
                    localStorage.getItem('global-favorites-channel-order-v1')!
                )
            ).toEqual(rows.map((row) => row.uid));

            // 3R-COLLECTION-ECRITURE-RATEE-MUETTE-F6: an order the storage
            // refuses was kept quiet, and the one on screen was lost.
            const refused = new Error('Storage is full');
            const setItem = jest.spyOn(Storage.prototype, 'setItem');
            if (device === 'PC') {
                capabilities.supportsAppStateStorage = true;
                saveState.mockRejectedValueOnce(refused);
            } else {
                setItem.mockImplementationOnce(() => {
                    throw refused;
                });
            }
            await expect(service.reorder(rows, { scope: 'all' })).rejects.toBe(
                refused
            );
            setItem.mockRestore();
        }
    );
    it('keeps other sources in place when reordering one playlist on the phone', async () => {
        onThePhone();
        const a = {
            ...item('synthetic-known', 1),
            uid: 'xtream::synthetic-known::movie:41',
            xtreamId: 41,
        };
        const b = item('synthetic-known', 2);
        const other = item('synthetic-new', 3);
        const key = 'global-favorites-channel-order-v1';
        localStorage.setItem(key, JSON.stringify([a.uid, other.uid, b.uid]));
        await service.reorder([b, a], {
            scope: 'playlist',
            playlistId: 'synthetic-known',
            portalType: 'xtream',
        });
        expect(JSON.parse(localStorage.getItem(key)!)).toEqual([
            b.uid,
            other.uid,
            a.uid,
        ]);
        expect(reorder).not.toHaveBeenCalled();
    });
});
