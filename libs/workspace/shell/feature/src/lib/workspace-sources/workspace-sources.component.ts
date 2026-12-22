import { WorkspaceShellXtreamImportService } from '../workspace-shell/services/workspace-shell-xtream-import.service';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    Injector,
    signal,
    untracked,
    viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { ActivatedRoute } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { map } from 'rxjs';
import { PlaylistActions, selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { dialogSize } from '@iptvnator/ui/components';
import {
    keepSourcesChecked,
    SourceStatusService,
    sourceStatusBucket,
} from '@iptvnator/portal/shared/data-access';
import {
    CATALOG_LIST_SEARCH,
    isLiveExternalPlayerSession,
    PORTAL_EXTERNAL_PLAYBACK,
} from '@iptvnator/portal/shared/util';
import {
    PlaylistInfoComponent,
    playlistInfoDialogConfig,
    PlaylistRefreshActionService,
    RecentPlaylistsComponent,
    SourceCleanupDialogComponent,
    SourceRemovalService,
} from '@iptvnator/playlist/shared/ui';
import {
    filterSources,
    PlaylistContextFacade,
    replacementAfterRemoval,
    SourceBucketOf,
    SourcesViewStateService,
} from '@iptvnator/playlist/shared/util';
import {
    DatabaseService,
    injectTranslationTick,
    RuntimeCapabilitiesService,
    SortService,
    SourceActivityService,
} from '@iptvnator/services';
import {
    PlaylistMeta,
    PlaylistUpdateState,
    sourceHealthType,
} from '@iptvnator/shared/interfaces';
import {
    ListSearchFieldComponent,
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
} from '@iptvnator/ui/components';
import {
    WORKSPACE_SHELL_ACTIONS,
    WorkspacePlaylistType,
} from '@iptvnator/workspace/shell/util';
import { AccountFactsService } from './account-facts.service';
import { isAccount, showsAccountPoster } from './account-poster';
import {
    AccountCatalogue,
    AccountPosterComponent,
} from './account-poster.component';
import {
    isSortOptionActive,
    SOURCE_SORT_OPTIONS,
    SourceSortOption,
} from './workspace-sources-sort-options';

const TYPE_TITLE_KEYS = {
    all: 'WORKSPACE.SOURCES.ALL_PLAYLISTS',
    // The bar's tab name, as the old page's title: « Playlists M3U » (T18).
    m3u: 'WORKSPACE.SHELL.BAR.M3U',
    xtream: 'WORKSPACE.SOURCES.XTREAM_PLAYLISTS',
    stalker: 'WORKSPACE.SOURCES.STALKER_PLAYLISTS',
} as const;

/**
 * The Sources page: a 28px title with the visible count, Clean up (desktop,
 * with a count of sources that do not respond) and the sort menu, above the
 * list. The side list's filters live in `SourcesViewStateService`.
 */
@Component({
    selector: 'app-workspace-sources',
    imports: [
        AccountPosterComponent,
        ListSearchFieldComponent,
        MatButtonModule,
        MatDividerModule,
        MatIconModule,
        MatMenuModule,
        MenuItemRadioCheckDirective,
        MenuItemRadioDirective,
        RecentPlaylistsComponent,
        TranslatePipe,
    ],
    templateUrl: './workspace-sources.component.html',
    styleUrl: './workspace-sources.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspaceSourcesComponent {
    private readonly injector = inject(Injector);
    private readonly route = inject(ActivatedRoute);
    private readonly store = inject(Store);
    private readonly translate = inject(TranslateService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly sortService = inject(SortService);
    private readonly statusService = inject(SourceStatusService);
    private readonly removal = inject(SourceRemovalService);
    private readonly viewState = inject(SourcesViewStateService);
    private readonly workspaceActions = inject(WORKSPACE_SHELL_ACTIONS);
    private readonly playback = inject(PORTAL_EXTERNAL_PLAYBACK, {
        optional: true,
    });
    private readonly imports = inject(WorkspaceShellXtreamImportService, {
        optional: true,
    });
    private readonly sourceList = viewChild(RecentPlaylistsComponent);
    private readonly languageTick = injectTranslationTick();

    readonly sortOptions = SOURCE_SORT_OPTIONS;
    readonly showFailingFirst = this.statusService.supportsStatusFilter;
    private readonly currentSort = toSignal(this.sortService.getSortOptions(), {
        requireSync: true,
    });
    readonly searchQuery = toSignal(
        this.route.queryParamMap.pipe(map((params) => params.get('q') ?? '')),
        { initialValue: '' }
    );
    /**
     * Accounts' own field (C200 b, Hugo, 29 Nov 2026 at 18:05: « Q2, oui »):
     * while the bar's magnifier looks through the active account, this one
     * filters the list, by the same `q`. Never on an open account's poster.
     */
    readonly listSearch = inject(CATALOG_LIST_SEARCH);
    readonly showPageSearch = computed(
        () => this.listSearch?.pageField?.() ?? false
    );

    private readonly allPlaylists = this.store.selectSignal(
        selectAllPlaylistsMeta
    );
    private readonly playlists = computed(() => {
        const pending = this.removal.pendingIds();
        return this.allPlaylists().filter((p) => !pending.has(p._id));
    });
    private readonly bucketOf: SourceBucketOf = (playlist) => {
        const status = this.statusService.statusOf(playlist);
        return status ? sourceStatusBucket(status.reachability) : null;
    };

    readonly hasPlaylists = computed(() => this.playlists().length > 0);
    /**
     * « Playlists M3U » (the bar's tab sets the M3U filter), as the old
     * Aurora drew it (T18): its title stays above the empty screen too, and
     * the cards below fill the page's width.
     */
    readonly m3uScreen = computed(() => this.viewState.filter().type === 'm3u');
    readonly showHeader = computed(
        () => this.hasPlaylists() || this.m3uScreen()
    );
    /**
     * Sort and clean need something to act on: on « Playlists M3U », an M3U
     * playlist (an Xtream account alone leaves the empty screen), whatever
     * its state or the search; elsewhere, any source, as before.
     */
    readonly showActions = computed(() => {
        if (!this.m3uScreen()) {
            return this.hasPlaylists();
        }
        const filter = { ...this.viewState.filter(), status: 'all' as const };
        return (
            filterSources(this.playlists(), filter, '', this.bucketOf).length >
            0
        );
    });
    readonly visibleCount = computed(() => {
        const filter = this.viewState.filter();
        return filterSources(
            this.playlists(),
            this.showFailingFirst ? filter : { ...filter, status: 'all' },
            this.searchQuery(),
            this.bucketOf
        ).length;
    });
    readonly title = computed(() => {
        this.languageTick();
        const filter = this.viewState.filter();
        // C91 B: on « Playlists M3U » the status panel is folded, so a status
        // chosen on « Comptes » does not rename the page.
        const key =
            this.showFailingFirst &&
            filter.status === 'bad' &&
            !this.m3uScreen()
                ? 'WORKSPACE.SOURCES.STATUS_BAD'
                : TYPE_TITLE_KEYS[filter.type];
        return this.translate.instant(key);
    });

    readonly canCleanSources = computed(
        () =>
            this.runtime.supportsSourceHealth &&
            this.playlists().some((p) => sourceHealthType(p))
    );
    /** Sources last seen not responding, across every filter. */
    readonly failingCount = computed(
        () => this.playlists().filter((p) => this.bucketOf(p) === 'bad').length
    );

    readonly activeSortLabel = computed(() => {
        this.languageTick();
        const current = this.currentSort();
        const match = this.sortOptions.find((option) =>
            isSortOptionActive(option, current)
        );
        return this.translate.instant(
            match?.translationKey ?? 'HOME.SORT_OPTIONS.NEWEST'
        );
    });
    readonly failingFirst = computed(() => !!this.currentSort().failingFirst);

    /**
     * T19 « Comptes » (`notes/maquettes-validees/comptes.html`, validated by
     * Hugo on 17 Nov 2026 at 13:22): with one Xtream or Stalker account, the
     * tab opens on the account's poster, and on it alone since S2-6 (C167 b,
     * Hugo, 28 Nov 2026 at 21:26: « je veux vraiment comme la maquette »):
     * IPTVnator's list, its header and its filters stay on « Playlists M3U ».
     * The shell folds its left column by the same rule (`showsAccountPoster`).
     */
    readonly posterMode = computed(() =>
        showsAccountPoster(this.allPlaylists(), this.viewState.filter().type)
    );
    private readonly accounts = computed(() =>
        this.playlists().filter(isAccount)
    );
    private readonly chosenAccountId = signal<string | null>(null);
    /**
     * The open account: the card last clicked, else the source IPTVnator has
     * active, else the first account in the library's order.
     */
    readonly openAccount = computed<PlaylistMeta | null>(() => {
        if (!this.posterMode()) return null;
        const accounts = this.accounts();
        const find = (id: string | null | undefined) =>
            id ? accounts.find((account) => account._id === id) : undefined;
        return (
            find(this.chosenAccountId()) ??
            find(this.injector.get(PlaylistContextFacade).activePlaylistId()) ??
            accounts[0] ??
            null
        );
    });
    readonly otherAccounts = computed(() => {
        const open = this.openAccount();
        return open
            ? this.accounts().filter((account) => account._id !== open._id)
            : [];
    });
    /** Préparer re-imports an Xtream catalogue, where IPTVnator can. */
    readonly canPrepareOpen = computed(
        () =>
            !!this.openAccount()?.serverUrl &&
            !!this.runtime.supportsXtreamSqliteDataSource
    );
    /** Held by a refresh, an import or a delete: Préparer and the bin wait. */
    readonly openAccountBusy = computed(() => {
        const open = this.openAccount();
        if (!open) return false;
        const refresh = this.injector.get(PlaylistRefreshActionService);
        return (
            this.injector.get(SourceActivityService).isBusy(open._id) ||
            refresh.isSourceBusy(open._id) ||
            (this.canPrepareOpen() && !refresh.canRefresh(open))
        );
    });
    private readonly counted = signal<{
        readonly id: string;
        readonly counts: AccountCatalogue | 'unknown';
    } | null>(null);
    /**
     * T19d: the open account's catalogue, counted in the app's database; « … »
     * while it counts. Where nothing is stored to count (the web, a Stalker
     * portal, which IPTVnator reads on demand): `unknown`, « — ».
     */
    readonly openCatalogue = computed<AccountCatalogue | 'unknown' | null>(
        () => {
            const open = this.openAccount();
            if (!open) return null;
            if (!this.canPrepareOpen()) return 'unknown';
            const counted = this.counted();
            return counted?.id === open._id ? counted.counts : null;
        }
    );

    constructor() {
        // C188 b: what « Nettoyer les sources inactives » counts comes from
        // the sources' checks, which IPTVnator's list started for the whole
        // library (`keepSourcesChecked`). S2-6 took the list off the poster:
        // there the page keeps every source checked itself, as the list did;
        // elsewhere the list is shown and does it.
        keepSourcesChecked(() => (this.posterMode() ? this.playlists() : []));

        // Each account read once on arrival, again after 30 s at most
        // (`AccountFactsService`); M3U playlists never.
        effect(() => {
            const accounts = this.posterMode() ? this.accounts() : [];
            if (accounts.length === 0) return;
            untracked(
                () => void this.injector.get(AccountFactsService).read(accounts)
            );
        });

        // R3-compte (C206 a): with the switcher gone, a lone account had no
        // way left to become active again — after the active one was deleted
        // (the store clears it), or once an M3U playlist was opened. The
        // poster's account is then the bar's, so Films, Séries and Direct are
        // the poster's. An active account stays until a card changes it; one
        // a refresh, an import or a delete holds waits, as a card does. Not
        // before the library is in: `PlaylistContextFacade` brings the stored
        // one back then, and this must not race it.
        effect(() => {
            const open = this.openAccount();
            if (!open) return;
            const facade = this.injector.get(PlaylistContextFacade);
            if (!facade.allPlaylistsLoaded()) return;
            const activeId = facade.activePlaylistId();
            if (activeId === open._id) return;
            const active = activeId
                ? this.allPlaylists().find((p) => p._id === activeId)
                : undefined;
            if (active && isAccount(active)) return;
            const id = open._id;
            if (
                this.injector.get(SourceActivityService).isBusy(id) ||
                this.injector.get(PlaylistRefreshActionService).isSourceBusy(id)
            ) {
                return;
            }
            untracked(() => facade.activatePlaylist(id));
        });

        // The catalogue counted for each account opened, and again once a
        // Préparer (or an import) lets it go; an answer for an account left
        // in the meantime is dropped.
        effect(() => {
            const open = this.openAccount();
            if (!open || !this.canPrepareOpen() || this.openAccountBusy()) {
                return;
            }
            const id = open._id;
            untracked(
                () =>
                    void this.injector
                        .get(DatabaseService)
                        .countContent(id)
                        .then((counts) => {
                            if (this.openAccount()?._id !== id) return;
                            this.counted.set({
                                id,
                                counts: counts
                                    ? {
                                          movies: counts.movie,
                                          series: counts.series,
                                          live: counts.live,
                                      }
                                    : 'unknown',
                            });
                        })
            );
        });
    }

    /**
     * C206 a (Hugo, 29 Nov 2026 at 20:15): the account switcher leaves the
     * « ⋯ » — a card here is how the account changes now. It opens the
     * account on the poster and makes it the active one, as the switcher
     * did: the bar's Films, Séries and Direct follow it (on this page
     * `selectPlaylist` changes no route). An account a refresh, an import or
     * a delete holds is shown, not made active — the switcher's rule, opening
     * it would race the refresh; another account's refresh holds nothing.
     */
    chooseAccount(account: PlaylistMeta): void {
        this.chosenAccountId.set(account._id);
        const id = account._id;
        if (
            this.injector.get(SourceActivityService).isBusy(id) ||
            this.injector.get(PlaylistRefreshActionService).isSourceBusy(id)
        ) {
            return;
        }
        this.injector.get(PlaylistContextFacade).selectPlaylist(account);
    }

    prepareAccount(account: PlaylistMeta): void {
        this.injector.get(PlaylistRefreshActionService).refresh(account);
    }

    /** IPTVnator's own « Infos du compte » dialog, as the list's Edit. */
    editAccount(account: PlaylistMeta): void {
        this.injector
            .get(MatDialog)
            .open(PlaylistInfoComponent, playlistInfoDialogConfig(account));
    }

    /** Deleted with Undo, as from the list; the active source hands over. */
    removeAccount(account: PlaylistMeta): void {
        if (this.openAccountBusy()) return;
        const next = replacementAfterRemoval(
            this.accounts(),
            account._id,
            (row) => !this.removal.canTakeOver(row._id)
        );
        this.removal.remove(account, next);
    }

    /**
     * C184 a: the open account's delete under way, as IPTVnator's list row
     * showed it before S2-6 (`RecentPlaylistsComponent.busyMessage`): its
     * step, its share, and Stop, which keeps the account.
     */
    readonly openAccountDeleteStep = computed(() => {
        const open = this.openAccount();
        return open ? this.removal.progress.message(open._id) : '';
    });
    readonly openAccountDeleteProgress = computed(() => {
        const open = this.openAccount();
        return open ? this.removal.progress.progress(open._id) : null;
    });
    readonly canStopOpenAccountDelete = computed(() => {
        const open = this.openAccount();
        return !!open && this.removal.progress.canCancel(open._id);
    });

    stopAccountDelete(account: PlaylistMeta): void {
        void this.removal.progress.cancel(account._id);
    }

    isSortActive(option: SourceSortOption): boolean {
        return isSortOptionActive(option, this.currentSort());
    }

    setSortOption(option: SourceSortOption): void {
        this.sortService.setSortOptions({
            ...this.currentSort(),
            by: option.by,
            order: option.order,
        });
    }

    toggleFailingFirst(): void {
        this.sortService.setSortOptions({
            ...this.currentSort(),
            failingFirst: !this.failingFirst(),
        });
    }

    onAddPlaylist(type?: WorkspacePlaylistType): void {
        this.workspaceActions.openAddPlaylistDialog(type);
    }

    openCleanup(): void {
        const dialogs = this.injector.get(MatDialog);
        const refresh = this.injector.get(PlaylistRefreshActionService);
        const activity = this.injector.get(SourceActivityService);
        if (dialogs.getDialogById('source-cleanup')) return;
        dialogs.open(SourceCleanupDialogComponent, {
            ...dialogSize('lg'),
            id: 'source-cleanup',
            data: {
                playlists: this.playlists(),
                current: (id: string) =>
                    this.playlists().find((p) => p._id === id),
                protected: (id: string) =>
                    (isLiveExternalPlayerSession(
                        this.playback?.activeSession()
                    ) &&
                        this.playback?.activeSession()?.contentInfo
                            ?.playlistId === id) ||
                    activity.isBusy(id) ||
                    refresh.isSourceBusy(id) ||
                    !!this.imports?.isSourceBusy(id) ||
                    this.removal.isPending(id) ||
                    !!this.sourceList()?.isRefreshPending(id) ||
                    this.playlists().find((p) => p._id === id)?.updateState ===
                        PlaylistUpdateState.IN_PROGRESS,
                removed: (id: string) =>
                    this.store.dispatch(
                        PlaylistActions.playlistRemovalCommitted({
                            playlistId: id,
                        })
                    ),
            },
        });
    }
}
