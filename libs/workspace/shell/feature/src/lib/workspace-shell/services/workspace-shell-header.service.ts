import { computed, inject, Injectable } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { injectTranslationTick } from '@iptvnator/services';
import { PlaylistRefreshActionService } from '@iptvnator/playlist/shared/ui';
import {
    LiveLayoutSidebarStateService,
    resolveRouteLiveSidebarSurface,
    WorkspaceHeaderAction,
    WorkspaceHeaderContextService,
} from '@iptvnator/portal/shared/util';
import { WORKSPACE_SHELL_ACTIONS } from '@iptvnator/workspace/shell/util';
import {
    PhonePrepareService,
    phonePrepares,
} from '../../workspace-sources/phone-prepare.service';
import { WorkspaceHeaderSidebarToggle } from './helpers/workspace-shell-constants';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellXtreamImportService } from './workspace-shell-xtream-import.service';

@Injectable()
export class WorkspaceShellHeaderService {
    private readonly workspaceActions = inject(WORKSPACE_SHELL_ACTIONS);
    private readonly translate = inject(TranslateService);
    private readonly routeState = inject(WorkspaceShellRouteStateService);
    private readonly headerContext = inject(WorkspaceHeaderContextService);
    private readonly playlistRefreshAction = inject(
        PlaylistRefreshActionService
    );
    private readonly phonePrepare = inject(PhonePrepareService);
    private readonly liveSidebar = inject(LiveLayoutSidebarStateService);
    private readonly xtreamImport = inject(WorkspaceShellXtreamImportService);

    private readonly languageTick = injectTranslationTick();

    readonly headerShortcut = computed<WorkspaceHeaderAction | null>(() => {
        const context = this.routeState.currentContext();
        const action = this.headerContext.action();

        if (!action || !context) {
            return null;
        }
        const owner = action.owner;
        if (!owner) return context.provider === 'playlists' ? action : null;
        return owner.provider === context.provider &&
            owner.playlistId === context.playlistId &&
            owner.section === this.routeState.currentSection()
            ? action
            : null;
    });
    /**
     * The live rail of the current route, when the route renders one itself.
     * The header toggle needs a rail that exists in both states; collection
     * pages keep their own toggle beside the live/movies/series switch.
     */
    private readonly liveSidebarSurface = computed(() =>
        resolveRouteLiveSidebarSurface(
            this.routeState.currentContext()?.provider,
            this.routeState.currentSection()
        )
    );
    readonly headerSidebarToggle =
        computed<WorkspaceHeaderSidebarToggle | null>(() => {
            this.languageTick();

            if (this.headerShortcut()?.hidesContextPanel?.()) return null;

            const surface = this.liveSidebarSurface();
            if (!surface || surface === this.liveSidebar.withoutList()) {
                return null;
            }

            const collapsed = this.liveSidebar.isCollapsedFor(surface)();
            return {
                expanded: !collapsed,
                tooltip: this.translateText('LAYOUT.TOGGLE_SIDEBAR_TOOLTIP'),
                ariaLabel: this.translateText(
                    collapsed
                        ? 'LAYOUT.SHOW_CHANNELS_LIST'
                        : 'LAYOUT.HIDE_CHANNELS_LIST'
                ),
            };
        });
    /**
     * The account the phone app updates itself, without a PC: its
     * « Rafraîchir » is « Préparer » of « Comptes » (Hugo, 28 Dec 2026, #3070:
     * « remet rafraichir dans le tel serie et films stp »). `null`: the PC's way.
     */
    private readonly phoneAccount = computed(() => {
        const playlist = this.routeState.activePlaylist();
        return playlist && phonePrepares(playlist) ? playlist : null;
    });
    readonly canRefreshPlaylist = computed(() => {
        const phone = this.phoneAccount();
        return phone
            ? !this.phonePrepare.isPreparing(phone._id) &&
                  !this.playlistRefreshAction.isBlocked(phone._id) &&
                  // Its lists are already on their way (the bar's ring).
                  !this.xtreamImport.isSourceBusy(phone._id)
            : this.playlistRefreshAction.canRefresh(
                  this.routeState.activePlaylist()
              );
    });
    /** True while a playlist refresh runs (Films' "Refresh" spins). */
    readonly isRefreshingPlaylist = computed(() => {
        const phone = this.phoneAccount();
        return phone
            ? this.phonePrepare.isPreparing(phone._id)
            : this.playlistRefreshAction.isRefreshing();
    });

    openAddPlaylistDialog(): void {
        this.workspaceActions.openAddPlaylistDialog();
    }

    toggleLiveSidebar(): void {
        const surface = this.liveSidebarSurface();
        if (surface) {
            this.liveSidebar.toggle(surface);
        }
    }

    runHeaderShortcut(): void {
        this.headerShortcut()?.run();
    }

    refreshCurrentPlaylist(): void {
        const playlist = this.routeState.activePlaylist();

        if (!playlist || !this.canRefreshPlaylist()) {
            return;
        }

        if (this.phoneAccount()) void this.phonePrepare.prepare(playlist);
        else this.playlistRefreshAction.refresh(playlist);
    }

    private translateText(
        key: string,
        params?: Record<string, string | number>
    ): string {
        return this.translate.instant(key, params);
    }
}
