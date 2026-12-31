import { DestroyRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { NavigationEnd, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { NEVER, Observable, of } from 'rxjs';
import {
    PlaylistRefreshActionService,
    type XtreamRefreshPreparationState,
} from '@iptvnator/playlist/shared/ui';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    LiveLayoutSidebarStateService,
    WorkspaceHeaderContextService,
} from '@iptvnator/portal/shared/util';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    DownloadsService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    WorkspaceStartupPreferencesService,
    WORKSPACE_SHELL_ACTIONS,
} from '@iptvnator/workspace/shell/util';
import { PhonePrepareService } from '../../workspace-sources/phone-prepare.service';
import { AURORA_LOADING_SCREEN_DELAY_MS } from './helpers/aurora-loading-screen';
import { WorkspaceShellFacade } from './workspace-shell.facade';
import { WorkspaceShellXtreamImportService } from './workspace-shell-xtream-import.service';
import { WorkspaceShellHeaderService } from './workspace-shell-header.service';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellSearchSyncService } from './workspace-shell-search-sync.service';
import { WorkspaceShellSearchService } from './workspace-shell-search.service';

class MockXtreamStore {
    readonly recentItems = signal<unknown[]>([]);
    readonly searchTerm = signal('');
    readonly categorySearchTerm = signal('');
    readonly isImporting = signal(false);
    readonly isFirstImport = signal(false);
    readonly currentPlaylist = signal(null);
    readonly isCancellingImport = signal(false);
    readonly contentInitBlockReason = signal(null);
    readonly activeImportSessionId = signal<string | null>(null);
    readonly currentImportPhase = signal<string | null>(null);
    readonly activeImportContentType = signal<'live' | 'vod' | 'series' | null>(
        null
    );
    readonly activeImportCurrentCount = signal(0);
    readonly activeImportTotalCount = signal(0);
    // The real store starts with every type idle: the shown page waits,
    // so the loading screen may still cover it.
    readonly contentLoadStateByType = signal({
        live: 'idle',
        vod: 'idle',
        series: 'idle',
    });
    readonly vodStreams = signal<unknown[]>([{ id: 1 }]);
    readonly liveStreams = signal<unknown[]>([{ id: 2 }]);
    readonly serialStreams = signal<unknown[]>([{ id: 3 }]);

    setSearchTerm = jest.fn((term: string) => this.searchTerm.set(term));
    searchAhead = jest.fn();
    setCategorySearchTerm = jest.fn((term: string) =>
        this.categorySearchTerm.set(term)
    );
    clearRecentItems = jest.fn();
}

class MockStalkerStore {
    readonly searchPhrase = signal('');
    readonly itvFullListActive = signal(false);

    setSearchPhrase = jest.fn((term: string) => this.searchPhrase.set(term));
}

function createParseUrl(url: string): { queryParams: Record<string, unknown> } {
    const parsed = new URL(url, 'http://localhost');
    const queryParams: Record<string, unknown> = {};

    parsed.searchParams.forEach((value, key) => {
        const currentValue = queryParams[key];
        if (currentValue === undefined) {
            queryParams[key] = value;
            return;
        }

        if (Array.isArray(currentValue)) {
            currentValue.push(value);
            return;
        }

        queryParams[key] = [currentValue, value];
    });

    return { queryParams };
}

describe('WorkspaceShellFacade', () => {
    type PlaylistSignalMeta = PlaylistMeta & {
        serverUrl?: string;
        macAddress?: string;
    };
    const createPlaylistMeta = (_id: string, title: string): PlaylistMeta => ({
        _id,
        title,
        count: 0,
        importDate: '2026-01-01T00:00:00.000Z',
        autoRefresh: false,
    });

    let facade: WorkspaceShellFacade;
    let searchSync: WorkspaceShellSearchSyncService;
    // Mirrors Navigation.trigger: 'imperative' is the app navigating,
    // 'popstate' is the user moving through browser history. Mutable so a
    // test can exercise the history-authoritative branch of the search sync.
    let navigationTrigger: 'imperative' | 'popstate';
    let router: {
        url: string;
        events: Observable<NavigationEnd>;
        navigate: jest.Mock;
        navigateByUrl: jest.Mock;
        parseUrl: jest.Mock;
        createUrlTree: jest.Mock;
        isActive: jest.Mock;
        currentNavigation: () => null;
        lastSuccessfulNavigation: () => { trigger: string };
    };
    let workspaceActions: {
        openAddPlaylistDialog: jest.Mock;
    };
    let storeDispatch: jest.Mock;
    let activePlaylistSignal: ReturnType<
        typeof signal<PlaylistSignalMeta | null>
    >;
    let playlistsSignal: ReturnType<typeof signal<PlaylistSignalMeta[]>>;
    let downloadsActiveCountSignal: ReturnType<typeof signal<number>>;
    let refreshPreparationSignal: ReturnType<
        typeof signal<XtreamRefreshPreparationState | null>
    >;
    let stalkerStore: MockStalkerStore;
    let showDashboardSignal: ReturnType<typeof signal<boolean>>;
    let startupPreferences: {
        getFirstAvailableWorkspacePath: jest.Mock;
        persistLastRestorablePath: jest.Mock;
        showDashboard: jest.Mock;
    };
    let runtime: {
        isElectron: boolean;
        supportsDownloads: boolean;
    };

    beforeEach(() => {
        navigationTrigger = 'imperative';
        showDashboardSignal = signal(true);
        runtime = {
            isElectron: true,
            supportsDownloads: true,
        };

        activePlaylistSignal = signal<PlaylistSignalMeta | null>({
            ...createPlaylistMeta('pl-1', 'Playlist A'),
            serverUrl: 'http://example.com',
            recentlyViewed: [
                {
                    source: 'm3u',
                    id: 'recent-1',
                    url: 'https://example.com/recent-1.m3u8',
                    title: 'Recent 1',
                    category_id: 'live',
                    added_at: '2026-01-01T00:00:00.000Z',
                },
            ],
        });
        playlistsSignal = signal<PlaylistSignalMeta[]>([
            {
                ...createPlaylistMeta('pl-1', 'Playlist A'),
                serverUrl: 'http://example.com',
            },
            {
                ...createPlaylistMeta('pl-2', 'Playlist B'),
                macAddress: '00:11:22:33',
            },
        ]);
        downloadsActiveCountSignal = signal(0);
        refreshPreparationSignal = signal<XtreamRefreshPreparationState | null>(
            null
        );

        router = {
            url: '/workspace/xtreams/pl-1/vod',
            events: of(
                new NavigationEnd(
                    1,
                    '/workspace/xtreams/pl-1/vod',
                    '/workspace/xtreams/pl-1/vod'
                )
            ),
            navigate: jest.fn().mockResolvedValue(true),
            navigateByUrl: jest.fn().mockResolvedValue(true),
            parseUrl: jest.fn((url: string) => createParseUrl(url)),
            createUrlTree: jest.fn(),
            isActive: jest.fn(),
            currentNavigation: () => null,
            lastSuccessfulNavigation: () => ({
                trigger: navigationTrigger,
                extras: {},
            }),
        };
        workspaceActions = {
            openAddPlaylistDialog: jest.fn(),
        };
        startupPreferences = {
            getFirstAvailableWorkspacePath: jest.fn((showDashboard: boolean) =>
                showDashboard ? '/workspace/dashboard' : '/workspace/sources'
            ),
            persistLastRestorablePath: jest.fn(),
            showDashboard: jest.fn(() => showDashboardSignal()),
        };
        storeDispatch = jest.fn();
        stalkerStore = new MockStalkerStore();

        const selectSignal = jest.fn().mockReturnValue(playlistsSignal);

        TestBed.configureTestingModule({
            providers: [
                WorkspaceShellFacade,
                WorkspaceShellRouteStateService,
                WorkspaceShellSearchSyncService,
                WorkspaceShellSearchService,
                WorkspaceShellHeaderService,
                WorkspaceShellXtreamImportService,
                {
                    provide: Router,
                    useValue: router,
                },
                {
                    provide: Store,
                    useValue: {
                        selectSignal,
                        dispatch: storeDispatch,
                    },
                },
                {
                    provide: XtreamStore,
                    useClass: MockXtreamStore,
                },
                {
                    provide: StalkerStore,
                    useValue: stalkerStore,
                },
                {
                    provide: PlaylistContextFacade,
                    useValue: {
                        activePlaylist: activePlaylistSignal,
                    },
                },
                {
                    provide: PlaylistRefreshActionService,
                    useValue: {
                        canRefresh: jest.fn(() => true),
                        isBlocked: jest.fn(() => false),
                        isRefreshing: signal(false),
                        isWorking: signal(false),
                        refreshPreparation:
                            refreshPreparationSignal.asReadonly(),
                        refresh: jest.fn(),
                    },
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: runtime,
                },
                {
                    provide: DownloadsService,
                    useValue: {
                        activeCount: downloadsActiveCountSignal,
                    },
                },
                {
                    provide: MatDialog,
                    useValue: {
                        openDialogs: [],
                        open: jest.fn().mockReturnValue({
                            afterClosed: () => of(undefined),
                        }),
                    },
                },
                {
                    provide: WORKSPACE_SHELL_ACTIONS,
                    useValue: workspaceActions,
                },
                {
                    provide: WorkspaceStartupPreferencesService,
                    useValue: startupPreferences,
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: NEVER,
                        onTranslationChange: NEVER,
                        onDefaultLangChange: NEVER,
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
            ],
        });

        facade = TestBed.inject(WorkspaceShellFacade);
        searchSync = TestBed.inject(WorkspaceShellSearchSyncService);
    });

    it('derives desktop shell flags from runtime capabilities', () => {
        expect(facade.isElectron).toBe(true);

        runtime.isElectron = false;

        expect(facade.isElectron).toBe(false);
    });

    // T7a F4: Films' toolbar "Refresh" reads "Maj…", spinning, while it runs.
    it('says while a playlist refresh runs', () => {
        const refresh = TestBed.inject(
            PlaylistRefreshActionService
        ) as unknown as {
            isRefreshing: ReturnType<typeof signal<boolean>>;
        };
        expect(facade.isRefreshingPlaylist()).toBe(false);
        refresh.isRefreshing.set(true);
        expect(facade.isRefreshingPlaylist()).toBe(true);
        refresh.isRefreshing.set(false);
    });

    // Hugo, 28 Dec 2026 at 15:28, #3070: « remet rafraichir dans le tel serie
    // et films stp ». Without a PC, it is « Préparer » of « Comptes » (4.15).
    it('in the phone app, asks the provider itself, once, and says it runs', () => {
        const phone = globalThis as { AuroraPhone?: unknown };
        phone.AuroraPhone = { tell: jest.fn() };
        try {
            const pc = TestBed.inject(
                PlaylistRefreshActionService
            ) as unknown as Record<
                'canRefresh' | 'isBlocked' | 'refresh',
                jest.Mock
            >;
            // A phone has not the PC's database.
            pc.canRefresh.mockReturnValue(false);
            const blocked = signal(false);
            pc.isBlocked.mockImplementation(() => blocked());
            const preparing = signal(false);
            const phonePrepare = TestBed.inject(PhonePrepareService);
            jest.spyOn(phonePrepare, 'isPreparing').mockImplementation(
                (id) => id === 'pl-1' && preparing()
            );
            const prepare = jest
                .spyOn(phonePrepare, 'prepare')
                .mockImplementation(async () => preparing.set(true));

            expect(facade.canRefreshPlaylist()).toBe(true);
            expect(facade.isRefreshingPlaylist()).toBe(false);
            facade.refreshCurrentPlaylist();
            facade.refreshCurrentPlaylist();
            expect(prepare.mock.calls).toEqual([[activePlaylistSignal()]]);
            expect(facade.isRefreshingPlaylist()).toBe(true);
            expect(facade.canRefreshPlaylist()).toBe(false);
            preparing.set(false);
            expect(facade.isRefreshingPlaylist()).toBe(false);
            expect(facade.canRefreshPlaylist()).toBe(true);

            // The account is being deleted, or taken over.
            blocked.set(true);
            expect(facade.canRefreshPlaylist()).toBe(false);
            expect(pc.refresh).not.toHaveBeenCalled();
            blocked.set(false);

            // One sign, never two (Hugo, 30 Dec 2026 at 15:09: « soit l'un
            // soit l'autre »). His account at work has its ring: nothing to
            // press meanwhile. « Rafraîchir » turning, no ring beside it.
            jest.useFakeTimers();
            refreshPreparationSignal.set({
                playlistId: 'pl-1',
                operationId: 'xtream-refresh-op',
                phase: 'collecting-user-data',
            });
            TestBed.tick();
            jest.advanceTimersByTime(AURORA_LOADING_SCREEN_DELAY_MS);
            TestBed.tick();
            expect(facade.workRing()).not.toBeNull();
            expect(facade.canRefreshPlaylist()).toBe(false);
            preparing.set(true);
            expect(facade.workRing()).toBeNull();
            preparing.set(false);
            expect(facade.workRing()).not.toBeNull();
            refreshPreparationSignal.set(null);

            // A list by its address keeps the way it had.
            const m3u = createPlaylistMeta('pl-3', 'Playlist C');
            pc.canRefresh.mockReturnValue(true);
            activePlaylistSignal.set(m3u);
            facade.refreshCurrentPlaylist();
            expect(pc.refresh.mock.calls).toEqual([[m3u]]);
            expect(prepare).toHaveBeenCalledTimes(1);
        } finally {
            jest.useRealTimers();
            delete phone.AuroraPhone;
        }
    });

    it('exposes the global active download count when supported', () => {
        downloadsActiveCountSignal.set(3);

        expect(facade.activeDownloadsCount()).toBe(3);
    });

    it('hides the active download count when downloads are unsupported', () => {
        runtime.supportsDownloads = false;
        downloadsActiveCountSignal.set(3);

        expect(facade.activeDownloadsCount()).toBe(0);
    });

    it('routes dashboard search Enter into the active Xtream playlist search', () => {
        const xtreamStore = TestBed.inject(
            XtreamStore
        ) as unknown as MockXtreamStore;

        facade.currentUrl.set('/workspace/dashboard');
        router.navigate.mockClear();

        jest.useFakeTimers();
        try {
            // Home has no account's page open: the one Enter would open.
            facade.onSearchInput('Matrix');
            jest.advanceTimersByTime(150);
        } finally {
            jest.useRealTimers();
        }
        expect(xtreamStore.searchAhead.mock.calls).toEqual([
            ['pl-1', 'Matrix'],
        ]);

        facade.onSearchEnter('Matrix');

        expect(xtreamStore.setSearchTerm).toHaveBeenCalledWith('Matrix');
        expect(router.navigate).toHaveBeenCalledWith(
            ['/workspace', 'xtreams', 'pl-1', 'search'],
            {
                queryParams: { q: 'Matrix' },
            }
        );
    });

    it('uses a loading label for remote Xtream fetch phases', () => {
        const xtreamStore = TestBed.inject(
            XtreamStore
        ) as unknown as MockXtreamStore;
        const xtreamImport = TestBed.inject(WorkspaceShellXtreamImportService);

        xtreamStore.currentImportPhase.set('loading-categories');
        expect(xtreamImport.xtreamImportPhaseLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_LOADING'
        );

        xtreamStore.currentImportPhase.set('loading-live');
        expect(xtreamImport.xtreamImportPhaseLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_LOADING'
        );

        xtreamStore.currentImportPhase.set('saving-categories');
        expect(xtreamImport.xtreamImportPhaseLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_SAVING'
        );

        xtreamStore.currentImportPhase.set('saving-content');
        expect(xtreamImport.xtreamImportPhaseLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_SAVING'
        );
    });

    it('describes a local-library read while cached content is loading', () => {
        const xtreamStore = TestBed.inject(
            XtreamStore
        ) as unknown as MockXtreamStore;
        const xtreamImport = TestBed.inject(WorkspaceShellXtreamImportService);

        xtreamStore.currentImportPhase.set('loading-cached');

        expect(xtreamImport.xtreamImportPhaseLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_LOADING_CACHED'
        );
    });

    // Idea 111: a refresh leaves every page free. The bar's ring says it once
    // it outlasts AURORA_LOADING_SCREEN_DELAY_MS, never a flash for a quick
    // one; the ring's click opens the loading screen (proposal N2, 17 Nov
    // 2026) over the page.
    it.each([
        ['the account shown', '/workspace/xtreams/pl-1/vod', 'pl-1'],
        ['an account seen from Home', '/workspace/dashboard', 'pl-1'],
        [
            'another account than the one shown',
            '/workspace/xtreams/pl-1/vod',
            'other-playlist',
        ],
    ])(
        'says in the bar, never over the page, that a refresh prepares %s',
        (_account, url, playlistId) => {
            jest.useFakeTimers();
            try {
                facade.currentUrl.set(url);
                refreshPreparationSignal.set({
                    playlistId,
                    operationId: 'xtream-refresh-op',
                    phase: 'collecting-user-data',
                });
                TestBed.tick();
                jest.advanceTimersByTime(AURORA_LOADING_SCREEN_DELAY_MS - 1);
                TestBed.tick();
                expect(facade.workRing()).toBeNull();
                jest.advanceTimersByTime(1);
                TestBed.tick();
                expect(facade.workRing()).toEqual({
                    percent: 0,
                    label: 'WORKSPACE.SHELL.XTREAM_REFRESH_COLLECTING_DATA',
                });
                expect(facade.showXtreamImportOverlay()).toBe(false);

                facade.openLoadingScreen();
                TestBed.tick();
                expect(facade.showXtreamImportOverlay()).toBe(true);
                expect(facade.workRing()).toBeNull();
            } finally {
                jest.useRealTimers();
            }
        }
    );

    it('leaves the window open during a slow read of the saved catalog', () => {
        jest.useFakeTimers();
        try {
            const xtreamStore = TestBed.inject(
                XtreamStore
            ) as unknown as MockXtreamStore;
            xtreamStore.activeImportSessionId.set('xtream-import-session');
            TestBed.tick();
            jest.advanceTimersByTime(60_000);
            TestBed.tick();

            expect(xtreamStore.isImporting()).toBe(false);
            expect(facade.showXtreamImportOverlay()).toBe(false);
        } finally {
            jest.useRealTimers();
        }
    });

    it('says the refresh preparation before the import', () => {
        const xtreamStore = TestBed.inject(
            XtreamStore
        ) as unknown as MockXtreamStore;
        const xtreamImport = TestBed.inject(WorkspaceShellXtreamImportService);

        xtreamStore.isImporting.set(true);
        xtreamStore.currentImportPhase.set('loading-categories');
        refreshPreparationSignal.set({
            playlistId: 'pl-1',
            operationId: 'xtream-refresh-op',
            phase: 'deleting-content',
            current: 5,
            total: 10,
        });

        expect(xtreamImport.xtreamImportPhaseLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_REFRESH_DELETING_CONTENT'
        );
    });

    it('keeps stalker local-filter routes on the same page and syncs q', () => {
        router.navigate.mockClear();
        router.navigateByUrl.mockClear();
        facade.currentUrl.set('/workspace/stalker/pl-1/downloads');

        facade.onSearchEnter('Neo');
        TestBed.flushEffects();

        expect(router.navigate).not.toHaveBeenCalled();
        expect(router.navigateByUrl).toHaveBeenCalledWith(
            '/workspace/stalker/pl-1/downloads?q=Neo',
            {
                replaceUrl: true,
            }
        );
    });

    // C200 (Hugo, 29 Nov 2026 at 18:05): with an Xtream account active the
    // bar on Sources opens its search; with an M3U list, it still filters.
    it('removes the q param when clearing a sources search', async () => {
        activePlaylistSignal.set(createPlaylistMeta('pl-m3u', 'M3U list'));
        facade['search'].appliedSearchQuery.set('matrix');
        facade.currentUrl.set('/workspace/sources?q=matrix');
        router.navigateByUrl.mockClear();

        facade.onSearchEnter('');
        TestBed.flushEffects();

        expect(router.navigateByUrl).toHaveBeenCalledWith(
            '/workspace/sources',
            {
                replaceUrl: true,
            }
        );
    });

    it('exposes loaded-only status for stalker itv searches', () => {
        facade.currentUrl.set('/workspace/stalker/pl-1/itv?q=cnn');
        searchSync.syncSearchFromRoute();
        TestBed.flushEffects();

        expect(stalkerStore.setSearchPhrase).toHaveBeenCalledWith('cnn');
        expect(facade.canUseSearch()).toBe(true);
        expect(facade.searchStatusLabel()).toBe(
            'WORKSPACE.SHELL.SEARCH_STATUS_LOADED_ONLY'
        );
    });

    it('drops the loaded-only status once the full ITV channel list is cached', () => {
        stalkerStore.itvFullListActive.set(true);
        facade.currentUrl.set('/workspace/stalker/pl-1/itv?q=cnn');
        searchSync.syncSearchFromRoute();
        TestBed.flushEffects();

        expect(facade.canUseSearch()).toBe(true);
        expect(facade.searchStatusLabel()).toBe('');
    });

    it('offers no search on a stalker radio address — Aurora has no radio', () => {
        // Aurora has no radio (Hugo, 17 Nov 2026 at 03:28): /radio is not a
        // workspace section, so its query never reaches the portal store.
        facade.currentUrl.set('/workspace/stalker/pl-1/radio?q=jazz');
        searchSync.syncSearchFromRoute();
        TestBed.flushEffects();

        expect(stalkerStore.setSearchPhrase).not.toHaveBeenCalledWith('jazz');
        expect(facade.canUseSearch()).toBe(false);
        expect(facade.searchStatusLabel()).toBe('');
    });

    // C61 1 B (Hugo, 18 Nov 2026 at 12:55 and 14:12): on Xtream's Films the
    // list's own field holds `q`; the bar searches the whole account, empty.
    it('keeps the bar out of the Films list: q filters the list, the bar is the account search', () => {
        const xtreamStore = TestBed.inject(
            XtreamStore
        ) as unknown as MockXtreamStore;

        facade.currentUrl.set('/workspace/xtreams/pl-1/vod?q=neo');
        searchSync.syncSearchFromRoute();
        TestBed.flushEffects();

        expect(xtreamStore.setCategorySearchTerm).toHaveBeenCalledWith('neo');
        expect(facade.searchQuery()).toBe('');
        expect(facade.searchPlaceholder()).toBe(
            'WORKSPACE.SHELL.SEARCH_PLAYLIST_PLACEHOLDER'
        );
    });

    it('applies q to Xtream category search on vod routes', () => {
        const xtreamStore = TestBed.inject(
            XtreamStore
        ) as unknown as MockXtreamStore;

        facade.currentUrl.set('/workspace/xtreams/pl-1/vod?q=neo');
        searchSync.syncSearchFromRoute();
        TestBed.flushEffects();

        expect(xtreamStore.setCategorySearchTerm).toHaveBeenCalledWith('neo');
        expect(xtreamStore.setSearchTerm).not.toHaveBeenCalled();
    });

    it('applies q to Xtream category search on live routes', () => {
        const xtreamStore = TestBed.inject(
            XtreamStore
        ) as unknown as MockXtreamStore;

        facade.currentUrl.set('/workspace/xtreams/pl-1/live?q=world');
        searchSync.syncSearchFromRoute();
        TestBed.flushEffects();

        expect(xtreamStore.setCategorySearchTerm).toHaveBeenCalledWith('world');
        expect(xtreamStore.setSearchTerm).not.toHaveBeenCalled();
    });

    it('enables local-filter search on playlist favorites routes', () => {
        facade.currentUrl.set('/workspace/playlists/pl-1/favorites?q=news');
        searchSync.syncSearchFromRoute();

        expect(facade.canUseSearch()).toBe(true);
        expect(facade.searchQuery()).toBe('news');
    });

    // C200 (Hugo, 29 Nov 2026 at 17:43): with an Xtream account active, the
    // bar on Favourites opens that account's search; with an M3U list
    // active, it keeps filtering the page.
    it('keeps filtering the global favorites page with an M3U list active', () => {
        activePlaylistSignal.set(createPlaylistMeta('pl-m3u', 'M3U list'));
        facade.currentUrl.set('/workspace/global-favorites?q=news');
        searchSync.syncSearchFromRoute();

        expect(facade.searchCapability().behavior).toBe('local-filter');
    });

    it('searches the active Xtream account from the global favorites and recent routes', () => {
        for (const url of [
            '/workspace/global-favorites?q=news',
            '/workspace/global-recent?q=news',
        ]) {
            facade.currentUrl.set(url);
            searchSync.syncSearchFromRoute();

            expect(facade.searchCapability()).toMatchObject({
                behavior: 'advanced-only',
                advancedRouteTarget: [
                    '/workspace',
                    'xtreams',
                    'pl-1',
                    'search',
                ],
            });
        }
    });

    it('persists the last restorable route from navigation events', () => {
        expect(
            startupPreferences.persistLastRestorablePath
        ).toHaveBeenCalledWith('/workspace/xtreams/pl-1/vod');
    });

    it('keeps filtering the global recent page with an M3U list active', () => {
        activePlaylistSignal.set(createPlaylistMeta('pl-m3u', 'M3U list'));
        facade.currentUrl.set('/workspace/global-recent?q=news');
        searchSync.syncSearchFromRoute();

        expect(facade.searchCapability().behavior).toBe('local-filter');
    });

    // R3, C215 a: /workspace/search is only an old address the router leads
    // elsewhere; the shell gives it no search of its own, in Electron as on
    // the web, whatever the sources.
    it.each([true, false])(
        'gives the old /workspace/search address no header search (Electron: %s)',
        (isElectron) => {
            runtime.isElectron = isElectron;
            playlistsSignal.set([
                {
                    _id: 'pl-m3u',
                    title: 'Playlist M3U',
                    count: 10,
                } as PlaylistSignalMeta,
                createPlaylistMeta('pl-1', 'Xtream'),
            ]);
            facade.currentUrl.set('/workspace/search');

            expect(facade['routeState'].currentRoute().kind).toBe('unknown');
            expect(facade.canUseSearch()).toBe(false);
        }
    );

    it('offers « hide the list » in an M3U playlist only while it has its list', () => {
        const sidebar = TestBed.inject(LiveLayoutSidebarStateService);
        facade.currentUrl.set('/workspace/playlists/pl-1/all');
        expect(facade.headerSidebarToggle()?.expanded).toBe(true);

        sidebar.withoutList.set('m3u');
        expect(facade.headerSidebarToggle()).toBeNull();
        facade.currentUrl.set('/workspace/xtreams/pl-1/live');
        expect(facade.headerSidebarToggle()?.expanded).toBe(true);
    });

    it('shows a portal guide action only for its owning live route and folds the category panel while it is open', () => {
        const headerContext = TestBed.inject(WorkspaceHeaderContextService);
        const open = signal(false);
        const id = 'xtream-epg-guide';
        headerContext.openActionSlot(TestBed.inject(DestroyRef)).set({
            id,
            icon: 'grid_view',
            tooltipKey: 'TOP_MENU.OPEN_EPG_GUIDE',
            ariaLabelKey: 'TOP_MENU.OPEN_EPG_GUIDE',
            owner: {
                provider: 'xtreams',
                playlistId: 'synthetic-portal',
                section: 'live',
            },
            hidesContextPanel: open,
            run: jest.fn(),
        });
        facade.currentUrl.set('/workspace/xtreams/synthetic-portal/live/1');
        expect(facade.headerShortcut()?.id).toBe(id);
        expect(facade.showContextPanel()).toBe(true);
        open.set(true);
        expect(facade.showContextPanel()).toBe(false);
        expect(facade.headerSidebarToggle()).toBeNull();
        facade.currentUrl.set('/workspace/xtreams/another-portal/live/1');
        expect(facade.headerShortcut()).toBeNull();
        expect(facade.showContextPanel()).toBe(true);
        facade.currentUrl.set('/workspace/xtreams/synthetic-portal/vod');
        expect(facade.headerShortcut()).toBeNull();
    });

    // C91 B (Hugo, 20 Nov 2026 at 03:33) and T19 (comptes.html): « Playlists
    // M3U » and an account's poster take the whole width. Without an account,
    // IPTVnator's filters still stood on the left until C577 B (Hugo, 19 Dec
    // 2026 at 01:13: « Écran de source, faut le supprimer. »).
    it('gives « Comptes » and « Playlists M3U » the whole width: no column beside them', () => {
        facade.currentUrl.set('/workspace/sources');
        expect(facade.contextPanel()).toBe('none');
        expect(facade.showContextPanel()).toBe(false);
        expect(facade.hasContextPanelContent()).toBe(false);

        facade.currentUrl.set('/workspace/xtreams/pl-1/vod');
        expect(facade.showContextPanel()).toBe(true);
    });

    // 3R-SELECTEUR-RESTES-CODE-F1, then 3R-PALETTE-CTRL-K-SUPPRIMER-F1: an
    // account is opened on Comptes, by its tab; the shell keeps no entry.
    it('keeps no « open on an account » entry once the bar switcher and the palette are gone', () => {
        expect('openAccountInfoFor' in facade).toBe(false);
        expect('openAccountInfo' in facade).toBe(false);
        expect('canOpenAccountInfo' in facade).toBe(false);
    });
});
