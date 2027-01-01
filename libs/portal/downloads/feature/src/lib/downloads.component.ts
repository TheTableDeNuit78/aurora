import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { ActivatedRoute, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    selectAllPlaylistsMeta,
    selectPlaylistsLoadFailed,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import {
    type DownloadItem,
    DownloadQueueOrderService,
    downloadsOnPhone,
    DownloadsService,
    injectByteSizeText,
    injectTranslationTick,
} from '@iptvnator/services';
import { EmptyStateComponent } from '@iptvnator/playlist/shared/ui';
import {
    CATALOG_LIST_SEARCH,
    PORTAL_SHELL_ACTIONS,
    PortalCollectionContextService,
    buildStandardCollectionCategories,
    createPortalCollectionContext,
    injectListSearchTerm,
    queryParamSignal,
    withPlayOnArrival,
} from '@iptvnator/portal/shared/util';
import { provideWorkspaceSheetPrefetch } from '@iptvnator/portal/xtream/data-access';
import {
    playsOnItsSheet,
    type XtreamCategory,
} from '@iptvnator/shared/interfaces';
import { map, take } from 'rxjs';
import type {
    DownloadActionResult,
    DownloadItemAction,
} from './download-actions';
import { DownloadLibraryNavigationService } from './download-library-navigation.service';
import { splitDownloadFolder } from './download-folder-path';
import { injectFreeBytes, LOW_SPACE_BYTES } from './download-free-space';
import { DownloadManagerActionsService } from './download-manager-actions.service';
import { DownloadRelocationActionsService } from './download-relocation-actions.service';
import { reloadListsOnTabOrFocus } from './downloads-list-refresh';
import { type DownloadsTab, DownloadsTabs } from './downloads-tabs';
import {
    type DownloadSeriesCardViewModel,
    buildDownloadManagerViewModel,
    normalizeDownloadFilter,
} from './download-manager.viewmodel';
import { DownloadDiskTabComponent } from './library/download-disk-tab.component';
import { PcLibraryTabComponent } from './pc-library/pc-library-tab.component';
import { DownloadRelocationBarComponent } from './library/download-relocation-bar.component';
import {
    type LibraryRescanState,
    runLibraryRescan,
} from './library/library-rescan';
import { DownloadQueueComponent } from './download-queue.component';
import { DownloadedSeriesDialogComponent } from './downloaded-series-dialog.component';
import { DownloadThroughputPanelComponent } from './throughput/download-throughput-panel.component';
import { DownloadSpeedTestComponent } from './throughput/download-speed-test.component';
import type { DownloadRateReader } from './throughput/download-rate-line.component';
import { dialogSize } from '@iptvnator/ui/components/dialog-size';
import { ListSearchFieldComponent } from '@iptvnator/ui/components';

const FILTER_KEYS = {
    all: 'DOWNLOADS.FILTER.ALL',
    movie: 'DOWNLOADS.FILTER.MOVIES',
    series: 'DOWNLOADS.FILTER.SERIES',
    inProgress: 'DOWNLOADS.FILTER.IN_PROGRESS',
} as const;

@Component({
    selector: 'app-downloads',
    templateUrl: './downloads.component.html',
    styleUrl: './downloads.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [
        DownloadLibraryNavigationService,
        DownloadManagerActionsService,
        DownloadRelocationActionsService,
        provideWorkspaceSheetPrefetch(),
    ],
    imports: [
        DownloadDiskTabComponent,
        DownloadQueueComponent,
        DownloadRelocationBarComponent,
        DownloadThroughputPanelComponent,
        DownloadSpeedTestComponent,
        EmptyStateComponent,
        ListSearchFieldComponent,
        MatDialogModule,
        MatIcon,
        MatTooltip,
        PcLibraryTabComponent,
        TranslatePipe,
    ],
})
export class DownloadsComponent {
    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
    private readonly store = inject(Store);
    private readonly collectionCtx = inject(PortalCollectionContextService);
    private readonly dialog = inject(MatDialog);
    protected readonly navigation = inject(DownloadLibraryNavigationService);
    private readonly actions = inject(DownloadManagerActionsService);
    /** « Déplacer vers… » and « Retrouver… » (idea 145). */
    readonly relocation = inject(DownloadRelocationActionsService);
    private readonly translate = inject(TranslateService);
    private readonly shellActions = inject(PORTAL_SHELL_ACTIONS);
    private readonly destroyRef = inject(DestroyRef);
    readonly downloadsService = inject(DownloadsService);

    readonly pendingIds = this.actions.pendingIds;
    /** 4-22: ↑ ↓ and « Télécharger en premier » (an Electron that knows them). */
    private readonly queueOrder = inject(DownloadQueueOrderService);
    readonly canMove = computed(() => this.queueOrder.canMove());
    readonly waitsBehindActive = this.actions.waitsBehindActive;
    readonly isClearing = this.actions.isClearing;
    readonly downloadFolder = this.downloadsService.downloadFolder;
    readonly downloadFolderParts = computed(() =>
        splitDownloadFolder(this.downloadFolder())
    );
    readonly isAvailable = this.downloadsService.isAvailable;
    /** No folder, no other player, no recycle bin there. */
    protected readonly onPhone = downloadsOnPhone();
    private readonly sizeText = injectByteSizeText();
    private readonly freeBytes = injectFreeBytes();
    /** Idea 132: « 349,6 Go » free beside the folder; null when unknown. */
    readonly freeSpace = computed(() => {
        const bytes = this.freeBytes();
        return bytes === null
            ? null
            : { size: this.sizeText(bytes), low: bytes < LOW_SPACE_BYTES };
    });
    /** The live rate, its curve, the record and the session total. */
    readonly throughput = this.downloadsService.throughput.snapshot;
    /** Each running card's rate and time left, refreshed every second. */
    readonly rateOf: DownloadRateReader = (item) =>
        this.downloadsService.throughput.line(item);
    readonly isLoadingDownloads = this.downloadsService.isLoadingDownloads;
    readonly hasLoadedDownloads = this.downloadsService.hasLoadedDownloads;
    readonly playlistId = toSignal(
        this.route.paramMap.pipe(map((params) => params.get('id') ?? '')),
        { initialValue: this.route.snapshot.params['id'] ?? '' }
    );
    readonly searchTerm = injectListSearchTerm(this.route);
    /**
     * The page's own field (C200 b, Hugo, 29 Nov 2026 at 18:05: « Q2, oui »):
     * while the bar's magnifier looks through the whole account, this one
     * filters the page's list, by the same `q`. Outside the shell, none.
     */
    readonly listSearch = inject(CATALOG_LIST_SEARCH);
    readonly showPageSearch = computed(
        () => this.listSearch?.pageField?.() ?? false
    );
    /**
     * `?serie=<id>`: a downloaded series picked in the magnifier's results
     * (C202 Qb b, Hugo, 29 Nov 2026 at 18:09: « Qb B ») — its episodes'
     * window opens, as the series' row opens it here.
     */
    readonly seriesParam = queryParamSignal(this.route, 'serie', (value) => {
        const id = Number(value);
        return Number.isSafeInteger(id) && id > 0 ? id : null;
    });
    readonly routeFilter = queryParamSignal(this.route, 'filter', (value) =>
        normalizeDownloadFilter(value)
    );
    /** Its tabs (C205 b): `downloads-tabs.ts`. */
    protected readonly tabs = new DownloadsTabs(
        this.route,
        this.router,
        () => this.model().tabCounts,
        () => this.libraryLoaded(),
        () => this.isAvailable()
    );
    readonly tab = this.tabs.tab;
    readonly hasScopedActive = this.tabs.hasActive;
    /** The disk tab waits for the downloads and the sources. */
    readonly libraryLoaded = computed(
        () => this.playlistsLoaded() && !this.showDownloadSkeleton()
    );
    /**
     * The accounts the app already holds: asked of the database again, they
     * kept the page on its skeleton at each visit (5-AUTRES-ECRANS-F1).
     */
    readonly playlistItems = this.store.selectSignal(selectAllPlaylistsMeta);
    private readonly playlistsRead = this.store.selectSignal(
        selectPlaylistsLoadingFlag
    );
    private readonly playlistsFailed = this.store.selectSignal(
        selectPlaylistsLoadFailed
    );
    readonly languageChange = injectTranslationTick();
    /** Kept during a reload; after a failed one, the files still show. */
    readonly playlistsLoaded = computed(
        () =>
            this.playlistsRead() ||
            this.playlistsFailed() ||
            this.playlistItems().length > 0
    );
    readonly hasNoPlaylists = computed(
        () => this.playlistsRead() && this.playlistItems().length === 0
    );
    readonly availablePlaylistIds = computed(
        () => new Set(this.playlistItems().map(({ _id }) => _id))
    );
    readonly selectedCategoryId = this.collectionCtx.selectedCategoryId;
    readonly model = computed(() =>
        buildDownloadManagerViewModel({
            downloads: this.actions.staying(this.downloadsService.downloads()),
            playlists: this.playlistItems(),
            scopePlaylistId: this.playlistId() || undefined,
            filter: this.selectedCategoryId(),
            searchTerm: this.searchTerm(),
        })
    );
    /** The library's Rescan: idle, checking the disk, or just checked. */
    readonly rescanState = signal<LibraryRescanState>('idle');
    readonly categories = computed(() => this.buildCategories());
    readonly collectionContext = createPortalCollectionContext({
        ctx: this.collectionCtx,
        categories: this.categories,
    });
    readonly hasScopedDownloads = computed(
        () => this.model().scopedItems.length > 0
    );
    readonly hasVisibleDownloads = computed(() => {
        const model = this.model();
        return model.active.length + model.attention.length > 0;
    });
    /** A list read as empty stays so while it is read again, no flash. */
    readonly showDownloadSkeleton = computed(
        () =>
            !this.hasScopedDownloads() &&
            (!this.hasLoadedDownloads() ||
                (this.isLoadingDownloads() &&
                    !this.downloadsService.hasAuthoritativeDownloadList()))
    );
    readonly skeletonItems = Array.from({ length: 6 }, (_, index) => index);
    readonly skeletonCards = Array.from({ length: 5 }, (_, index) => index);

    constructor() {
        // On open, on a tab change and when the window comes back (see
        // downloads-list-refresh.ts).
        reloadListsOnTabOrFocus(this.downloadsService);
        effect(() => {
            const routeFilter = this.routeFilter();
            untracked(() => this.collectionContext.setCategoryId(routeFilter));
        });
        // `?serie=`: once its series is in the list, its window opens and the
        // parameter leaves the address, so Back or a reload never reopens it.
        let openedSeriesId: number | null = null;
        effect(() => {
            const seriesId = this.seriesParam();
            if (seriesId === null) {
                openedSeriesId = null;
                return;
            }
            // The list can change before the address does: one window.
            if (seriesId === openedSeriesId) return;
            const group = this.downloadedSeries(seriesId);
            if (!group) return;
            openedSeriesId = seriesId;
            untracked(() => {
                this.openDownloadedSeries(group);
                void this.router.navigate([], {
                    relativeTo: this.route,
                    queryParams: { serie: null },
                    queryParamsHandling: 'merge',
                    replaceUrl: true,
                });
            });
        });
        effect(() => {
            const selectedFilter = normalizeDownloadFilter(
                this.selectedCategoryId()
            );
            if (selectedFilter === this.routeFilter()) {
                return;
            }
            void this.router.navigate([], {
                relativeTo: this.route,
                queryParams: {
                    filter: selectedFilter === 'all' ? null : selectedFilter,
                },
                queryParamsHandling: 'merge',
                replaceUrl: true,
            });
        });
    }

    /** « Rescanner »: re-reads the list, so each file is checked on disk. */
    rescanLibrary(): Promise<void> {
        return runLibraryRescan(this.rescanState, this.downloadsService);
    }

    chooseTab(tab: DownloadsTab): void {
        this.tabs.choose(tab);
    }

    setFilter(filter: string): void {
        this.collectionContext.setCategoryId(normalizeDownloadFilter(filter));
    }

    addPlaylist(): void {
        this.shellActions.openAddPlaylistDialog();
    }

    goToSources(): void {
        void this.router.navigate(['/workspace', 'sources']);
    }

    async changeFolder(): Promise<void> {
        await this.downloadsService.selectFolder();
    }

    async runAction(action: DownloadItemAction): Promise<DownloadActionResult> {
        const { item, type } = action;
        // Idea 130: the app's own player is on the offline sheet.
        if (type === 'play' && playsOnItsSheet(item)) {
            this.openOfflineDetail(item, true);
            return 'ignored';
        }
        return this.actions.run(action);
    }

    /**
     * The « Bibliothèque » list's bar, « Retirer du disque » (C66 3 B): the
     * chosen files, one confirmation that lists them, then deleted.
     */
    removeLibraryItems(items: readonly DownloadItem[]): void {
        this.actions.removeFromDisk(items);
    }

    readonly retryAll = (items: readonly DownloadItem[]) =>
        this.actions.retryAll(items);

    clearFinished(): void {
        this.actions.clearFinished(this.playlistId() || undefined);
    }

    /** The series row for `?serie=`: this account's when the page has one. */
    private downloadedSeries(
        seriesXtreamId: number
    ): DownloadSeriesCardViewModel | undefined {
        const playlistId = this.playlistId();
        return this.model().disk.find(
            (entity): entity is DownloadSeriesCardViewModel =>
                entity.kind === 'series' &&
                entity.seriesXtreamId === seriesXtreamId &&
                (!playlistId || entity.representative.playlistId === playlistId)
        );
    }

    openDownloadedSeries(group: DownloadSeriesCardViewModel): void {
        const liveMembers = computed(
            () =>
                this.model().disk.find(
                    (entity): entity is DownloadSeriesCardViewModel =>
                        entity.kind === 'series' && entity.key === group.key
                )?.members ?? []
        );
        const ref = this.dialog.open(DownloadedSeriesDialogComponent, {
            ...dialogSize('lg'),
            data: group,
        });
        ref.componentRef?.setInput('members', liveMembers);
        ref.componentRef?.setInput('pendingIds', this.pendingIds);
        const actionSubscription = ref.componentInstance.itemAction.subscribe(
            (action) => {
                // Idea 130: the sheet that plays it opens under this dialog.
                if (action.type === 'play' && playsOnItsSheet(action.item)) {
                    ref.close();
                }
                void this.runAction(action);
            }
        );
        const cleanup = () => actionSubscription.unsubscribe();
        ref.afterClosed()
            .pipe(take(1), takeUntilDestroyed(this.destroyRef))
            .subscribe(cleanup);
        this.destroyRef.onDestroy(cleanup);
    }

    openOfflineDetail(item: DownloadItem, plays = false): void {
        if (item.contentType === 'catchup' && !playsOnItsSheet(item)) {
            void this.actions.run({ type: 'play', item });
            return;
        }
        if (this.pendingIds().has(item.id)) {
            return;
        }
        // The way back is `returnUrl`, which keeps the tab (`view=`).
        const state = { returnUrl: this.router.url };
        void this.router.navigate([String(item.id)], {
            relativeTo: this.route,
            state: plays ? withPlayOnArrival(state) : state,
        });
    }

    async openInLibrary(item: DownloadItem): Promise<void> {
        if (item.contentType === 'catchup') return;
        if (this.pendingIds().has(item.id)) {
            return;
        }
        if (!this.availablePlaylistIds().has(item.playlistId)) {
            this.actions.showMessage('DOWNLOADS.SOURCE_PLAYLIST_MISSING', 3000);
            return;
        }
        if (!this.navigation.canOpen(item, this.availablePlaylistIds())) {
            return;
        }
        if (!(await this.navigation.open(item))) {
            this.actions.showActionError();
        }
    }

    private buildCategories(): XtreamCategory[] {
        this.languageChange();
        const counts = this.model().counts;
        const categories = buildStandardCollectionCategories({
            labels: {
                all: this.translate.instant(FILTER_KEYS.all),
                movie: this.translate.instant(FILTER_KEYS.movie),
                live: '',
                series: this.translate.instant(FILTER_KEYS.series),
            },
            counts,
        });
        categories.push({
            id: 4,
            category_id: 'in-progress',
            category_name: this.translate.instant(FILTER_KEYS.inProgress),
            count: counts.inProgress,
            parent_id: 0,
        });
        return categories;
    }
}
