import { computed, DestroyRef, inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import {
    PORTAL_EXTERNAL_PLAYBACK,
    WorkspaceHeaderContextService,
    WorkspaceResolvedCommandItem,
} from '@iptvnator/portal/shared/util';
import {
    DownloadsService,
    RuntimeCapabilitiesService,
    SettingsStore,
    injectTranslationTick,
} from '@iptvnator/services';
import {
    CommandBuilderActions,
    CommandBuilderContext,
} from './helpers/workspace-shell-command-builders';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { WorkspaceShellCommandPaletteService } from './workspace-shell-command-palette.service';
import { WorkspaceShellHeaderService } from './workspace-shell-header.service';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellSearchService } from './workspace-shell-search.service';
import { WorkspaceShellXtreamImportService } from './workspace-shell-xtream-import.service';
import { WorkspaceModalCoverService } from '@iptvnator/workspace/shell/util';
import { SourcesViewStateService } from '@iptvnator/playlist/shared/util';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { showsAccountPoster } from '../../workspace-sources/account-poster';

@Injectable()
export class WorkspaceShellFacade {
    private readonly router = inject(Router);
    private readonly destroyRef = inject(DestroyRef);
    readonly externalPlayback = inject(PORTAL_EXTERNAL_PLAYBACK);
    private readonly settingsStore = inject(SettingsStore);
    private readonly translate = inject(TranslateService);
    private readonly commandPalette = inject(
        WorkspaceShellCommandPaletteService
    );
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly downloadsService = inject(DownloadsService);
    private readonly routeState = inject(WorkspaceShellRouteStateService);
    private readonly search = inject(WorkspaceShellSearchService);
    private readonly header = inject(WorkspaceShellHeaderService);
    private readonly xtreamImport = inject(WorkspaceShellXtreamImportService);
    readonly headerContext = inject(WorkspaceHeaderContextService);
    private readonly backNavigation = inject(WorkspaceBackNavigationService);
    private readonly sourcesView = inject(SourcesViewStateService);
    private readonly allPlaylists = inject(Store).selectSignal(
        selectAllPlaylistsMeta
    );

    private readonly languageTick = injectTranslationTick();
    // Root-provided. While the phone context drawer is modal, opening the
    // command palette over it would stack two competing focus-trapped
    // surfaces; and over the loading screen, the palette would take the page
    // from under it.
    private readonly modalCover = inject(WorkspaceModalCoverService);
    // ⌘K is the command palette. ⌘P opened the account switcher of « ⋯ »,
    // gone for good with it (Hugo, 29 Nov 2026 at 20:42, C215 a): an account
    // is chosen on Comptes.
    private readonly onDocumentKeydown = (event: KeyboardEvent): void => {
        if (!(event.ctrlKey || event.metaKey)) {
            return;
        }

        if (this.modalCover.covered()) {
            return;
        }

        if (event.key.toLowerCase() === 'k') {
            event.preventDefault();
            this.openCommandPalette();
        }
    };

    readonly activePlaylist = this.routeState.activePlaylist;
    readonly playlists = this.routeState.playlists;
    readonly playlistTitle = this.header.playlistTitle;
    readonly hasNoPlaylists = this.routeState.hasNoPlaylists;
    /** What the bar's field shows: on Films and Series, its own (C61 1 B). */
    readonly searchQuery = this.search.barQuery;
    readonly appliedSearchQuery = this.search.appliedSearchQuery;
    readonly currentUrl = this.routeState.currentUrl;
    readonly currentRoute = this.routeState.currentRoute;
    readonly showDashboard = this.routeState.showDashboard;
    readonly backTarget = this.backNavigation.target;
    readonly currentContext = this.routeState.currentContext;
    readonly currentSection = this.routeState.currentSection;
    readonly commandPaletteCommands = computed<WorkspaceResolvedCommandItem[]>(
        () => {
            this.languageTick();
            return this.commandPalette.buildPaletteCommands(
                this.makeCommandBuilderContext()
            );
        }
    );
    readonly workspaceLinks = this.routeState.workspaceLinks;
    readonly isDashboardRoute = this.routeState.isDashboardRoute;
    readonly isSourcesRoute = this.routeState.isSourcesRoute;
    readonly isSettingsRoute = this.routeState.isSettingsRoute;
    readonly isGlobalDownloadsRoute = this.routeState.isGlobalDownloadsRoute;
    readonly railContext = this.routeState.railContext;
    readonly externalPlaybackSession = this.externalPlayback.visibleSession;
    readonly showExternalPlaybackBar = computed(
        () => this.settingsStore.showExternalPlaybackBar?.() ?? true
    );
    readonly dashboardXtreamContext = this.routeState.dashboardXtreamContext;
    readonly contextPanel = this.routeState.contextPanel;
    /**
     * C91 B (Hugo, 20 Nov 2026 at 03:33): « Playlists M3U » takes the whole
     * width, as the old Aurora's page did; « Comptes » sets the type back to
     * « all », so the filters come back with it.
     */
    private readonly m3uFoldsPanel = computed(
        () =>
            this.contextPanel() === 'sources' &&
            this.sourcesView.filter().type === 'm3u'
    );
    /**
     * T19 « Comptes » (maquette comptes.html): the account's poster takes the
     * whole width, as the mock-up's frame — alone since S2-6 (C167 b): the
     * filters and the list stay on « Playlists M3U ».
     */
    private readonly accountPosterFoldsPanel = computed(
        () =>
            this.contextPanel() === 'sources' &&
            showsAccountPoster(
                this.allPlaylists(),
                this.sourcesView.filter().type
            )
    );
    private readonly panelFolded = computed(
        () =>
            !!this.header.headerShortcut()?.hidesContextPanel?.() ||
            this.m3uFoldsPanel() ||
            this.accountPosterFoldsPanel()
    );
    readonly showContextPanel = computed(
        () => this.routeState.showContextPanel() && !this.panelFolded()
    );
    readonly hasContextPanelContent = computed(
        () => this.routeState.hasContextPanelContent() && !this.panelFolded()
    );
    readonly contextDrawerLabelKeys = this.routeState.contextDrawerLabelKeys;
    readonly showXtreamImportOverlay =
        this.xtreamImport.showXtreamImportOverlay;
    readonly searchCapability = this.search.searchCapability;
    readonly canUseSearch = this.search.canUseSearch;
    readonly searchPlaceholder = this.search.searchPlaceholder;
    readonly searchScopeLabel = this.search.searchScopeLabel;
    readonly searchStatusLabel = this.search.searchStatusLabel;
    readonly canClearCategoryScope = this.search.canClearCategoryScope;
    readonly railProviderClass = this.routeState.railProviderClass;
    readonly primaryContextLinks = this.routeState.primaryContextLinks;
    readonly secondaryContextLinks = this.routeState.secondaryContextLinks;
    readonly isDownloadsView = this.routeState.isDownloadsView;
    readonly headerShortcut = this.header.headerShortcut;
    readonly canOpenPlaylistInfo = this.header.canOpenPlaylistInfo;
    readonly canOpenAccountInfo = this.header.canOpenAccountInfo;
    readonly canRefreshPlaylist = this.header.canRefreshPlaylist;
    readonly isRefreshingPlaylist = this.header.isRefreshingPlaylist;
    readonly headerSidebarToggle = this.header.headerSidebarToggle;
    readonly playlistSubtitle = this.header.playlistSubtitle;
    readonly activeDownloadsCount = computed(() =>
        this.supportsDownloads ? this.downloadsService.activeCount() : 0
    );
    readonly hasActiveDownloads = computed(
        () => this.activeDownloadsCount() > 0
    );

    constructor() {
        this.destroyRef.onDestroy(() => {
            document.removeEventListener('keydown', this.onDocumentKeydown);
        });

        document.addEventListener('keydown', this.onDocumentKeydown);
    }

    get isElectron(): boolean {
        return this.runtime.isElectron;
    }

    get isMacOS(): boolean {
        return this.runtime.isMacOS;
    }

    get supportsDownloads(): boolean {
        return this.runtime.supportsDownloads;
    }

    closeActiveExternalSession(): void {
        void this.externalPlayback
            .closeSession(this.externalPlayback.activeSession(), true)
            .catch(() => undefined);
    }

    dismissActiveExternalSession(): void {
        this.externalPlayback.dismissActiveSession();
    }

    openActiveExternalSessionTarget(): void {
        const playlistId =
            this.externalPlaybackSession()?.contentInfo?.playlistId;
        if (!playlistId) return;

        const playlist = this.playlists().find((p) => p._id === playlistId);
        if (!playlist) return;

        if (playlist.serverUrl) {
            void this.router.navigate(['/workspace', 'xtreams', playlistId]);
        } else if (playlist.macAddress) {
            void this.router.navigate(['/workspace', 'stalker', playlistId]);
        } else {
            void this.router.navigate(['/workspace', 'playlists', playlistId]);
        }
    }

    onSearchInput(value: string): void {
        this.search.onSearchInput(value);
    }

    onSearchEnter(value: string): void {
        this.search.onSearchEnter(value);
    }

    openAddPlaylistDialog(): void {
        this.header.openAddPlaylistDialog();
    }

    openCommandPalette(): void {
        this.commandPalette.openCommandPalette(
            this.makeCommandBuilderContext(),
            this.searchQuery()
        );
    }

    toggleLiveSidebar(): void {
        this.header.toggleLiveSidebar();
    }

    goBack(): void {
        this.backNavigation.goBack();
    }

    clearCategoryScope(): void {
        this.search.clearCategoryScope();
    }

    navigateToGlobalFavorites(): void {
        this.header.navigateToGlobalFavorites();
    }

    openDownloadsShortcut(): void {
        this.header.openDownloadsShortcut();
    }

    runHeaderShortcut(): void {
        this.header.runHeaderShortcut();
    }

    openGlobalRecent(): void {
        this.header.openGlobalRecent();
    }

    openPlaylistInfo(): void {
        this.header.openPlaylistInfo();
    }

    openAccountInfo(): void {
        this.header.openAccountInfo();
    }

    openAccountInfoFor(playlist: PlaylistMeta): void {
        this.header.openAccountInfoFor(playlist);
    }

    refreshCurrentPlaylist(): void {
        this.header.refreshCurrentPlaylist();
    }

    private makeCommandBuilderContext(): CommandBuilderContext {
        return {
            route: this.currentRoute(),
            context: this.currentContext(),
            section: this.currentSection(),
            hasActivePlaylist: !!this.activePlaylist(),
            canRefreshPlaylist: this.canRefreshPlaylist(),
            supportsDownloads: this.supportsDownloads,
            showDashboard: this.showDashboard(),
            translate: (key, params) => this.translateText(key, params),
            router: this.router,
            actions: this.commandBuilderActions,
        };
    }

    private readonly commandBuilderActions: CommandBuilderActions = {
        refreshCurrentPlaylist: () => this.refreshCurrentPlaylist(),
        openPlaylistInfo: () => this.openPlaylistInfo(),
        openAccountInfo: () => this.openAccountInfo(),
        navigateToGlobalFavorites: () => this.navigateToGlobalFavorites(),
        openGlobalRecent: () => this.openGlobalRecent(),
        openDownloadsShortcut: () => this.openDownloadsShortcut(),
        openAddPlaylistDialog: (kind) =>
            this.header.openAddPlaylistDialog(kind),
    };

    private translateText(
        key: string,
        params?: Record<string, string | number>
    ): string {
        return this.translate.instant(key, params);
    }
}
