import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { NavigationEnd, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { Observable, of } from 'rxjs';
import {
    PlaylistRefreshActionService,
    type XtreamRefreshPreparationState,
} from '@iptvnator/playlist/shared/ui';
import {
    PlaylistContextFacade,
    SourcesViewStateService,
} from '@iptvnator/playlist/shared/util';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    WorkspaceHeaderContextService,
    WorkspaceViewCommandService,
} from '@iptvnator/portal/shared/util';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    DownloadsService,
    RuntimeCapabilitiesService,
    SettingsStore,
} from '@iptvnator/services';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    WorkspaceShellContextDrawerService,
    WorkspaceStartupPreferencesService,
    WORKSPACE_SHELL_ACTIONS,
} from '@iptvnator/workspace/shell/util';
import { RecentCommandsService } from '../../recent-commands';
import { WorkspacePlayerCommandsContributor } from '../../workspace-player-commands';
import { AURORA_LOADING_SCREEN_DELAY_MS } from './helpers/aurora-loading-screen';
import { XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS } from './helpers/workspace-shell-constants';
import { WorkspaceShellFacade } from './workspace-shell.facade';
import { WorkspaceShellXtreamImportService } from './workspace-shell-xtream-import.service';
import { WorkspaceShellCommandPaletteService } from './workspace-shell-command-palette.service';
import { WorkspaceShellHeaderService } from './workspace-shell-header.service';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellSearchSyncService } from './workspace-shell-search-sync.service';
import { WorkspaceShellSearchService } from './workspace-shell-search.service';

class MockXtreamStore {
    readonly recentItems = signal<unknown[]>([]);
    readonly searchTerm = signal('');
    readonly categorySearchTerm = signal('');
    readonly isImporting = signal(false);
    readonly isCancellingImport = signal(false);
    readonly contentInitBlockReason = signal(null);
    readonly activeImportSessionId = signal<string | null>(null);
    readonly currentImportPhase = signal<string | null>(null);
    readonly activeImportContentType = signal<'live' | 'vod' | 'series' | null>(
        null
    );
    readonly activeImportCurrentCount = signal(0);
    readonly activeImportTotalCount = signal(0);
    readonly getImportCount = signal(0);
    readonly itemsToImport = signal(0);
    readonly getSelectedCategory = signal<{
        category_name?: string;
        name?: string;
    } | null>(null);
    readonly selectedCategoryId = signal<number | null>(null);
    readonly vodStreams = signal<unknown[]>([{ id: 1 }]);
    readonly liveStreams = signal<unknown[]>([{ id: 2 }]);
    readonly serialStreams = signal<unknown[]>([{ id: 3 }]);

    setSearchTerm = jest.fn((term: string) => this.searchTerm.set(term));
    setCategorySearchTerm = jest.fn((term: string) =>
        this.categorySearchTerm.set(term)
    );
    clearRecentItems = jest.fn();
}

class MockStalkerStore {
    readonly searchPhrase = signal('');
    readonly getSelectedCategoryLabel = signal({
        name: 'All Items',
        labelKey: null,
    });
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
    let recentCommands: {
        entries: jest.Mock;
        record: jest.Mock;
        prune: jest.Mock;
    };
    let contextDrawer: { isOpen: jest.Mock };
    let playerCommands: {
        ensureEmbeddedMpvSupportLoaded: jest.Mock;
    };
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
        openGlobalRecent: jest.Mock;
        openAccountInfo: jest.Mock;
        openStalkerAccountInfo: jest.Mock;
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
    let externalPlaybackBarSetting: ReturnType<
        typeof signal<boolean | undefined>
    >;
    let startupPreferences: {
        getFirstAvailableWorkspacePath: jest.Mock;
        persistLastRestorablePath: jest.Mock;
        showDashboard: jest.Mock;
    };
    let runtime: {
        isElectron: boolean;
        isMacOS: boolean;
        supportsDownloads: boolean;
    };

    beforeEach(() => {
        navigationTrigger = 'imperative';
        showDashboardSignal = signal(true);
        externalPlaybackBarSetting = signal<boolean | undefined>(true);
        runtime = {
            isElectron: true,
            isMacOS: true,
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
            openGlobalRecent: jest.fn(),
            openAccountInfo: jest.fn(),
            openStalkerAccountInfo: jest.fn(),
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
        recentCommands = {
            entries: jest.fn().mockReturnValue([]),
            record: jest.fn(),
            prune: jest.fn(),
        };
        playerCommands = {
            ensureEmbeddedMpvSupportLoaded: jest.fn(),
        };
        contextDrawer = { isOpen: jest.fn(() => false) };

        const selectSignal = jest.fn().mockReturnValue(playlistsSignal);

        TestBed.configureTestingModule({
            providers: [
                WorkspaceShellFacade,
                WorkspaceShellRouteStateService,
                WorkspaceShellSearchSyncService,
                WorkspaceShellSearchService,
                WorkspaceShellHeaderService,
                WorkspaceShellXtreamImportService,
                WorkspaceShellCommandPaletteService,
                {
                    provide: WorkspaceShellContextDrawerService,
                    useValue: contextDrawer,
                },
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
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: {
                        activeSession: signal(null),
                        visibleSession: signal(null),
                        closeSession: jest.fn(),
                        dismissActiveSession: jest.fn(),
                    },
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
                        isRefreshing: signal(false),
                        refreshPreparation:
                            refreshPreparationSignal.asReadonly(),
                        refresh: jest.fn(),
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        showExternalPlaybackBar: externalPlaybackBarSetting,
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
                        instant: (
                            key: string,
                            params?: Record<string, string | number>
                        ) => {
                            if (
                                key ===
                                    'WORKSPACE.SHELL.XTREAM_IMPORT_PROGRESS' &&
                                params
                            ) {
                                return `${params['type']} imported: ${params['current']} / ${params['total']}`;
                            }

                            if (
                                key ===
                                    'WORKSPACE.SHELL.XTREAM_REFRESH_PROGRESS' &&
                                params
                            ) {
                                return `Local records processed: ${params['current']} / ${params['total']}`;
                            }

                            return key;
                        },
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: of(null),
                        onTranslationChange: of(null),
                        onDefaultLangChange: of(null),
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
                {
                    provide: RecentCommandsService,
                    useValue: recentCommands,
                },
                {
                    provide: WorkspacePlayerCommandsContributor,
                    useValue: playerCommands,
                },
            ],
        });

        facade = TestBed.inject(WorkspaceShellFacade);
        searchSync = TestBed.inject(WorkspaceShellSearchSyncService);
    });

    it('derives desktop shell flags from runtime capabilities', () => {
        expect(facade.isElectron).toBe(true);
        expect(facade.isMacOS).toBe(true);

        runtime.isElectron = false;
        runtime.isMacOS = false;

        expect(facade.isElectron).toBe(false);
        expect(facade.isMacOS).toBe(false);
    });

    // Point D of task 17 (Hugo, 17 Nov 2026 at 14:31: « Faudrait voir si
    // chaque option fait vraiment le truc demande »): Settings ▸ « Afficher le
    // pied de page de lecture en cours » turns the now-playing footer off at
    // once, and an unset value keeps it on.
    it('follows the now-playing footer setting at once, on when unset', () => {
        expect(facade.showExternalPlaybackBar()).toBe(true);

        externalPlaybackBarSetting.set(false);
        expect(facade.showExternalPlaybackBar()).toBe(false);

        externalPlaybackBarSetting.set(undefined);
        expect(facade.showExternalPlaybackBar()).toBe(true);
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

    it('exposes the global active download count and derives activity when supported', () => {
        downloadsActiveCountSignal.set(3);

        expect(facade.activeDownloadsCount()).toBe(3);
        expect(facade.hasActiveDownloads()).toBe(true);
    });

    it('hides the active download count when downloads are unsupported', () => {
        runtime.supportsDownloads = false;
        downloadsActiveCountSignal.set(3);

        expect(facade.activeDownloadsCount()).toBe(0);
        expect(facade.hasActiveDownloads()).toBe(false);
    });

    it('routes dashboard search Enter into the active Xtream playlist search', () => {
        const xtreamStore = TestBed.inject(
            XtreamStore
        ) as unknown as MockXtreamStore;

        facade.currentUrl.set('/workspace/dashboard');
        router.navigate.mockClear();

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
        expect(xtreamImport.xtreamImportSourceLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_REMOTE_BADGE'
        );
        expect(xtreamImport.xtreamImportDetailLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_DETAIL_REMOTE'
        );

        xtreamStore.currentImportPhase.set('saving-categories');
        expect(xtreamImport.xtreamImportPhaseLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_SAVING'
        );

        xtreamStore.currentImportPhase.set('saving-content');
        expect(xtreamImport.xtreamImportPhaseLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_SAVING'
        );
        expect(xtreamImport.xtreamImportSourceLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_LOCAL_BADGE'
        );
        expect(xtreamImport.xtreamImportDetailLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_DETAIL_LOCAL'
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
        expect(xtreamImport.xtreamImportSourceLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_LOCAL_BADGE'
        );
        expect(xtreamImport.xtreamImportDetailLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_DETAIL_CACHED'
        );
    });

    /**
     * A refresh brings new content: Aurora's loading screen once it outlasts
     * AURORA_LOADING_SCREEN_DELAY_MS (proposal N2, Hugo, 17 Nov 2026), never
     * a flash for a quick one.
     */
    function expectLoadingScreenAfterDelay(): void {
        jest.useFakeTimers();
        try {
            TestBed.tick();
            jest.advanceTimersByTime(AURORA_LOADING_SCREEN_DELAY_MS - 1);
            TestBed.tick();
            expect(facade.showXtreamImportOverlay()).toBe(false);
            jest.advanceTimersByTime(1);
            TestBed.tick();
            expect(facade.showXtreamImportOverlay()).toBe(true);
        } finally {
            jest.useRealTimers();
        }
    }

    it('shows the Xtream overlay during refresh preparation for the active playlist', () => {
        refreshPreparationSignal.set({
            playlistId: 'pl-1',
            operationId: 'xtream-refresh-op',
            phase: 'collecting-user-data',
        });

        expectLoadingScreenAfterDelay();
    });

    it('keeps a slow cache-only Xtream import session blocking and cancellable', () => {
        jest.useFakeTimers();
        try {
            const xtreamStore = TestBed.inject(
                XtreamStore
            ) as unknown as MockXtreamStore;
            const xtreamImport = TestBed.inject(
                WorkspaceShellXtreamImportService
            );
            xtreamStore.activeImportSessionId.set('xtream-import-session');
            TestBed.tick();

            // A saved-catalog read waits out the show delay so a quick one
            // never flashes the overlay, but stays cancellable meanwhile.
            expect(xtreamStore.isImporting()).toBe(false);
            expect(facade.showXtreamImportOverlay()).toBe(false);
            expect(xtreamImport.canCancelXtreamImport()).toBe(true);

            jest.advanceTimersByTime(XTREAM_LOCAL_LOAD_OVERLAY_DELAY_MS);

            expect(facade.showXtreamImportOverlay()).toBe(true);
            expect(xtreamImport.canCancelXtreamImport()).toBe(true);
        } finally {
            jest.useRealTimers();
        }
    });

    it('shows the Xtream overlay during refresh preparation on the dashboard', () => {
        facade.currentUrl.set('/workspace/dashboard');
        refreshPreparationSignal.set({
            playlistId: 'dashboard-xtream-playlist',
            operationId: 'xtream-refresh-op',
            phase: 'collecting-user-data',
        });

        expectLoadingScreenAfterDelay();
    });

    it('does not show the Xtream overlay for another playlist refresh preparation', () => {
        refreshPreparationSignal.set({
            playlistId: 'other-playlist',
            operationId: 'xtream-refresh-op',
            phase: 'collecting-user-data',
        });

        expect(facade.showXtreamImportOverlay()).toBe(false);
    });

    it('prefers refresh-preparation labels over import labels', () => {
        const xtreamStore = TestBed.inject(
            XtreamStore
        ) as unknown as MockXtreamStore;
        const xtreamImport = TestBed.inject(WorkspaceShellXtreamImportService);

        xtreamStore.isImporting.set(true);
        xtreamStore.currentImportPhase.set('loading-categories');
        xtreamStore.activeImportContentType.set('vod');
        xtreamStore.activeImportCurrentCount.set(2);
        xtreamStore.activeImportTotalCount.set(20);
        refreshPreparationSignal.set({
            playlistId: 'pl-1',
            operationId: 'xtream-refresh-op',
            phase: 'deleting-content',
            current: 5,
            total: 10,
        });

        expect(xtreamImport.xtreamImportTitleLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_REFRESH_TITLE'
        );
        expect(xtreamImport.xtreamImportSourceLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_IMPORT_LOCAL_BADGE'
        );
        expect(xtreamImport.xtreamImportPhaseLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_REFRESH_DELETING_CONTENT'
        );
        expect(xtreamImport.xtreamImportDetailLabel()).toBe(
            'WORKSPACE.SHELL.XTREAM_REFRESH_DETAIL_LOCAL'
        );
        expect(xtreamImport.xtreamImportProgressLabel()).toBe(
            'Local records processed: 5 / 10'
        );
    });

    it('builds a type-aware xtream import progress label', () => {
        const xtreamStore = TestBed.inject(
            XtreamStore
        ) as unknown as MockXtreamStore;
        const xtreamImport = TestBed.inject(WorkspaceShellXtreamImportService);

        xtreamStore.activeImportContentType.set('vod');
        xtreamStore.activeImportCurrentCount.set(20);
        xtreamStore.activeImportTotalCount.set(12323);

        expect(xtreamImport.xtreamImportTypeLabel()).toBe(
            'WORKSPACE.SHELL.RAIL_MOVIES'
        );
        expect(xtreamImport.xtreamImportProgressLabel()).toBe(
            'WORKSPACE.SHELL.RAIL_MOVIES imported: 20 / 12,323'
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
        facade.appliedSearchQuery.set('matrix');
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

    it('navigates to the global favorites route', () => {
        router.navigate.mockClear();
        facade.currentUrl.set('/workspace/xtreams/pl-1/vod');

        facade.navigateToGlobalFavorites();

        expect(router.navigate).toHaveBeenCalledWith([
            '/workspace/global-favorites',
        ]);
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
    // list's own field holds `q`; the bar searches the whole account, empty
    // and with no scope, whatever the category.
    it('keeps the bar out of the Films list: q filters the list, the bar is the account search', () => {
        const xtreamStore = TestBed.inject(
            XtreamStore
        ) as unknown as MockXtreamStore;

        facade.currentUrl.set('/workspace/xtreams/pl-1/vod?q=neo');
        searchSync.syncSearchFromRoute();
        TestBed.flushEffects();

        expect(xtreamStore.setCategorySearchTerm).toHaveBeenCalledWith('neo');
        expect(facade.searchQuery()).toBe('');
        expect(facade.searchScopeLabel()).toBe('');
        expect(facade.searchPlaceholder()).toBe(
            'WORKSPACE.SHELL.SEARCH_PLAYLIST_PLACEHOLDER'
        );

        xtreamStore.selectedCategoryId.set(7);
        xtreamStore.getSelectedCategory.set({ name: 'Drama' });

        expect(facade.searchScopeLabel()).toBe('');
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
    // bar on Favourites opens that account's search (no scope); with an M3U
    // list active, it keeps filtering the page, under its translated scope.
    it('uses the translated global favorites scope label on the global favorites route', () => {
        activePlaylistSignal.set(createPlaylistMeta('pl-m3u', 'M3U list'));
        facade.currentUrl.set('/workspace/global-favorites?q=news');
        searchSync.syncSearchFromRoute();

        expect(facade.searchScopeLabel()).toBe(
            'HOME.PLAYLISTS.GLOBAL_FAVORITES'
        );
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
                scopeLabel: '',
                advancedRouteTarget: [
                    '/workspace',
                    'xtreams',
                    'pl-1',
                    'search',
                ],
            });
        }
    });

    it('removes the dashboard rail link when dashboard is hidden', () => {
        showDashboardSignal.set(false);

        expect(facade.workspaceLinks()).toEqual([
            {
                icon: 'library_books',
                tooltip: 'WORKSPACE.SHELL.RAIL_SOURCES',
                path: ['/workspace/sources'],
            },
            {
                icon: 'favorite',
                tooltip: 'HOME.PLAYLISTS.GLOBAL_FAVORITES',
                path: ['/workspace/global-favorites'],
                exact: true,
            },
            {
                icon: 'history',
                tooltip: 'WORKSPACE.SHELL.RAIL_GLOBAL_RECENT',
                path: ['/workspace/global-recent'],
                exact: true,
            },
        ]);
    });

    // R3, C215 a: the global search page left the app — no rail link to it,
    // in Electron as on the web.
    it.each([true, false])(
        'has no global search rail link (Electron: %s)',
        (isElectron) => {
            runtime.isElectron = isElectron;
            showDashboardSignal.set(false);

            expect(facade.workspaceLinks().map((link) => link.path)).toEqual([
                ['/workspace/sources'],
                ['/workspace/global-favorites'],
                ['/workspace/global-recent'],
            ]);
        }
    );

    it('persists the last restorable route from navigation events', () => {
        expect(
            startupPreferences.persistLastRestorablePath
        ).toHaveBeenCalledWith('/workspace/xtreams/pl-1/vod');
    });

    it('uses the translated recent scope label on the global recent route', () => {
        activePlaylistSignal.set(createPlaylistMeta('pl-m3u', 'M3U list'));
        facade.currentUrl.set('/workspace/global-recent?q=news');
        searchSync.syncSearchFromRoute();

        expect(facade.searchScopeLabel()).toBe('PORTALS.RECENTLY_VIEWED');
    });

    it('shows only actionable global commands on an empty dashboard', () => {
        activePlaylistSignal.set(null);
        playlistsSignal.set([]);
        facade.currentUrl.set('/workspace/dashboard');

        const commands = facade.commandPaletteCommands();

        expect(commands.map((command) => command.id)).toEqual([
            'open-global-favorites',
            'open-global-recent',
            'open-downloads',
            'open-settings',
            'open-sources',
            'add-playlist-stalker',
            'add-playlist-xtream',
            'add-playlist-m3u',
            'add-playlist',
        ]);
        expect(commands.every((command) => command.group === 'global')).toBe(
            true
        );
        expect(commands.every((command) => command.enabled)).toBe(true);
    });

    // Hugo, 29 Nov 2026 at 20:42 (C215 a): the global search left the
    // palette for good — with M3U, Stalker or Xtream sources alike.
    it('offers no global search command for M3U-only sources', () => {
        activePlaylistSignal.set({
            _id: 'pl-m3u',
            title: 'Playlist M3U',
            count: 10,
            importDate: '2026-04-22T10:00:00.000Z',
            autoRefresh: false,
        });
        playlistsSignal.set([
            {
                _id: 'pl-m3u',
                title: 'Playlist M3U',
                count: 10,
                importDate: '2026-04-22T10:00:00.000Z',
                autoRefresh: false,
            },
        ]);
        facade.currentUrl.set('/workspace/dashboard');

        expect(
            facade.commandPaletteCommands().map((command) => command.id)
        ).not.toContain('global-search');
    });

    it('offers no global search command for a Stalker-only library', () => {
        playlistsSignal.set([
            {
                _id: 'portal-a',
                title: 'Fixture Stalker portal',
                count: 0,
                importDate: '',
                autoRefresh: false,
                portalUrl: 'https://portal.example.test/portal.php',
                macAddress: '02:00:00:00:00:01',
            },
        ]);
        facade.currentUrl.set('/workspace/dashboard');
        expect(
            facade.commandPaletteCommands().map((command) => command.id)
        ).not.toContain('global-search');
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

            expect(facade.currentRoute().kind).toBe('unknown');
            expect(facade.canUseSearch()).toBe(false);
            expect(
                facade.commandPaletteCommands().map((command) => command.id)
            ).not.toContain('global-search');
        }
    );

    it('hides the downloads command when downloads are unsupported', () => {
        runtime.supportsDownloads = false;
        activePlaylistSignal.set(null);
        playlistsSignal.set([]);
        facade.currentUrl.set('/workspace/dashboard');

        const commands = facade.commandPaletteCommands();

        expect(commands.map((command) => command.id)).not.toContain(
            'open-downloads'
        );
    });

    it('includes M3U navigation, playlist actions, and the programme guide on playlist routes', () => {
        const headerContext = TestBed.inject(WorkspaceHeaderContextService);

        activePlaylistSignal.set({
            _id: 'pl-m3u',
            title: 'Playlist M3U',
            count: 10,
            importDate: '2026-04-22T10:00:00.000Z',
            autoRefresh: false,
        });
        facade.currentUrl.set('/workspace/playlists/pl-m3u/groups');
        headerContext.setAction({
            id: 'm3u-epg-guide',
            icon: 'grid_view',
            tooltipKey: 'TOP_MENU.OPEN_EPG_GUIDE',
            ariaLabelKey: 'TOP_MENU.OPEN_EPG_GUIDE',
            palette: {
                labelKey: 'TOP_MENU.OPEN_EPG_GUIDE',
                descriptionKey:
                    'WORKSPACE.SHELL.COMMANDS.OPEN_EPG_GUIDE_DESCRIPTION',
                keywords: ['epg', 'guide', 'schedule'],
                priority: 10,
            },
            run: jest.fn(),
        });

        const commands = facade.commandPaletteCommands();

        expect(commands.map((command) => command.id)).toEqual(
            expect.arrayContaining([
                'm3u-epg-guide',
                'go-to-all',
                'go-to-favorites',
                'go-to-recent',
                'playlist-info',
            ])
        );
        expect(
            commands.find((command) => command.id === 'm3u-epg-guide')?.group
        ).toBe('view');
        expect(commands.some((command) => command.id === 'account-info')).toBe(
            false
        );
    });

    it('shows a portal guide action only for its owning live route and folds the category panel while it is open', () => {
        const headerContext = TestBed.inject(WorkspaceHeaderContextService);
        const open = signal(false);
        const id = 'xtream-epg-guide';
        headerContext.setAction({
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
            palette: { labelKey: 'TOP_MENU.OPEN_EPG_GUIDE' },
            run: jest.fn(),
        });
        const commands = () =>
            facade.commandPaletteCommands().map((command) => command.id);
        facade.currentUrl.set('/workspace/xtreams/synthetic-portal/live/1');
        expect(facade.headerShortcut()?.id).toBe(id);
        expect(commands()).toContain(id);
        expect(facade.showContextPanel()).toBe(true);
        open.set(true);
        expect(facade.showContextPanel()).toBe(false);
        expect(facade.headerSidebarToggle()).toBeNull();
        facade.currentUrl.set('/workspace/xtreams/another-portal/live/1');
        expect(facade.headerShortcut()).toBeNull();
        expect(commands()).not.toContain(id);
        expect(facade.showContextPanel()).toBe(true);
        facade.currentUrl.set('/workspace/xtreams/synthetic-portal/vod');
        expect(facade.headerShortcut()).toBeNull();
    });

    // C91 B (Hugo, 20 Nov 2026 at 03:33): « Playlists M3U » takes the whole
    // width, as the old Aurora's page; without an account (no credentials
    // here), « Comptes » keeps the type filters on the left. T19 (comptes.html):
    // with one, its poster takes the whole width, the filters by the list.
    it('folds the Sources filters panel on « Playlists M3U » and under an account poster (C91 B, T19)', () => {
        const view = TestBed.inject(SourcesViewStateService);
        const sources = playlistsSignal();
        const account = { ...sources[0], username: 'u', password: 'p' };
        try {
            facade.currentUrl.set('/workspace/sources');
            expect(facade.showContextPanel()).toBe(true);
            expect(facade.hasContextPanelContent()).toBe(true);

            view.setType('m3u');
            expect(facade.showContextPanel()).toBe(false);
            expect(facade.hasContextPanelContent()).toBe(false);

            view.setType('xtream');
            expect(facade.showContextPanel()).toBe(true);
            view.setType('all');
            expect(facade.showContextPanel()).toBe(true);

            playlistsSignal.set([account]);
            expect(facade.showContextPanel()).toBe(false);
            expect(facade.hasContextPanelContent()).toBe(false);

            // The saved « m3u » choice does not fold another route's panel
            // (a portal's categories; the settings have none since T20).
            view.setType('m3u');
            facade.currentUrl.set('/workspace/xtreams/pl-1/vod');
            expect(facade.showContextPanel()).toBe(true);
        } finally {
            view.reset();
            playlistsSignal.set(sources);
        }
    });

    it('disables the programme guide command while the header action reports disabled', () => {
        const headerContext = TestBed.inject(WorkspaceHeaderContextService);

        activePlaylistSignal.set({
            _id: 'pl-m3u',
            title: 'Playlist M3U',
            count: 10,
            importDate: '2026-04-22T10:00:00.000Z',
            autoRefresh: false,
        });
        facade.currentUrl.set('/workspace/playlists/pl-m3u/groups');
        const guideCommandEnabled = () =>
            facade
                .commandPaletteCommands()
                .find((command) => command.id === 'm3u-epg-guide')?.enabled;
        const registerGuideAction = (disabled: () => boolean) =>
            headerContext.setAction({
                id: 'm3u-epg-guide',
                icon: 'grid_view',
                tooltipKey: 'TOP_MENU.OPEN_EPG_GUIDE',
                ariaLabelKey: 'TOP_MENU.OPEN_EPG_GUIDE',
                disabled,
                palette: { labelKey: 'TOP_MENU.OPEN_EPG_GUIDE' },
                run: jest.fn(),
            });

        registerGuideAction(() => true);
        expect(guideCommandEnabled()).toBe(false);

        registerGuideAction(() => false);
        expect(guideCommandEnabled()).toBe(true);
    });

    it('opens the Xtream account dialog with credentials and session counts for the active playlist', () => {
        activePlaylistSignal.set({
            _id: 'pl-xtream',
            title: 'Xtream One',
            count: 42,
            importDate: '2026-04-22T10:00:00.000Z',
            autoRefresh: false,
            serverUrl: 'https://provider.example.test',
            username: 'demo',
            password: 'secret',
        } as PlaylistSignalMeta);

        facade.openAccountInfo();

        expect(workspaceActions.openAccountInfo).toHaveBeenCalledWith({
            vodStreamsCount: 1,
            liveStreamsCount: 1,
            seriesCount: 1,
            playlist: expect.objectContaining({
                id: 'pl-xtream',
                serverUrl: 'https://provider.example.test',
                username: 'demo',
                password: 'secret',
            }),
        });
        expect(workspaceActions.openStalkerAccountInfo).not.toHaveBeenCalled();
    });

    it('opens the Stalker account dialog for an active stalker playlist', () => {
        const stalkerPlaylist = {
            _id: 'pl-stalker',
            title: 'Stalker Portal',
            count: 0,
            importDate: '2026-04-22T10:00:00.000Z',
            autoRefresh: false,
            macAddress: '00:1A:79:00:00:01',
            portalUrl: 'http://portal.example/portal.php',
        } as PlaylistSignalMeta;
        activePlaylistSignal.set(stalkerPlaylist);

        expect(facade.canOpenAccountInfo()).toBe(true);

        facade.openAccountInfo();

        expect(workspaceActions.openStalkerAccountInfo).toHaveBeenCalledWith({
            playlist: stalkerPlaylist,
        });
        expect(workspaceActions.openAccountInfo).not.toHaveBeenCalled();
    });

    it('opens the account dialog for a non-active playlist without session counts', () => {
        activePlaylistSignal.set(null);
        const otherXtream = {
            _id: 'pl-other',
            title: 'Other Xtream',
            count: 5,
            importDate: '2026-04-22T10:00:00.000Z',
            autoRefresh: false,
            serverUrl: 'https://other.example.test',
            username: 'user2',
            password: 'pass2',
        } as PlaylistSignalMeta;

        facade.openAccountInfoFor(otherXtream);

        expect(workspaceActions.openAccountInfo).toHaveBeenCalledWith({
            playlist: expect.objectContaining({ id: 'pl-other' }),
        });
    });

    it('offers the account-info command with a Stalker description on stalker routes', () => {
        activePlaylistSignal.set({
            _id: 'pl-stalker',
            title: 'Stalker Portal',
            count: 0,
            importDate: '2026-04-22T10:00:00.000Z',
            autoRefresh: false,
            macAddress: '00:1A:79:00:00:01',
            portalUrl: 'http://portal.example/portal.php',
        } as PlaylistSignalMeta);
        facade.currentUrl.set('/workspace/stalker/pl-stalker/itv');

        const accountCommand = facade
            .commandPaletteCommands()
            .find((command) => command.id === 'account-info');

        expect(accountCommand).toBeDefined();
        // TranslateModule.forRoot() has no catalog, so the resolved
        // description is the raw key — which is exactly what we assert.
        expect(accountCommand?.description).toBe(
            'WORKSPACE.SHELL.COMMANDS.ACCOUNT_INFO_DESCRIPTION_STALKER'
        );
    });

    it('places registered current-view commands ahead of globals on global favorites routes', () => {
        const viewCommands = TestBed.inject(WorkspaceViewCommandService);
        const clearCurrent = jest.fn();
        const unregister = viewCommands.registerCommand({
            id: 'clear-current-favorites',
            group: 'view',
            icon: 'delete_sweep',
            labelKey: 'WORKSPACE.SHELL.CLEAR_FAVORITES_TYPE',
            labelParams: () => ({ type: 'Live TV' }),
            descriptionKey:
                'WORKSPACE.SHELL.COMMANDS.CLEAR_CURRENT_VIEW_DESCRIPTION',
            descriptionParams: () => ({ type: 'Live TV' }),
            priority: 10,
            run: clearCurrent,
        });

        facade.currentUrl.set('/workspace/global-favorites');

        const commands = facade.commandPaletteCommands();

        expect(commands[0]?.id).toBe('clear-current-favorites');
        expect(commands[0]?.group).toBe('view');
        expect(
            commands.some((command) => command.id === 'playlist-search')
        ).toBe(false);

        unregister();
    });

    it('opens the command palette on Ctrl/Cmd+K only while the context drawer is closed', async () => {
        const dialog = TestBed.inject(MatDialog) as unknown as {
            open: jest.Mock;
        };
        dialog.open.mockReturnValue({
            afterClosed: () => of(undefined),
        });

        // While the phone drawer is modal, Ctrl/Cmd+K must not stack a
        // second focus-trapped surface on top of it.
        contextDrawer.isOpen.mockReturnValue(true);
        document.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'k', metaKey: true })
        );
        await Promise.resolve();
        expect(dialog.open).not.toHaveBeenCalled();

        contextDrawer.isOpen.mockReturnValue(false);
        document.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'k', metaKey: true })
        );
        await Promise.resolve();
        expect(dialog.open).toHaveBeenCalledTimes(1);
    });

    it('records the executed command id after the palette closes with a selection', () => {
        const dialog = TestBed.inject(MatDialog) as unknown as {
            open: jest.Mock;
        };
        dialog.open.mockReturnValueOnce({
            afterClosed: () => of({ commandId: 'open-settings', query: '' }),
        });

        facade.openCommandPalette();

        expect(recentCommands.record).toHaveBeenCalledWith('open-settings');
    });

    it('delegates failed external-session dismissal without closing a player', () => {
        const externalPlayback = TestBed.inject(PORTAL_EXTERNAL_PLAYBACK);

        facade.dismissActiveExternalSession();

        expect(externalPlayback.dismissActiveSession).toHaveBeenCalledTimes(1);
        expect(externalPlayback.closeSession).not.toHaveBeenCalled();
    });

    it('handles a rejected external-session close', async () => {
        const externalPlayback = TestBed.inject(PORTAL_EXTERNAL_PLAYBACK);
        const closeSession = externalPlayback.closeSession as jest.Mock;
        closeSession.mockRejectedValueOnce(new Error('close failed'));

        facade.closeActiveExternalSession();
        await Promise.resolve();

        expect(closeSession).toHaveBeenCalledTimes(1);
    });

    it('waits for embedded MPV support preload before opening the palette', async () => {
        const dialog = TestBed.inject(MatDialog) as unknown as {
            open: jest.Mock;
        };
        let resolveSupport!: () => void;
        playerCommands.ensureEmbeddedMpvSupportLoaded.mockReturnValueOnce(
            new Promise<void>((resolve) => {
                resolveSupport = resolve;
            })
        );

        facade.openCommandPalette();

        expect(dialog.open).not.toHaveBeenCalled();

        resolveSupport();
        await new Promise((resolve) => setTimeout(resolve));

        expect(dialog.open).toHaveBeenCalledTimes(1);
    });

    it('does not record when the palette closes without a selection', () => {
        const dialog = TestBed.inject(MatDialog) as unknown as {
            open: jest.Mock;
        };
        dialog.open.mockReturnValueOnce({
            afterClosed: () => of(undefined),
        });

        facade.openCommandPalette();

        expect(recentCommands.record).not.toHaveBeenCalled();
    });

    it('does not prune recent ids whose commands are temporarily invisible (e.g. on the same route)', () => {
        const dialog = TestBed.inject(MatDialog) as unknown as {
            open: jest.Mock;
        };
        dialog.open.mockReturnValueOnce({
            afterClosed: () => of(undefined),
        });

        facade.openCommandPalette();

        expect(recentCommands.prune).not.toHaveBeenCalled();
    });
});
