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
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
    type DownloadItem,
    DownloadsService,
    PlaylistsService,
    type RecordingItem,
    RecordingsService,
    SettingsStore,
    injectTranslationTick,
} from '@iptvnator/services';
import { EmptyStateComponent } from '@iptvnator/playlist/shared/ui';
import {
    CATALOG_LIST_SEARCH,
    PORTAL_SHELL_ACTIONS,
    PortalCollectionContextService,
    buildStandardCollectionCategories,
    createPortalCollectionContext,
    queryParamSignal,
} from '@iptvnator/portal/shared/util';
import type { Playlist, XtreamCategory } from '@iptvnator/shared/interfaces';
import { map, startWith, take } from 'rxjs';
import type {
    DownloadActionResult,
    DownloadItemAction,
} from './download-actions';
import { DownloadLibraryNavigationService } from './download-library-navigation.service';
import type { LibraryRescanState } from './download-library.component';
import { detailTabParams } from './download-detail-tab-params';
import { splitDownloadFolder } from './download-folder-path';
import { DownloadManagerActionsService } from './download-manager-actions.service';
import { reloadListsOnTabOrFocus } from './downloads-list-refresh';
import { type DownloadsTab, DownloadsTabs } from './downloads-tabs';
import {
    type DownloadSeriesCardViewModel,
    buildDownloadManagerViewModel,
    normalizeDownloadFilter,
} from './download-manager.viewmodel';
import { DownloadDiskTabComponent } from './library/download-disk-tab.component';
import { runLibraryRescan } from './library/library-rescan';
import { DownloadQueueComponent } from './download-queue.component';
import { DownloadedSeriesDialogComponent } from './downloaded-series-dialog.component';
import type {
    RecordingActionResult,
    RecordingItemAction,
} from './recording-actions';
import { RecordingLibraryComponent } from './recording-library.component';
import { RecordingListComponent } from './recording-list.component';
import { RecordingManagerActionsService } from './recording-manager-actions.service';
import { buildRecordingManagerViewModel } from './recording-manager.viewmodel';
import { RecordingQueueComponent } from './recording-queue.component';
import { RecordingsEmptyComponent } from './recordings-empty/recordings-empty.component';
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
    recording: 'DOWNLOADS.FILTER.RECORDINGS',
} as const;

/** Cadence for refreshing the live file size of an active recording. */
const ACTIVE_RECORDING_REFRESH_MS = 15_000;

@Component({
    selector: 'app-downloads',
    templateUrl: './downloads.component.html',
    styleUrl: './downloads.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [
        DownloadLibraryNavigationService,
        DownloadManagerActionsService,
        RecordingManagerActionsService,
    ],
    imports: [
        DownloadDiskTabComponent,
        DownloadQueueComponent,
        DownloadThroughputPanelComponent,
        DownloadSpeedTestComponent,
        EmptyStateComponent,
        ListSearchFieldComponent,
        MatDialogModule,
        MatIcon,
        MatTooltip,
        RecordingLibraryComponent,
        RecordingListComponent,
        RecordingQueueComponent,
        RecordingsEmptyComponent,
        TranslatePipe,
    ],
})
export class DownloadsComponent {
    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
    private readonly playlistsService = inject(PlaylistsService);
    private readonly collectionCtx = inject(PortalCollectionContextService);
    private readonly dialog = inject(MatDialog);
    private readonly navigation = inject(DownloadLibraryNavigationService);
    private readonly actions = inject(DownloadManagerActionsService);
    private readonly translate = inject(TranslateService);
    private readonly shellActions = inject(PORTAL_SHELL_ACTIONS);
    private readonly destroyRef = inject(DestroyRef);
    readonly downloadsService = inject(DownloadsService);
    readonly recordingsService = inject(RecordingsService);
    private readonly recordingActions = inject(RecordingManagerActionsService);
    private readonly settings = inject(SettingsStore);

    readonly pendingIds = this.actions.pendingIds;
    readonly isClearing = this.actions.isClearing;
    readonly downloadFolder = this.downloadsService.downloadFolder;
    readonly downloadFolderParts = computed(() =>
        splitDownloadFolder(this.downloadFolder())
    );
    readonly isAvailable = this.downloadsService.isAvailable;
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
    readonly searchTerm = queryParamSignal(this.route, 'q', (value) =>
        (value ?? '').trim()
    );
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
    /** « En cours » and « Sur le disque » (C205 b): `downloads-tabs.ts`. */
    private readonly tabs = new DownloadsTabs(
        this.route,
        this.router,
        () => ({
            ...this.model().tabCounts,
            recordings: this.recordingModel().listCount,
        }),
        () => this.libraryLoaded()
    );
    readonly tab = this.tabs.tab;
    readonly diskTab = this.tabs.diskTab;
    readonly activeTabCount = this.tabs.activeCount;
    readonly hasScopedActive = this.tabs.hasActive;
    /** The disk tab waits for the downloads and the sources. */
    readonly libraryLoaded = computed(
        () => this.playlistsLoaded() && !this.showDownloadSkeleton()
    );
    readonly playlists = toSignal(
        this.playlistsService.getAllPlaylists().pipe(startWith(null)),
        { initialValue: null as Playlist[] | null }
    );
    readonly languageChange = injectTranslationTick();
    readonly playlistItems = computed(() => this.playlists() ?? []);
    readonly playlistsLoaded = computed(() => this.playlists() !== null);
    readonly hasNoPlaylists = computed(
        () => this.playlistsLoaded() && this.playlistItems().length === 0
    );
    readonly availablePlaylistIds = computed(
        () => new Set(this.playlistItems().map(({ _id }) => _id))
    );
    readonly selectedCategoryId = this.collectionCtx.selectedCategoryId;
    readonly model = computed(() =>
        buildDownloadManagerViewModel({
            downloads: this.downloadsService.downloads(),
            playlists: this.playlistItems(),
            scopePlaylistId: this.playlistId() || undefined,
            filter: this.selectedCategoryId(),
            searchTerm: this.searchTerm(),
        })
    );
    readonly recordingsAvailable = this.recordingsService.isAvailable;
    readonly recordingPendingIds = this.recordingActions.pendingIds;
    readonly recordingModel = computed(() =>
        buildRecordingManagerViewModel({
            recordings: this.recordingsAvailable()
                ? this.recordingsService.recordings()
                : [],
            scheduled: this.recordingsService.scheduled(),
            scopePlaylistId: this.playlistId() || undefined,
            filter: this.selectedCategoryId(),
            searchTerm: this.searchTerm(),
        })
    );
    /** The recordings folder from Settings (empty: the system Downloads). */
    readonly recordingFolder = computed(
        () => this.settings.recordingFolder?.() ?? ''
    );
    /**
     * The bar's « Enregistrements » tab (T17): the old Aurora's screen, its
     * title alone — no folder, throughput nor chips — then one column.
     */
    readonly recordingsView = computed(
        () =>
            this.recordingsAvailable() &&
            this.selectedCategoryId() === 'recording'
    );
    /** Nothing recorded in this scope: say how to record, like the old. */
    readonly showRecordingsEmpty = computed(
        () => this.recordingsView() && this.recordingModel().listCount === 0
    );
    /** The library's Rescan: idle, checking the disk, or just checked. */
    readonly rescanState = signal<LibraryRescanState>('idle');
    /**
     * Header badge and All chip must count everything the page can list —
     * otherwise a manager holding only recordings reads "All 0" and an active
     * recording never reaches the active-count badge.
     */
    readonly activeCount = computed(
        () => this.model().activeCount + this.recordingModel().active.length
    );
    readonly categories = computed(() => this.buildCategories());
    readonly collectionContext = createPortalCollectionContext({
        ctx: this.collectionCtx,
        categories: this.categories,
    });
    readonly hasScopedDownloads = computed(
        () =>
            this.model().scopedItems.length > 0 ||
            this.recordingModel().listCount > 0
    );
    readonly hasVisibleDownloads = computed(() => {
        const model = this.model();
        return (
            model.active.length +
                model.attention.length +
                this.recordingModel().visibleCount >
            0
        );
    });
    readonly showDownloadSkeleton = computed(
        () =>
            !this.hasScopedDownloads() &&
            (!this.hasLoadedDownloads() || this.isLoadingDownloads())
    );
    readonly skeletonItems = Array.from({ length: 6 }, (_, index) => index);
    readonly skeletonCards = Array.from({ length: 5 }, (_, index) => index);

    constructor() {
        // On open, on a tab change and when the window comes back (see
        // downloads-list-refresh.ts).
        reloadListsOnTabOrFocus(this.downloadsService, this.recordingsService);
        // Live file-size for an active recording: the backend only pings on
        // transitions, so a modest poll keeps the growing size honest.
        effect((onCleanup) => {
            if (this.recordingModel().active.length === 0) {
                return;
            }
            const intervalId = window.setInterval(
                () => void this.recordingsService.loadRecordings(),
                ACTIVE_RECORDING_REFRESH_MS
            );
            onCleanup(() => window.clearInterval(intervalId));
        });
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

    goToDashboard(): void {
        void this.router.navigate(['/workspace', 'dashboard']);
    }

    async changeFolder(): Promise<void> {
        await this.downloadsService.selectFolder();
    }

    formatBytes(bytes: number): string {
        if (!Number.isFinite(bytes) || bytes <= 0) {
            return '0 B';
        }
        return this.downloadsService.formatBytes(bytes);
    }

    async runAction(action: DownloadItemAction): Promise<DownloadActionResult> {
        return this.actions.run(action);
    }

    /**
     * The « Bibliothèque » list's bar, « Retirer du disque » (C66 3 B): the
     * chosen files, one confirmation that lists them, then deleted.
     */
    removeLibraryItems(items: readonly DownloadItem[]): void {
        this.actions.removeFromDisk(items);
    }

    async runRecordingAction(
        action: RecordingItemAction
    ): Promise<RecordingActionResult> {
        return this.recordingActions.run(action);
    }

    openRecordingDetail(item: RecordingItem): void {
        if (this.recordingPendingIds().has(item.id)) {
            return;
        }
        // Recordings have a single global detail route in v1 — portal-scoped
        // managers navigate there too.
        void this.router.navigate(
            ['/workspace', 'downloads', 'recording', String(item.id)],
            { ...detailTabParams(this), state: { returnUrl: this.router.url } }
        );
    }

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
            (action) => void this.runAction(action)
        );
        const cleanup = () => actionSubscription.unsubscribe();
        ref.afterClosed()
            .pipe(take(1), takeUntilDestroyed(this.destroyRef))
            .subscribe(cleanup);
        this.destroyRef.onDestroy(cleanup);
    }

    openOfflineDetail(item: DownloadItem): void {
        if (item.contentType === 'catchup') {
            void this.actions.run({ type: 'play', item });
            return;
        }
        if (this.pendingIds().has(item.id)) {
            return;
        }
        void this.router.navigate([String(item.id)], {
            relativeTo: this.route,
            ...detailTabParams(this),
            state: { returnUrl: this.router.url },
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
        const recordingCount = this.recordingsAvailable()
            ? this.recordingModel().count
            : 0;
        const categories = buildStandardCollectionCategories({
            labels: {
                all: this.translate.instant(FILTER_KEYS.all),
                movie: this.translate.instant(FILTER_KEYS.movie),
                live: '',
                series: this.translate.instant(FILTER_KEYS.series),
            },
            counts,
        });
        const allCategory = categories.find(
            ({ category_id }) => category_id === 'all'
        );
        if (allCategory) {
            allCategory.count = (allCategory.count ?? 0) + recordingCount;
        }
        categories.push({
            id: 4,
            category_id: 'in-progress',
            category_name: this.translate.instant(FILTER_KEYS.inProgress),
            count: counts.inProgress + this.recordingModel().active.length,
            parent_id: 0,
        });
        if (this.recordingsAvailable()) {
            categories.push({
                id: 5,
                category_id: 'recording',
                category_name: this.translate.instant(FILTER_KEYS.recording),
                count: recordingCount,
                parent_id: 0,
            });
        }
        return categories;
    }
}
