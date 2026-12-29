import { createEnvironmentInjector, EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { patchState } from '@ngrx/signals';
import { unprotected } from '@ngrx/signals/testing';
import { ActionsSubject } from '@ngrx/store';
import { PlaylistActions } from '@iptvnator/m3u-state';
import {
    announceContentLanguageChange,
    DatabaseService,
    SourceActivityService,
    XTREAM_OPEN_CATALOGS,
    XtreamPendingRestoreService,
} from '@iptvnator/services';
import { TmdbMatchService } from '@iptvnator/services/tmdb-match';
import { tellOpenCatalogs } from '@iptvnator/services/xtream-daily-refresh';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { XtreamVodStream } from '@iptvnator/shared/interfaces';
import {
    resolveXtreamVodPlaybackSource,
    type XtreamVodPlaybackItem,
} from '../services/xtream-vod-playback-source';
import { XtreamStore } from './xtream.store';
import {
    configureStore,
    createDeferred,
    PLAYLIST,
    waitForCondition,
} from './xtream.store.spec-helpers';
import * as tmdbHelpers from './xtream-tmdb-enrichment';
import * as detailsHelpers from './xtream-details-request';

// C348 a (Hugo, 4 Dec 2026 at 13:36): « Masquer les vus » left on 29 Nov,
// and the real store forgets its two saved choices as it starts.
describe('XtreamStore forgets the old « Masquer les vus » choices', () => {
    const keys = [
        'aurora-catalog-hide-watched-vod',
        'aurora-catalog-hide-watched-series',
    ];
    afterEach(() => {
        for (const key of [...keys, 'aurora-other-key'])
            localStorage.removeItem(key);
        TestBed.resetTestingModule();
    });

    it('erases both as it starts and keeps every other key', () => {
        for (const key of keys) localStorage.setItem(key, '1');
        localStorage.setItem('aurora-other-key', 'kept');

        configureStore({ getVodInfo: jest.fn(), getVodStream: jest.fn() });

        expect(keys.map((key) => localStorage.getItem(key))).toEqual([
            null,
            null,
        ]);
        expect(localStorage.getItem('aurora-other-key')).toBe('kept');
    });
});

describe('XtreamStore joins the open catalogs (R5-cache, C207 b, C216 a)', () => {
    afterEach(() => TestBed.resetTestingModule());

    it('built, the store is where the update finds the open account: it takes the day, then reads a changed catalog again; destroyed, it leaves', async () => {
        const dataSource = {
            getAllCategories: jest.fn().mockResolvedValue([]),
            getCategories: jest.fn().mockResolvedValue([]),
        };
        const store = configureStore(
            { getVodInfo: jest.fn(), getVodStream: jest.fn() },
            dataSource
        );
        store.setPlaylistId(PLAYLIST.id);
        const catalogs = TestBed.inject(XTREAM_OPEN_CATALOGS);
        expect(catalogs.size).toBe(1);

        // Another account's update: nothing.
        tellOpenCatalogs(catalogs, {
            playlistId: 'playlist-a',
            changed: true,
            updateDate: 1,
        });
        expect(store.currentPlaylist()).toEqual(PLAYLIST);
        // Its own: the day at once (R5-cache-vide), then the lists.
        tellOpenCatalogs(catalogs, {
            playlistId: PLAYLIST.id,
            changed: true,
            updateDate: 42,
        });
        expect(store.currentPlaylist()?.updateDate).toBe(42);
        await waitForCondition(
            () => dataSource.getCategories.mock.calls.length > 0
        );

        TestBed.resetTestingModule();
        expect(catalogs.size).toBe(0);
    });

    it('the store, built at start, holds neither the update nor its reaction (R-octets-initiaux)', () => {
        // The update's service weighed 3,284 bytes in the web's first load,
        // a relay service 578 and the store's listener 287 (30 Nov 2026,
        // renderer.initialBytes over 1,197,276): they load with the day's
        // update or « Actualiser ».
        const code = readFileSync(
            resolve(__dirname, './xtream.store.ts'),
            'utf8'
        )
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\/\/.*$/gm, '');
        expect(code).toMatch(/inject\(XTREAM_OPEN_CATALOGS\)/);
        expect(code).not.toMatch(
            /XtreamDailyRefreshService|tellOpenCatalogs|xtream-daily-refresh/
        );
    });
});

// Hugo, 17 Nov 2026: « Français seul, coché d'office ».
describe('XtreamStore French-only content', () => {
    afterEach(() => TestBed.resetTestingModule());

    it('reads the categories of the open source again once the setting changed', async () => {
        const dataSource = {
            getAllCategories: jest.fn().mockResolvedValue([]),
            getCategories: jest.fn().mockResolvedValue([{ id: 1 }]),
            getContent: jest.fn().mockResolvedValue([{ xtream_id: 9 }]),
        };
        const store = configureStore(
            { getVodInfo: jest.fn(), getVodStream: jest.fn() },
            dataSource
        );
        // No source open in the workspace: nothing is read.
        announceContentLanguageChange();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(dataSource.getCategories).not.toHaveBeenCalled();

        store.setPlaylistId(PLAYLIST.id);
        // The films are loaded: their titles are read again after the
        // categories.
        patchState(unprotected(store), {
            isContentInitialized: true,
            contentLoadStateByType: {
                live: 'idle',
                vod: 'ready',
                series: 'idle',
            },
        });
        const before = dataSource.getCategories.mock.calls.length;

        announceContentLanguageChange();
        await waitForCondition(
            () => dataSource.getCategories.mock.calls.length === before + 3
        );

        expect(
            dataSource.getCategories.mock.calls
                .slice(before)
                .map(([playlistId, , type]) => [playlistId, type])
        ).toEqual([
            [PLAYLIST.id, 'live'],
            [PLAYLIST.id, 'vod'],
            [PLAYLIST.id, 'series'],
        ]);
        await waitForCondition(() => store.vodCategories().length === 1);
        await waitForCondition(() => store.vodStreams().length === 1);
        expect(
            dataSource.getContent.mock.calls.map(([playlistId, , type]) => [
                playlistId,
                type,
            ])
        ).toEqual([[PLAYLIST.id, 'movie']]);
    });
});

// 3B-REPRISE-APRES-SUPPR (Hugo, 3 Dec 2026 at 19:25: « quand j'importe ma
// save il remet mon compte mais je n'ai pas les vitrines »).
describe('XtreamStore lets a deleted account go', () => {
    afterEach(() => TestBed.resetTestingModule());

    function heldAccount() {
        TestBed.configureTestingModule({ providers: [ActionsSubject] });
        const dataSource = {
            getAllCategories: jest.fn().mockResolvedValue([]),
            getCategories: jest.fn().mockResolvedValue([]),
            clearSessionCache: jest.fn(),
        };
        const store = configureStore(
            { getVodInfo: jest.fn(), getVodStream: jest.fn() },
            dataSource
        );
        store.setPlaylistId(PLAYLIST.id);
        patchState(unprotected(store), { isContentInitialized: true });
        return { store, dataSource, actions: TestBed.inject(ActionsSubject) };
    }

    it('forgets the account it holds once its removal is committed, so the same id starts again', () => {
        const { store, dataSource, actions } = heldAccount();

        // Another account deleted, or another action: it keeps its own.
        actions.next(
            PlaylistActions.playlistRemovalCommitted({
                playlistId: 'playlist-a',
            })
        );
        actions.next(PlaylistActions.loadPlaylists());
        expect(store.playlistId()).toBe(PLAYLIST.id);
        expect(store.currentPlaylist()).toEqual(PLAYLIST);
        expect(store.isContentInitialized()).toBe(true);

        actions.next(
            PlaylistActions.playlistRemovalCommitted({
                playlistId: PLAYLIST.id,
            })
        );
        expect(store.playlistId()).toBeNull();
        expect(store.currentPlaylist()).toBeNull();
        expect(store.isContentInitialized()).toBe(false);
        expect(dataSource.clearSessionCache).toHaveBeenCalledWith(PLAYLIST.id);
    });

    // In the app the store and the actions end together, and the actions
    // then stop on their own; a store ended before them stops listening.
    it('listens no more once the store is gone, even before the app', () => {
        const { actions } = heldAccount();
        const child = createEnvironmentInjector(
            [XtreamStore],
            TestBed.inject(EnvironmentInjector)
        );
        const ended = child.get(XtreamStore);
        expect(ended).not.toBe(TestBed.inject(XtreamStore));
        ended.setPlaylistId(PLAYLIST.id);
        child.destroy();

        actions.next(
            PlaylistActions.playlistRemovalCommitted({
                playlistId: PLAYLIST.id,
            })
        );
        expect(ended.playlistId()).toBe(PLAYLIST.id);
        expect(TestBed.inject(XtreamStore).playlistId()).toBeNull();
    });
});

// DEFAUT-TEL-LISTE-DU-PC-JAMAIS-REPRISE-F3 (24 Dec 2026): the selection joins
// the store after the lists, which never saw the section on screen. Only the
// real store shows it: a test store of the lists alone was given one.
describe('XtreamStore knows the open page while its lists load', () => {
    const ROWS = {
        live: [{ stream_id: 1, name: 'Chaîne' }],
        movie: [{ stream_id: 2, name: 'Film' }],
        series: [{ series_id: 3, name: 'Série' }],
    };
    type Stream = keyof typeof ROWS;
    let error: jest.SpyInstance;

    beforeEach(() => {
        error = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
    });

    afterEach(() => {
        error.mockRestore();
        TestBed.resetTestingModule();
    });

    /** The provider out of reach; the PC has the lists in `onThePc`. */
    function phone(...had: Stream[]) {
        const onThePc = new Set<Stream>(had);
        TestBed.overrideProvider(XtreamPendingRestoreService, {
            useValue: {
                getOrThrow: () => null,
                getSnapshotOrThrow: () => null,
            },
        });
        TestBed.overrideProvider(DatabaseService, {
            useValue: {
                createOperationId: () => 'operation',
                supportsDbOperationCancellation: () => false,
            },
        });
        const xtreamApi = {
            getVodInfo: jest.fn(),
            getVodStream: jest.fn(),
            getAccountInfo: jest.fn().mockRejectedValue(new Error('down')),
        };
        const dataSource = {
            getAllCategories: jest.fn().mockResolvedValue([]),
            getCategories: jest.fn().mockResolvedValue([{ id: 1 }]),
            getCachedCategories: jest.fn().mockResolvedValue([{ id: 1 }]),
            hasCategories: jest.fn().mockResolvedValue(true),
            hasContent: jest.fn(async (_account: string, type: Stream) =>
                onThePc.has(type)
            ),
            getCachedContent: jest.fn(async (_account: string, type: Stream) =>
                onThePc.has(type) ? ROWS[type] : []
            ),
            getContent: jest.fn(
                async (_account: string, _login: unknown, type: Stream) =>
                    ROWS[type]
            ),
            forgetMissingLists: jest.fn(),
        };
        const store = configureStore(xtreamApi, dataSource);
        store.setPlaylistId(PLAYLIST.id);
        return { store, dataSource, onThePc };
    }

    it('a retry takes the list of the page open, another page its own once it comes', async () => {
        const { store, onThePc } = phone('live');
        store.setOpenScope('live');
        await store.retryContentInitialization();
        expect(store.liveStreams()).toEqual(ROWS.live);
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'idle',
            series: 'idle',
        });

        store.setOpenScope('vod');
        onThePc.add('movie');
        await store.retryContentInitialization();
        expect(store.vodStreams()).toEqual(ROWS.movie);
        expect(store.contentInitBlockReason()).toBeNull();
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'idle',
        });
    });

    it("Films open, Direct's list alone on the PC: the error stays, never an empty page", async () => {
        const { store } = phone('live');
        store.setOpenScope('vod');
        await store.retryContentInitialization();
        expect(store.contentInitBlockReason()).toBe('unavailable');
        expect(store.isContentInitialized()).toBe(false);
        expect(store.contentLoadStateByType().vod).not.toBe('ready');
    });

    it('the search shows what came, reads it once, and takes the list that comes later', async () => {
        const { store, dataSource, onThePc } = phone('live');
        store.setOpenScope('search');
        await store.retryContentInitialization();
        expect(store.liveStreams()).toEqual(ROWS.live);
        expect(store.isCachedContentScopeReady('search')).toBe(true);
        // Films has nothing to show: its page must look for its list.
        expect(store.isCachedContentScopeReady('vod')).toBe(false);
        dataSource.getCachedContent.mockClear();
        await store.hydrateCachedContent('search');
        expect(dataSource.getCachedContent).not.toHaveBeenCalled();

        // Left: what this account lacked says nothing of the next one.
        store.resetContent();
        await store.hydrateCachedContent('live');
        expect(store.isCachedContentScopeReady('search')).toBe(false);
        await store.hydrateCachedContent('search');
        expect(store.isCachedContentScopeReady('search')).toBe(true);

        onThePc.add('movie');
        await store.retryContentInitialization();
        expect(store.vodStreams()).toEqual(ROWS.movie);
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'idle',
        });
    });

    it('idea 111: an account imported again fills the page open first', async () => {
        const { store, dataSource } = phone();
        TestBed.inject(SourceActivityService).markCatalogEmptied(PLAYLIST.id);
        store.setOpenScope('series');
        await store.initializeContent();
        expect(
            dataSource.getContent.mock.calls.map(([, , type]) => type)
        ).toEqual(['series', 'live', 'movie']);
        expect(store.serialStreams()).toEqual(ROWS.series);
    });
});

describe('XtreamStore VOD details recovery', () => {
    afterEach(() => TestBed.resetTestingModule());

    it.each(['cancel', 'reset', 'playlist', 'newer'] as const)(
        'drops the provider result when %s takes ownership while detail helpers load',
        async (change) => {
            const info = createDeferred<{ info: [] }>();
            const resolveDetails = jest.spyOn(
                detailsHelpers,
                'resolveXtreamVodDetailsSelection'
            );
            const api = {
                getVodInfo: jest.fn((_credentials: unknown, id: string) =>
                    id === '42'
                        ? info.promise
                        : Promise.resolve({
                              info: [],
                              stream_id: 99,
                              container_extension: 'mp4',
                          })
                ),
                getVodStream: jest.fn().mockResolvedValue(null),
            };
            const store = configureStore(api);
            try {
                store.fetchVodDetailsWithMetadata({
                    categoryId: 7,
                    vodId: '42',
                });
                info.resolve({ info: [] });
                // Run the provider-response callback, leaving its dynamic import
                // continuation pending before applying the ownership change.
                await Promise.resolve();
                expect(resolveDetails).not.toHaveBeenCalled();
                if (change === 'cancel') store.cancelDetailsRequest();
                else if (change === 'reset') store.resetStore();
                else if (change === 'playlist') {
                    store.setCurrentPlaylist({
                        ...PLAYLIST,
                        id: 'synthetic-next-source',
                    });
                    store.setIsLoadingDetails(false);
                } else
                    store.fetchVodDetailsWithMetadata({
                        categoryId: 9,
                        vodId: '99',
                    });
                await waitForCondition(() => !store.isLoadingDetails());
                await new Promise((resolve) => setTimeout(resolve, 0));
                expect(api.getVodStream).not.toHaveBeenCalled();
                expect(store.detailsError()).toBeNull();
                if (change === 'newer') {
                    expect(store.selectedItem()?.stream_id).toBe(99);
                    expect(resolveDetails).toHaveBeenCalledTimes(1);
                } else {
                    expect(store.selectedItem()).toBeNull();
                    expect(resolveDetails).not.toHaveBeenCalled();
                }
            } finally {
                resolveDetails.mockRestore();
            }
        }
    );

    it('keeps provider details usable when optional TMDB enrichment rejects', async () => {
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        const failure = Promise.reject(
            new Error('optional helper unavailable')
        );
        void failure.catch(() => undefined);
        const enrich = jest
            .spyOn(tmdbHelpers, 'enrichVodSelectionWithTmdb')
            .mockReturnValueOnce(failure);
        const store = configureStore({
            getVodInfo: jest.fn().mockResolvedValue({ info: [] }),
            getVodStream: jest.fn().mockResolvedValue(null),
        });
        store.fetchVodDetailsWithMetadata({ categoryId: 7, vodId: '42' });
        await waitForCondition(() => !store.isLoadingDetails());
        expect(store.selectedItem()?.stream_id).toBe(42);
        expect(store.detailsError()).toBeNull();
        expect(warn).toHaveBeenCalledWith(
            '[XtreamStore]',
            'TMDB unavailable',
            expect.anything()
        );
        enrich.mockRestore();
        warn.mockRestore();
    });

    it('publishes sparse details before upgrading them from the catalog', async () => {
        const catalogItem = createDeferred<XtreamVodStream | null>();
        const xtreamApiService = {
            getVodInfo: jest.fn().mockResolvedValue({ info: [] }),
            getVodStream: jest.fn(() => catalogItem.promise),
        };
        const store = configureStore(xtreamApiService);
        store.fetchVodDetailsWithMetadata({
            categoryId: 7,
            vodId: '42',
        });

        await waitForCondition(
            () => xtreamApiService.getVodStream.mock.calls.length === 1
        );

        expect(store.selectedItem()).toEqual(
            expect.objectContaining({
                info: [],
                stream_id: 42,
                container_extension: null,
            })
        );
        expect(
            resolveXtreamVodPlaybackSource(
                store.selectedItem() as XtreamVodPlaybackItem | null
            )
        ).toBeNull();
        expect(store.isLoadingDetails()).toBe(false);

        const publishedSelection = store.selectedItem();
        if (!publishedSelection) {
            throw new Error('Expected the sparse selection to be published');
        }
        store.setSelectedItem({
            ...publishedSelection,
            info: { name: 'Enriched while recovery was pending' },
        });
        catalogItem.resolve({
            stream_id: 42,
            container_extension: 'mkv',
        } as XtreamVodStream);
        await waitForCondition(
            () =>
                resolveXtreamVodPlaybackSource(
                    store.selectedItem() as XtreamVodPlaybackItem | null
                )?.containerExtension === 'mkv'
        );

        expect(
            resolveXtreamVodPlaybackSource(
                store.selectedItem() as XtreamVodPlaybackItem | null
            )
        ).toEqual({
            streamId: 42,
            containerExtension: 'mkv',
        });
        expect(store.selectedItem()?.info).toEqual({
            name: 'Enriched while recovery was pending',
        });
    });

    it('drops a catalog upgrade after a newer detail request starts', async () => {
        const firstCatalogItem = createDeferred<XtreamVodStream | null>();
        const xtreamApiService = {
            getVodInfo: jest.fn((_credentials: unknown, vodId: string) =>
                Promise.resolve(
                    vodId === '42'
                        ? { info: [] }
                        : {
                              info: [],
                              stream_id: 99,
                              container_extension: 'mp4',
                          }
                )
            ),
            getVodStream: jest.fn(() => firstCatalogItem.promise),
        };
        const store = configureStore(xtreamApiService);

        store.fetchVodDetailsWithMetadata({
            categoryId: 7,
            vodId: '42',
        });
        await waitForCondition(
            () => xtreamApiService.getVodStream.mock.calls.length === 1
        );

        store.fetchVodDetailsWithMetadata({
            categoryId: 7,
            vodId: '99',
        });
        await waitForCondition(
            () =>
                resolveXtreamVodPlaybackSource(
                    store.selectedItem() as XtreamVodPlaybackItem | null
                )?.streamId === 99
        );

        firstCatalogItem.resolve({
            stream_id: 42,
            container_extension: 'mkv',
        } as XtreamVodStream);
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(
            resolveXtreamVodPlaybackSource(
                store.selectedItem() as XtreamVodPlaybackItem | null
            )
        ).toEqual({
            streamId: 99,
            containerExtension: 'mp4',
        });
    });

    it('keeps the fallback usable as a page when catalog recovery fails', async () => {
        const catalogItem = createDeferred<XtreamVodStream | null>();
        const xtreamApiService = {
            getVodInfo: jest.fn().mockResolvedValue({ info: [] }),
            getVodStream: jest.fn(() => catalogItem.promise),
        };
        const store = configureStore(xtreamApiService);

        store.fetchVodDetailsWithMetadata({
            categoryId: 7,
            vodId: '42',
        });
        await waitForCondition(
            () => xtreamApiService.getVodStream.mock.calls.length === 1
        );
        catalogItem.reject(new Error('Catalog unavailable'));
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(store.selectedItem()).toEqual(
            expect.objectContaining({
                info: [],
                stream_id: 42,
                container_extension: null,
            })
        );
        expect(store.detailsError()).toBeNull();
        expect(store.isLoadingDetails()).toBe(false);
    });

    it('clears the previous movie while a reused-route request is pending or fails', async () => {
        const nextDetails = createDeferred<never>();
        const xtreamApiService = {
            getVodInfo: jest.fn(() => nextDetails.promise),
            getVodStream: jest.fn(),
        };
        const store = configureStore(xtreamApiService);
        store.setSelectedItem({
            info: { name: 'Movie A' },
            stream_id: 42,
            xtream_id: 42,
        });

        store.fetchVodDetailsWithMetadata({
            categoryId: 7,
            vodId: '99',
        });

        expect(store.selectedItem()).toBeNull();

        nextDetails.reject(new Error('Movie B unavailable'));
        await waitForCondition(
            () => store.detailsError() === 'Movie B unavailable'
        );

        expect(store.selectedItem()).toBeNull();
        expect(store.isLoadingDetails()).toBe(false);
    });

    it('keeps the newer movie authoritative when an older base request resolves late', async () => {
        const firstDetails = createDeferred<{
            container_extension: string;
            info: { name: string };
            stream_id: number;
        }>();
        const xtreamApiService = {
            getVodInfo: jest.fn((_credentials: unknown, vodId: string) =>
                vodId === '42'
                    ? firstDetails.promise
                    : Promise.resolve({
                          info: { name: 'Movie B' },
                          stream_id: 99,
                          container_extension: 'mp4',
                      })
            ),
            getVodStream: jest.fn(),
        };
        const store = configureStore(xtreamApiService);

        store.fetchVodDetailsWithMetadata({
            categoryId: 7,
            vodId: '42',
        });
        store.fetchVodDetailsWithMetadata({
            categoryId: 7,
            vodId: '99',
        });
        await waitForCondition(
            () =>
                resolveXtreamVodPlaybackSource(
                    store.selectedItem() as XtreamVodPlaybackItem | null
                )?.streamId === 99
        );

        firstDetails.resolve({
            info: { name: 'Movie A' },
            stream_id: 42,
            container_extension: 'mkv',
        });
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(
            resolveXtreamVodPlaybackSource(
                store.selectedItem() as XtreamVodPlaybackItem | null
            )
        ).toEqual({
            streamId: 99,
            containerExtension: 'mp4',
        });
        expect(store.detailsError()).toBeNull();
        expect(store.isLoadingDetails()).toBe(false);
    });

    it('publishes series details without provider stand-ins', async () => {
        const xtreamApiService = {
            getSeriesInfo: jest.fn().mockResolvedValue({
                info: {
                    name: 'Placeholder Series',
                    plot: 'N/A',
                    rating: '0',
                    releaseDate: 'N/A',
                },
                seasons: [],
                episodes: {},
            }),
            getVodInfo: jest.fn(),
            getVodStream: jest.fn(),
        };
        const store = configureStore(xtreamApiService);

        store.fetchSerialDetailsWithMetadata({
            categoryId: 7,
            serialId: '99',
        });
        await waitForCondition(() => store.selectedItem() !== null);

        expect(
            (store.selectedItem() as { info: Record<string, unknown> }).info
        ).toEqual({
            name: 'Placeholder Series',
            plot: '',
            rating: '',
            releaseDate: '',
        });
    });

    it('clears the previous series while a reused-route request is pending or fails', async () => {
        const nextDetails = createDeferred<never>();
        const xtreamApiService = {
            getSeriesInfo: jest.fn(() => nextDetails.promise),
            getVodInfo: jest.fn(),
            getVodStream: jest.fn(),
        };
        const store = configureStore(xtreamApiService);
        store.setSelectedItem({
            info: { name: 'Series A' },
            series_id: 42,
        });

        store.fetchSerialDetailsWithMetadata({
            categoryId: 7,
            serialId: '99',
        });

        expect(store.selectedItem()).toBeNull();

        nextDetails.reject(new Error('Series B unavailable'));
        await waitForCondition(
            () => store.detailsError() === 'Series B unavailable'
        );

        expect(store.selectedItem()).toBeNull();
        expect(store.isLoadingDetails()).toBe(false);
    });
});

// C141 a (Hugo, 25 Nov 2026 at 15:52): a sheet opened again draws at once
// from the provider's last answer, then asks again in silence and changes
// only if the answer did.
describe('XtreamStore kept detail answers', () => {
    afterEach(() => TestBed.resetTestingModule());

    const seriesAnswer = (name: string) => ({
        info: { name, plot: 'A plot.' },
        seasons: [],
        episodes: { '1': [{ id: '501', title: 'Pilot' }] },
    });
    const settle = async () => {
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
    };
    const shownName = (store: ReturnType<typeof configureStore>) =>
        (store.selectedItem()?.info as { name?: string } | undefined)?.name;

    async function openSeries(
        store: ReturnType<typeof configureStore>,
        serialId: string
    ): Promise<void> {
        store.fetchSerialDetailsWithMetadata({ categoryId: 7, serialId });
        await waitForCondition(() => !store.isLoadingDetails());
    }

    it('draws a series opened again at once, then asks the provider in silence', async () => {
        const second = createDeferred<ReturnType<typeof seriesAnswer>>();
        const xtreamApiService = {
            getSeriesInfo: jest
                .fn()
                .mockResolvedValueOnce(seriesAnswer('Series A'))
                .mockReturnValueOnce(second.promise),
            getVodInfo: jest.fn(),
            getVodStream: jest.fn(),
        };
        const store = configureStore(xtreamApiService);
        await openSeries(store, '42');
        store.setSelectedItem(null);

        store.fetchSerialDetailsWithMetadata({ categoryId: 7, serialId: '42' });

        expect(store.isLoadingDetails()).toBe(false);
        expect(store.selectedItem()).toEqual(
            expect.objectContaining({
                info: expect.objectContaining({ name: 'Series A' }),
                series_id: '42',
            })
        );
        expect(xtreamApiService.getSeriesInfo).toHaveBeenCalledTimes(2);

        const drawn = store.selectedItem();
        second.resolve(seriesAnswer('Series A'));
        await settle();
        // The same answer: the sheet is left alone.
        expect(store.selectedItem()).toBe(drawn);
    });

    // C145 d1 (Hugo, 25 Nov 2026 at 21:00): a fresher answer than the kept
    // one on screen waits for the next opening — nothing moves under the
    // eyes — but what must not wait is applied at once.
    it('keeps a fresher series head for the next opening, the sheet left alone', async () => {
        const second = createDeferred<ReturnType<typeof seriesAnswer>>();
        const xtreamApiService = {
            getSeriesInfo: jest
                .fn()
                .mockResolvedValueOnce(seriesAnswer('Series A'))
                .mockReturnValueOnce(second.promise)
                .mockReturnValueOnce(new Promise(() => undefined)),
            getVodInfo: jest.fn(),
            getVodStream: jest.fn(),
        };
        const store = configureStore(xtreamApiService);
        await openSeries(store, '42');

        store.fetchSerialDetailsWithMetadata({ categoryId: 7, serialId: '42' });
        const drawn = store.selectedItem();
        expect(shownName(store)).toBe('Series A');
        second.resolve(seriesAnswer('Series A, renamed'));
        await settle();
        await settle();
        expect(store.selectedItem()).toBe(drawn);

        // The fresher answer is the one kept, drawn at the next opening.
        store.fetchSerialDetailsWithMetadata({ categoryId: 7, serialId: '42' });
        expect(shownName(store)).toBe('Series A, renamed');
    });

    it('lists at once an episode out since the series was kept, its head unchanged', async () => {
        const second = createDeferred<ReturnType<typeof seriesAnswer>>();
        const xtreamApiService = {
            getSeriesInfo: jest
                .fn()
                .mockResolvedValueOnce(seriesAnswer('Series A'))
                .mockReturnValueOnce(second.promise),
            getVodInfo: jest.fn(),
            getVodStream: jest.fn(),
        };
        const store = configureStore(xtreamApiService);
        await openSeries(store, '42');

        store.fetchSerialDetailsWithMetadata({ categoryId: 7, serialId: '42' });
        second.resolve({
            ...seriesAnswer('Series A, renamed'),
            episodes: {
                '1': [
                    { id: '501', title: 'Pilot' },
                    { id: '502', title: 'Out today' },
                ],
            },
        });
        const episodes = () =>
            (
                store.selectedItem() as unknown as {
                    episodes: Record<string, { title: string }[]>;
                }
            ).episodes['1'].map((episode) => episode.title);
        await waitForCondition(() => episodes().length === 2);

        expect(episodes()).toEqual(['Pilot', 'Out today']);
        expect(shownName(store)).toBe('Series A');
        expect(store.selectedItem()).toEqual(
            expect.objectContaining({ series_id: '42' })
        );
    });

    it('keeps the kept sheet when the silent refresh fails', async () => {
        const error = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        const xtreamApiService = {
            getSeriesInfo: jest
                .fn()
                .mockResolvedValueOnce(seriesAnswer('Series A'))
                .mockRejectedValueOnce(new Error('Provider down')),
            getVodInfo: jest.fn(),
            getVodStream: jest.fn(),
        };
        const store = configureStore(xtreamApiService);
        await openSeries(store, '42');

        store.fetchSerialDetailsWithMetadata({ categoryId: 7, serialId: '42' });
        await settle();

        expect(store.detailsError()).toBeNull();
        expect(store.isLoadingDetails()).toBe(false);
        expect(shownName(store)).toBe('Series A');
        error.mockRestore();
        warn.mockRestore();
    });

    it('never lends one playlist the answer kept for another', async () => {
        const later = createDeferred<ReturnType<typeof seriesAnswer>>();
        const xtreamApiService = {
            getSeriesInfo: jest
                .fn()
                .mockResolvedValueOnce(seriesAnswer('Series A'))
                .mockReturnValueOnce(later.promise),
            getVodInfo: jest.fn(),
            getVodStream: jest.fn(),
        };
        const store = configureStore(xtreamApiService);
        await openSeries(store, '42');

        store.setCurrentPlaylist({ ...PLAYLIST, id: 'playlist-c' });
        store.fetchSerialDetailsWithMetadata({ categoryId: 7, serialId: '42' });

        expect(store.selectedItem()).toBeNull();
        expect(store.isLoadingDetails()).toBe(true);
        later.resolve(seriesAnswer('Series C'));
        await waitForCondition(() => !store.isLoadingDetails());
        expect(shownName(store)).toBe('Series C');
    });

    it('keeps the answer itself, not what was changed in the sheet later', async () => {
        const xtreamApiService = {
            getSeriesInfo: jest
                .fn()
                .mockResolvedValueOnce(seriesAnswer('Series A'))
                .mockReturnValueOnce(new Promise(() => undefined)),
            getVodInfo: jest.fn(),
            getVodStream: jest.fn(),
        };
        const store = configureStore(xtreamApiService);
        await openSeries(store, '42');
        const sheet = store.selectedItem() as unknown as {
            info: Record<string, unknown>;
            episodes: Record<string, { title: string }[]>;
        };
        sheet.info['name'] = 'Changed in place';
        sheet.episodes['1'][0].title = 'Changed in place';
        store.setSelectedItem({
            ...sheet,
            info: { ...sheet.info, plot: 'Merged later' },
        } as never);

        store.fetchSerialDetailsWithMetadata({ categoryId: 7, serialId: '42' });

        const reopened = store.selectedItem() as unknown as typeof sheet;
        expect(reopened.info).toEqual(
            expect.objectContaining({ name: 'Series A', plot: 'A plot.' })
        );
        expect(reopened.episodes['1'][0].title).toBe('Pilot');
    });

    it('draws a film opened again from its kept answer, and keeps a fresher one for the next opening', async () => {
        const second = createDeferred<unknown>();
        const filmAnswer = {
            info: { name: 'Film A', plot: 'A film.' },
            stream_id: 42,
            container_extension: 'mkv',
        };
        const xtreamApiService = {
            getVodInfo: jest
                .fn()
                .mockResolvedValueOnce(filmAnswer)
                .mockReturnValueOnce(second.promise)
                .mockReturnValueOnce(new Promise(() => undefined)),
            getVodStream: jest.fn(),
        };
        const store = configureStore(xtreamApiService);
        store.fetchVodDetailsWithMetadata({ categoryId: 7, vodId: '42' });
        await waitForCondition(() => shownName(store) === 'Film A');
        await waitForCondition(() => !store.isLoadingDetails());
        store.setSelectedItem(null);

        store.fetchVodDetailsWithMetadata({ categoryId: 7, vodId: '42' });

        expect(store.isLoadingDetails()).toBe(false);
        await waitForCondition(() => shownName(store) === 'Film A');
        expect(xtreamApiService.getVodInfo).toHaveBeenCalledTimes(2);
        const drawn = store.selectedItem();

        second.resolve({
            ...filmAnswer,
            info: { ...filmAnswer.info, name: 'Film A, renamed' },
        });
        await settle();
        await settle();
        expect(store.selectedItem()).toBe(drawn);
        expect(store.detailsError()).toBeNull();
        expect(store.isLoadingDetails()).toBe(false);

        store.setSelectedItem(null);
        store.fetchVodDetailsWithMetadata({ categoryId: 7, vodId: '42' });
        expect(shownName(store)).toBe('Film A, renamed');
    });

    it('gives « Lire » the playback source of a fresher answer, the sheet unchanged', async () => {
        const second = createDeferred<unknown>();
        const filmAnswer = {
            info: { name: 'Film A', plot: 'A film.' },
            movie_data: {
                stream_id: 42,
                name: 'Film A',
                container_extension: 'mkv',
            },
        };
        const xtreamApiService = {
            getVodInfo: jest
                .fn()
                .mockResolvedValueOnce(filmAnswer)
                .mockReturnValueOnce(second.promise),
            getVodStream: jest.fn(),
        };
        const store = configureStore(xtreamApiService);
        store.fetchVodDetailsWithMetadata({ categoryId: 7, vodId: '42' });
        await waitForCondition(() => shownName(store) === 'Film A');
        await waitForCondition(() => !store.isLoadingDetails());
        store.setSelectedItem(null);
        store.fetchVodDetailsWithMetadata({ categoryId: 7, vodId: '42' });
        await waitForCondition(() => shownName(store) === 'Film A');

        second.resolve({
            info: { name: 'Film A, renamed', plot: 'Another plot.' },
            movie_data: {
                stream_id: 42,
                name: 'Film A',
                container_extension: 'mp4',
            },
        });
        const format = () =>
            (
                store.selectedItem() as unknown as {
                    movie_data: { container_extension: string };
                }
            ).movie_data.container_extension;
        await waitForCondition(() => format() === 'mp4');

        expect(
            resolveXtreamVodPlaybackSource(store.selectedItem() as never)
        ).toEqual({ streamId: 42, containerExtension: 'mp4' });
        expect(shownName(store)).toBe('Film A');
        expect(
            (store.selectedItem()?.info as { plot?: string } | undefined)?.plot
        ).toBe('A film.');
    });

    // C145 d1 bis (Hugo, 25 Nov 2026 at 21:00): a sheet opened again is
    // drawn merged with TMDB in the same task — in the 21:05 build, poster,
    // rating and overview still changed 40-60 ms after it showed.
    const tmdbOn = () => ({
        isEnabled: jest.fn(() => true),
        language: jest.fn(() => 'fr-FR'),
        getMatches: jest.fn(async () => new TmdbMatchService()),
        enrichMovie: jest
            .fn()
            .mockResolvedValue({ id: 603, overview: 'TMDB plot' }),
        enrichTv: jest
            .fn()
            .mockResolvedValue({ id: 70523, overview: 'TMDB plot' }),
        getSeason: jest.fn().mockResolvedValue(null),
    });
    const shownPlot = (store: ReturnType<typeof configureStore>) =>
        (store.selectedItem()?.info as { plot?: string } | undefined)?.plot;

    it('draws a series opened again merged with TMDB at once, then moves nothing', async () => {
        const second = createDeferred<ReturnType<typeof seriesAnswer>>();
        const xtreamApiService = {
            getSeriesInfo: jest
                .fn()
                .mockResolvedValueOnce(seriesAnswer('Series A'))
                .mockReturnValueOnce(second.promise),
            getVodInfo: jest.fn(),
            getVodStream: jest.fn(),
        };
        const tmdb = tmdbOn();
        const store = configureStore(xtreamApiService, undefined, tmdb);
        await openSeries(store, '42');
        await waitForCondition(() => shownPlot(store) === 'TMDB plot');
        store.setSelectedItem(null);

        store.fetchSerialDetailsWithMetadata({ categoryId: 7, serialId: '42' });
        expect(shownPlot(store)).toBe('TMDB plot');
        expect(shownName(store)).toBe('Series A');
        const drawn = store.selectedItem();

        await waitForCondition(() => tmdb.enrichTv.mock.calls.length === 2);
        await settle();
        await settle();
        second.resolve(seriesAnswer('Series A'));
        await settle();
        await settle();
        expect(store.selectedItem()).toBe(drawn);
    });

    it('draws a film opened again merged with TMDB at once, then moves nothing', async () => {
        const second = createDeferred<unknown>();
        const filmAnswer = {
            info: { name: 'Film A', plot: 'A film.' },
            stream_id: 42,
            container_extension: 'mkv',
        };
        const xtreamApiService = {
            getVodInfo: jest
                .fn()
                .mockResolvedValueOnce(filmAnswer)
                .mockReturnValueOnce(second.promise),
            getVodStream: jest.fn(),
        };
        const tmdb = tmdbOn();
        const store = configureStore(xtreamApiService, undefined, tmdb);
        store.fetchVodDetailsWithMetadata({ categoryId: 7, vodId: '42' });
        await waitForCondition(() => shownPlot(store) === 'TMDB plot');
        await waitForCondition(() => !store.isLoadingDetails());
        store.setSelectedItem(null);

        store.fetchVodDetailsWithMetadata({ categoryId: 7, vodId: '42' });
        expect(shownPlot(store)).toBe('TMDB plot');
        expect(shownName(store)).toBe('Film A');
        const drawn = store.selectedItem();

        await waitForCondition(() => tmdb.enrichMovie.mock.calls.length === 2);
        await settle();
        await settle();
        second.resolve(filmAnswer);
        await settle();
        await settle();
        expect(store.selectedItem()).toBe(drawn);
    });

    it('draws the fresher sheet a provider sent since without the merge of the old one', async () => {
        const xtreamApiService = {
            getSeriesInfo: jest
                .fn()
                .mockResolvedValueOnce(seriesAnswer('Series A'))
                .mockResolvedValueOnce(seriesAnswer('Series A, renamed'))
                .mockReturnValueOnce(new Promise(() => undefined)),
            getVodInfo: jest.fn(),
            getVodStream: jest.fn(),
        };
        const store = configureStore(xtreamApiService, undefined, tmdbOn());
        await openSeries(store, '42');
        await waitForCondition(() => shownPlot(store) === 'TMDB plot');
        store.fetchSerialDetailsWithMetadata({ categoryId: 7, serialId: '42' });
        await settle();
        await settle();
        store.setSelectedItem(null);

        store.fetchSerialDetailsWithMetadata({ categoryId: 7, serialId: '42' });
        expect(shownName(store)).toBe('Series A, renamed');
        expect(shownPlot(store)).toBe('A plot.');
    });

    // C139 a (Hugo, 25 Nov 2026 at 15:52): « Réessayer » on a film whose
    // provider sent no detail asks again with the sheet left as it is.
    const emptyFilm = {
        info: [],
        movie_data: {
            stream_id: 42,
            name: 'Film A',
            container_extension: 'mkv',
        },
    };

    it('retries a film without detail in place, then fills it when the detail comes', async () => {
        const again = createDeferred<unknown>();
        const later = createDeferred<unknown>();
        const xtreamApiService = {
            getVodInfo: jest
                .fn()
                .mockResolvedValueOnce(emptyFilm)
                .mockReturnValueOnce(again.promise)
                .mockReturnValueOnce(later.promise),
            getVodStream: jest.fn().mockResolvedValue(null),
        };
        const store = configureStore(xtreamApiService);
        store.fetchVodDetailsWithMetadata({ categoryId: 7, vodId: '42' });
        await waitForCondition(() => store.selectedItem() !== null);
        await waitForCondition(() => !store.isLoadingDetails());
        const drawn = store.selectedItem();

        let settled = false;
        void store
            .fetchVodDetailsWithMetadata({
                categoryId: 7,
                vodId: '42',
                refresh: true,
            })
            .then(() => (settled = true));
        // Neither redrawn, nor cleared, nor waiting: the sheet stays.
        expect(store.selectedItem()).toBe(drawn);
        expect(store.isLoadingDetails()).toBe(false);
        expect(xtreamApiService.getVodInfo).toHaveBeenCalledTimes(2);

        // Still nothing: the line stays, the button comes back.
        again.resolve(emptyFilm);
        await waitForCondition(() => settled);
        expect(store.selectedItem()).toBe(drawn);

        settled = false;
        void store
            .fetchVodDetailsWithMetadata({
                categoryId: 7,
                vodId: '42',
                refresh: true,
            })
            .then(() => (settled = true));
        later.resolve({
            ...emptyFilm,
            info: { name: 'Film A', plot: 'A film.' },
        });
        await waitForCondition(() => settled);
        expect(shownName(store)).toBe('Film A');
        expect(store.detailsError()).toBeNull();
        expect(store.isLoadingDetails()).toBe(false);
    });

    it('keeps the sheet as it is when a retry fails', async () => {
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        const xtreamApiService = {
            getVodInfo: jest
                .fn()
                .mockResolvedValueOnce(emptyFilm)
                .mockRejectedValueOnce(new Error('Provider down')),
            getVodStream: jest.fn().mockResolvedValue(null),
        };
        const store = configureStore(xtreamApiService);
        store.fetchVodDetailsWithMetadata({ categoryId: 7, vodId: '42' });
        await waitForCondition(() => store.selectedItem() !== null);
        await waitForCondition(() => !store.isLoadingDetails());
        const drawn = store.selectedItem();

        await store.fetchVodDetailsWithMetadata({
            categoryId: 7,
            vodId: '42',
            refresh: true,
        });

        expect(store.selectedItem()).toBe(drawn);
        expect(store.detailsError()).toBeNull();
        expect(store.isLoadingDetails()).toBe(false);
        warn.mockRestore();
    });
});
