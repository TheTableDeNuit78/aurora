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
import { PlaylistActions, selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { PwaXtreamDataSource } from '@iptvnator/portal/xtream/data-access';
import { dialogSize } from '@iptvnator/ui/components';
import {
    keepSourcesChecked,
    SourceStatusService,
    sourceStatusBucket,
} from '@iptvnator/portal/shared/data-access';
import {
    CATALOG_LIST_SEARCH,
    injectListSearchTerm,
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
import { CatalogueCountsMemory } from './catalogue-counts-memory';
import { leaveHiddenM3uPage } from './hidden-m3u-page';
import { keepPosterAccountActive } from './poster-account-activation';
import {
    isCatalogueAsked,
    keepPcCatalogueCounted,
} from './pc-catalogue-counts';
import { PhonePrepareService, phonePrepares } from './phone-prepare.service';
import { isAccount, showsAccountPoster } from './account-poster';
import {
    AccountCatalogue,
    AccountPosterComponent,
} from './account-poster.component';
import { ServerHealthComponent } from './server-health.component';
import {
    isSortOptionActive,
    SOURCE_SORT_OPTIONS,
    SourceSortOption,
} from './workspace-sources-sort-options';

/**
 * The bar's « Comptes » (the account's poster) and « Playlists M3U » (its
 * title, Clean up on the desktop and the sort menu above the cards). IPTVnator's
 * « Sources » page, its counted title and its filters panel, is gone (C577 B,
 * Hugo, 19 Dec 2026 at 01:13: « Écran de source, faut le supprimer. »): without
 * an account, « Comptes » shows the same cards as « Playlists M3U ».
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
        ServerHealthComponent,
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
    readonly searchQuery = injectListSearchTerm(this.route);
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
     * « Playlists M3U », as the old Aurora drew it (T18): its title stays
     * above the empty screen too, and the cards below fill the page's width.
     * « Comptes » shows it too while there is no account but a source to
     * show; with nothing at all, the welcome stands alone.
     */
    readonly m3uScreen = computed(
        () =>
            !this.posterMode() &&
            (this.viewState.type() === 'm3u' || this.hasPlaylists())
    );
    /**
     * Sort and clean need something to act on: on « Playlists M3U », an M3U
     * playlist (an Xtream account alone leaves the empty screen), whatever
     * its state or the search.
     */
    readonly showActions = computed(
        () =>
            filterSources(this.playlists(), this.viewState.type(), '').length >
            0
    );

    readonly canCleanSources = computed(
        () =>
            this.runtime.supportsSourceHealth &&
            this.playlists().some((p) => sourceHealthType(p))
    );
    /** Sources last seen not responding, accounts included. */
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
     * the list and its header stay on « Playlists M3U ». An account whose
     * delete waits for its « Annuler » counts no more: alone, it left the page
     * empty for those 4 s; « Annuler » brings its poster back.
     */
    readonly posterMode = computed(() =>
        showsAccountPoster(this.playlists(), this.viewState.type())
    );
    readonly accounts = computed(() => this.playlists().filter(isAccount));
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
    private readonly phonePrepare = inject(PhonePrepareService);
    /** 4.15: in the phone app, without a PC, it asks the provider itself. */
    readonly phonePrepares = computed(() => {
        const open = this.openAccount();
        return !!open && !this.canPrepareOpen() && phonePrepares(open);
    });
    readonly phonePreparing = computed(() => {
        const open = this.openAccount();
        return !!open && this.phonePrepare.isPreparing(open._id);
    });
    /** Held by a refresh, an import or a delete: Préparer and the bin wait. */
    readonly openAccountBusy = computed(() => {
        const open = this.openAccount();
        if (!open) return false;
        const refresh = this.injector.get(PlaylistRefreshActionService);
        return (
            this.phonePreparing() ||
            this.injector.get(SourceActivityService).isBusy(open._id) ||
            refresh.isSourceBusy(open._id) ||
            (this.canPrepareOpen() && !refresh.canRefresh(open))
        );
    });
    private readonly counted = signal<{
        readonly id: string;
        readonly counts: AccountCatalogue | 'unknown';
    } | null>(null);
    private readonly lastCounts = inject(CatalogueCountsMemory);
    /**
     * T19d: the open account's catalogue, counted in the app's database; its
     * last count while it counts again, « … » the first time. On the phone, an
     * Xtream account's comes from the PC's server (T-TEL-COMPTES-CATALOGUE,
     * `pc-catalogue-counts.ts`), or from the lists the phone app keeps. Where
     * nothing is stored to count (a plain web page, a Stalker portal, which
     * IPTVnator reads on demand): `unknown`, « — ».
     */
    readonly openCatalogue = computed<AccountCatalogue | 'unknown' | null>(
        () => {
            const open = this.openAccount();
            if (!open) return null;
            if (!this.canPrepareOpen() && !isCatalogueAsked(open))
                return 'unknown';
            const counted = this.counted();
            return counted?.id === open._id
                ? counted.counts
                : this.lastCounts.of(open._id);
        }
    );

    constructor() {
        leaveHiddenM3uPage();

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

        // R3-compte (C206 a): the poster's account stays the active one.
        keepPosterAccountActive(
            this.openAccount,
            this.allPlaylists,
            this.injector
        );
        // On the phone, the PC's server gives the catalogue's counts, or the
        // app counts what it keeps.
        keepPcCatalogueCounted(this, this.counted, this.injector);
        effect(() => this.lastCounts.keep(this.counted()));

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
        if (this.phonePrepares()) {
            void this.phonePrepare.prepare(account);
            return;
        }
        this.injector.get(PlaylistRefreshActionService).refresh(account);
    }

    /**
     * Idea 159: the open account goes on with what he had on another one.
     * The box comes with its click: « Comptes » opens without its code.
     */
    async takeOver(from: readonly PlaylistMeta[]): Promise<void> {
        const to = this.openAccount();
        if (!to || this.openAccountBusy()) return;
        const { AccountTakeoverDialogComponent } =
            await import('./account-takeover-dialog.component');
        const dialogs = this.injector.get(MatDialog);
        if (dialogs.getDialogById('account-takeover')) return;
        dialogs.open(AccountTakeoverDialogComponent, {
            ...dialogSize('lg'),
            id: 'account-takeover',
            data: {
                to,
                from,
                // 4.69: in the phone app, his things are on the phone.
                ...(this.phonePrepares() && {
                    phone: this.injector.get(PwaXtreamDataSource),
                }),
            },
        });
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
