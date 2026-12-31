import { computed, inject, Injectable } from '@angular/core';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import {
    DownloadsService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { phoneApp } from '@iptvnator/shared/interfaces';
import { WorkspaceShellHeaderService } from './workspace-shell-header.service';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellSearchService } from './workspace-shell-search.service';
import { WorkspaceShellXtreamImportService } from './workspace-shell-xtream-import.service';

@Injectable()
export class WorkspaceShellFacade {
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly downloadsService = inject(DownloadsService);
    private readonly routeState = inject(WorkspaceShellRouteStateService);
    private readonly search = inject(WorkspaceShellSearchService);
    private readonly header = inject(WorkspaceShellHeaderService);
    private readonly xtreamImport = inject(WorkspaceShellXtreamImportService);
    private readonly backNavigation = inject(WorkspaceBackNavigationService);

    // No shortcut of its own any more: ⌘K opened the command palette, gone
    // for good (Hugo, 14 Dec 2026 at 13:28, C546: « De commande, on peut le
    // supprimer aussi » — 3R-PALETTE-CTRL-K-SUPPRIMER-F1), each of its
    // commands having its door in the app; ⌘P opened the account switcher of
    // « ⋯ », gone with it (Hugo, 29 Nov 2026 at 20:42, C215 a).

    readonly playlists = this.routeState.playlists;
    readonly hasNoPlaylists = this.routeState.hasNoPlaylists;
    /** What the bar's field shows: on Films and Series, its own (C61 1 B). */
    readonly searchQuery = this.search.barQuery;
    readonly currentUrl = this.routeState.currentUrl;
    readonly showDashboard = this.routeState.showDashboard;
    readonly currentContext = this.routeState.currentContext;
    readonly currentSection = this.routeState.currentSection;
    readonly isDashboardRoute = this.routeState.isDashboardRoute;
    readonly isSettingsRoute = this.routeState.isSettingsRoute;
    readonly contextPanel = this.routeState.contextPanel;
    private readonly panelFolded = computed(
        () => !!this.header.headerShortcut()?.hidesContextPanel?.()
    );
    readonly showContextPanel = computed(
        () => this.routeState.showContextPanel() && !this.panelFolded()
    );
    readonly hasContextPanelContent = computed(
        () => this.routeState.hasContextPanelContent() && !this.panelFolded()
    );
    readonly showXtreamImportOverlay =
        this.xtreamImport.showAuroraLoadingScreen;
    /**
     * The account at work, in the bar (idea 111). In the phone app, silent
     * while « Rafraîchir » turns: one sign, never two (Hugo, 30 Dec 2026 at
     * 15:09: « soit l'un soit l'autre quoi faut pas faire les 2 »).
     */
    readonly workRing = computed(() =>
        phoneApp() !== null && this.header.isRefreshingPlaylist()
            ? null
            : this.xtreamImport.workRing()
    );
    readonly searchCapability = this.search.searchCapability;
    readonly canUseSearch = this.search.canUseSearch;
    readonly searchPlaceholder = this.search.searchPlaceholder;
    readonly searchStatusLabel = this.search.searchStatusLabel;
    readonly headerShortcut = this.header.headerShortcut;
    readonly canRefreshPlaylist = this.header.canRefreshPlaylist;
    readonly isRefreshingPlaylist = this.header.isRefreshingPlaylist;
    readonly headerSidebarToggle = this.header.headerSidebarToggle;
    readonly activeDownloadsCount = computed(() =>
        this.supportsDownloads ? this.downloadsService.activeCount() : 0
    );

    get isElectron(): boolean {
        return this.runtime.isElectron;
    }

    get supportsDownloads(): boolean {
        return this.runtime.supportsDownloads;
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

    openLoadingScreen(): void {
        this.xtreamImport.openLoadingScreen();
    }

    toggleLiveSidebar(): void {
        this.header.toggleLiveSidebar();
    }

    goBack(): void {
        this.backNavigation.goBack();
    }

    runHeaderShortcut(): void {
        this.header.runHeaderShortcut();
    }

    refreshCurrentPlaylist(): void {
        this.header.refreshCurrentPlaylist();
    }
}
