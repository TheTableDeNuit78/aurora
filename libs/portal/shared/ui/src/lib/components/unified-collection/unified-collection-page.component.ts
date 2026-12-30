import { isCatalogUnavailable } from '@iptvnator/shared/interfaces';
import { NgTemplateOutlet } from '@angular/common';
import {
    AfterContentInit,
    ChangeDetectionStrategy,
    Component,
    computed,
    contentChild,
    ElementRef,
    HostListener,
    inject,
    input,
    signal,
} from '@angular/core';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconButton } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBar } from '@angular/material/progress-bar';
import { MatTooltip } from '@angular/material/tooltip';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import {
    ChannelListSkeletonComponent,
    keepPictures,
    ListSearchFieldComponent,
    MenuItemRadioCheckDirective,
    MenuItemRadioDirective,
    PortalDetailShellComponent,
} from '@iptvnator/ui/components';
import {
    CATALOG_LIST_SEARCH,
    clearNavigationStateKeys,
    CollectionContentType,
    CollectionScope,
    getOpenLiveCollectionItemState,
    injectListSearchTerm,
    LiveLayoutSidebarStateService,
    OPEN_LIVE_COLLECTION_ITEM_STATE_KEY,
    routeParamSignal,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import {
    CollectionLoadRequest,
    CollectionMode,
    createCollectionSources,
    UnifiedCollectionDataService,
} from '@iptvnator/portal/shared/data-access';
import { EmptyStateComponent } from '@iptvnator/playlist/shared/ui';
import { UnifiedLiveTabComponent } from './unified-live-tab.component';
import { UnifiedGridTabComponent } from './unified-grid-tab.component';
import { UnifiedFavoritesFamiliesComponent } from './unified-favorites-families.component';
import { AURORA_COLLECTION_PARTS } from './unified-collection-aurora-parts';
import { createClearCollectionAction } from './unified-collection-clear-action';
import { createCollectionContentTypeState } from './unified-collection-content-type';
import {
    buildCollectionDetailNavigation,
    buildCollectionPortalNavigation,
} from './unified-collection-detail-navigation';
import { createCollectionDetailState } from './unified-collection-detail-state';
import { FavoritesCatalogSizes } from './unified-collection-favorites-empty';
import { createFavoritesScreenState } from './unified-collection-favorites-screen';
import { createFavoritesSortState } from './unified-collection-favorites-sort';
import { frenchOnlyCollectionItems } from './unified-collection-french-only';
import {
    CollectionViewStateHistory,
    setupCollectionViewStateSync,
} from './unified-collection-history';
import { createCollectionModeLabels } from './unified-collection-labels';
import { createCollectionListPlace } from './unified-collection-list-place';
import { setupCollectionLoad } from './unified-collection-load';
import { setupHistoryClearPhoneAction } from './unified-collection-phone-bar';
import { createCollectionRowActions } from './unified-collection-row-actions';
import { createCollectionScopeState } from './unified-collection-scope';
import { isCollectionSidebarShortcut } from './unified-collection-shortcuts';
import { createCollectionSkeletonShowsEpg } from './unified-collection-skeleton';
import { CollectionSheetAsideDirective } from './unified-collection-sheet-aside';
import { setupListOnSameTab } from './unified-collection-tab-return';
import { UnifiedCollectionDetailDirective } from './unified-collection-detail.directive';

/** For the routes that fill `catalogSizes` (the library index exports this file). */
export { loadedCatalogSizes } from './unified-collection-favorites-empty';

@Component({
    selector: 'app-unified-collection-page',
    templateUrl: './unified-collection-page.component.html',
    // Four sheets: the build's per-sheet budget (15 kB); the phone's last.
    styleUrls: [
        './unified-collection-page.history-bar.scss',
        './unified-collection-page-lists.scss',
        './unified-collection-page.component.scss',
        './unified-collection-page-phone.scss',
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    // Favourites read, with nothing in them: the phone's sheet hides the
    // field and the pills (`favoris-vide.html:9-11`).
    host: {
        '[class.is-fav-empty]': '!isLoading() && favorites.isEmpty()',
        // His own lists beside the favourites (idea 122), no title open.
        '[class.has-title-lists]':
            '!detailContext() && !isDetailPending() && favorites.titleLists.shown()',
    },
    providers: [UnifiedCollectionDataService],
    imports: [
        ChannelListSkeletonComponent,
        CollectionSheetAsideDirective,
        EmptyStateComponent,
        ListSearchFieldComponent,
        NgTemplateOutlet,
        MatButtonToggleModule,
        MatIconButton,
        MatIconModule,
        MatMenuModule,
        MatProgressBar,
        MatTooltip,
        MenuItemRadioCheckDirective,
        MenuItemRadioDirective,
        PortalDetailShellComponent,
        TranslatePipe,
        UnifiedFavoritesFamiliesComponent,
        AURORA_COLLECTION_PARTS,
        UnifiedGridTabComponent,
        UnifiedLiveTabComponent,
    ],
})
export class UnifiedCollectionPageComponent implements AfterContentInit {
    readonly mode = input<CollectionMode>('favorites');
    readonly portalType = input<string>();
    readonly playlistIdInput = input<string | undefined>(undefined, {
        alias: 'playlistId',
    });
    readonly defaultScope = input<CollectionScope>();
    /** The active account's sizes already in memory, for the empty screen. */
    readonly catalogSizes = input<FavoritesCatalogSizes | null>(null);

    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
    private readonly hostElement = inject(ElementRef<HTMLElement>);
    private readonly data = inject(UnifiedCollectionDataService);
    private readonly liveSidebar = inject(LiveLayoutSidebarStateService);
    readonly detailTemplate = contentChild(UnifiedCollectionDetailDirective);
    readonly workspaceSearchTerm = injectListSearchTerm(this.route);
    /**
     * Favourites' own field (C200 b, Hugo, 29 Nov 2026 at 18:05: « Q2,
     * oui »): while the bar's magnifier looks through the whole account,
     * this one filters the page, by the same `q`. History already has its
     * own « Filtrer… » (`historyBar`), on the same `q`: no second field
     * there. Outside the shell, or with no Xtream account to look through:
     * none.
     */
    readonly listSearch = inject(CATALOG_LIST_SEARCH);
    readonly showPageSearch = computed(
        () =>
            (this.listSearch?.pageField?.() ?? false) &&
            !this.favorites.isHistory()
    );
    private readonly routePlaylistId = routeParamSignal<string | undefined>(
        this.route,
        'id',
        (value) => value ?? undefined
    );
    readonly playlistId = computed(
        () => this.playlistIdInput() ?? this.routePlaylistId()
    );
    private readonly viewStateHistory = new CollectionViewStateHistory();

    readonly isLoading = this.data.isLoading;
    readonly isFirstLoad = this.data.isFirstLoad;
    readonly isReloading = this.data.isReloading;
    readonly showReloadIndicator = this.data.showReloadIndicator;
    readonly allItems = this.data.allItems;
    /** The rows the tabs show: "Show French content only" (C56 B, C142 a). */
    readonly visibleItems = frenchOnlyCollectionItems(this.allItems);
    readonly shownHearts = this.data.shownHearts;
    readonly skeletonCards = Array.from({ length: 8 }, (_, i) => i);
    readonly pendingAutoOpenLiveItem = signal(
        getOpenLiveCollectionItemState(window.history.state)
    );

    private readonly contentType = createCollectionContentTypeState(
        this.visibleItems,
        this.viewStateHistory.current()?.selectedContentType ?? 'live'
    );
    readonly selectedContentType = this.contentType.selected;
    readonly liveItems = this.contentType.liveItems;
    readonly movieItems = this.contentType.movieItems;
    readonly seriesItems = this.contentType.seriesItems;
    readonly hasLive = this.contentType.hasLive;
    readonly hasMovies = this.contentType.hasMovies;
    readonly hasSeries = this.contentType.hasSeries;
    readonly showContentToggle = this.contentType.showToggle;
    readonly currentTypeItems = this.contentType.currentTypeItems;
    readonly currentTypeLabelKey = this.contentType.currentTypeLabelKey;

    readonly scopeKey = computed(() => this.mode());
    private readonly scopeState = createCollectionScopeState({
        scopeKey: this.scopeKey,
        playlistId: this.playlistId,
        defaultScope: this.defaultScope,
        historyScope: computed(() => this.viewStateHistory.current()?.scope),
    });
    readonly scope = this.scopeState.scope;
    readonly showScopeToggle = this.scopeState.showToggle;
    readonly effectiveScope = this.scopeState.effective;
    readonly skeletonShowsEpg = createCollectionSkeletonShowsEpg(
        this.portalType,
        this.effectiveScope
    );
    /**
     * Scope of the rows on screen. Every action on them (Clear, drag
     * reorder) uses this instead of `effectiveScope()`, which already names
     * the requested scope while a reload is in flight — "This playlist"
     * against global rows would delete other playlists' favorites or write
     * foreign URLs into this playlist.
     */
    private readonly mutationRequest = computed<CollectionLoadRequest>(
        () =>
            this.data.loadedRequest() ?? {
                scope: this.effectiveScope(),
                playlistId: this.playlistId(),
                portalType: this.portalType(),
            }
    );

    private readonly labels = createCollectionModeLabels(this.mode);
    readonly title = this.labels.title;
    readonly clearButtonTooltipKey = this.labels.clearTooltipKey;
    readonly emptyStateIcon = this.labels.emptyStateIcon;
    readonly emptyStateTitleKey = this.labels.emptyStateTitleKey;
    readonly emptyStateBodyKey = this.labels.emptyStateBodyKey;

    /**
     * Favourites as the old app drew them: Aurora's page header (title of
     * 28 px, no bar), its empty screen with the active account's sizes, and
     * « Ce compte / Tous les comptes » only with more than one account.
     */
    readonly favorites = createFavoritesScreenState({
        mode: this.mode,
        portalType: this.portalType,
        playlistId: this.playlistId,
        hasItems: computed(
            () => this.hasLive() || this.hasMovies() || this.hasSeries()
        ),
        searchTerm: this.workspaceSearchTerm,
        catalogSizes: this.catalogSizes,
        hasScope: this.showScopeToggle,
        scope: this.effectiveScope,
        isLoading: this.isLoading,
        items: this.visibleItems,
        selectedContentType: this.selectedContentType,
        autoOpenLiveItem: this.pendingAutoOpenLiveItem,
        viewState: this.viewStateHistory.current(),
        hasLive: this.hasLive,
    });

    readonly favoritesSort = createFavoritesSortState();
    readonly favSortLabelKey = this.favoritesSort.labelKey;
    readonly showFavSortButton = this.favorites.showSortButton;
    readonly isSidebarCollapsed = this.liveSidebar.isCollapsedFor('collection');
    readonly showSidebarToggle = this.favorites.liveTabShown;

    private readonly sources = createCollectionSources(this.mode);
    private readonly loadEffect = setupCollectionLoad({
        mode: this.mode,
        portalType: this.portalType,
        playlistId: this.playlistId,
        scope: this.effectiveScope,
        load: (request) => void this.loadData(request),
    });
    private readonly viewStateSync = setupCollectionViewStateSync({
        history: this.viewStateHistory,
        selectedContentType: this.selectedContentType,
        scope: computed(() =>
            this.showScopeToggle() ? this.scope() : undefined
        ),
        showAll: this.favorites.historyShowAll,
        list: this.favorites.titleLists,
    });
    private readonly clearAction = createClearCollectionAction({
        mode: this.mode,
        items: this.currentTypeItems,
        typeLabelKey: this.currentTypeLabelKey,
        isPlaylistScope: () => this.mutationRequest().scope === 'playlist',
        data: this.data,
        dropCurrentType: () => this.dropCurrentContentType(),
        reload: () => this.reload(),
    });
    private readonly rowActions = createCollectionRowActions({
        mode: this.mode,
        data: this.data,
        request: this.mutationRequest,
        reload: () => this.reload(),
    });
    private readonly detailState = createCollectionDetailState({
        items: this.allItems,
        isLoading: this.isLoading,
        mode: this.mode,
        portalType: this.portalType,
        detailTemplate: this.detailTemplate,
        onOpen: (contentType) => this.selectedContentType.set(contentType),
        onClear: () => this.autoSelectContentType(),
        onCover: () => this.listPlace.note(),
        page: this.hostElement.nativeElement,
    });
    readonly selectedDetailItem = this.detailState.item;
    readonly detailContext = this.detailState.context;
    readonly detailSheets = this.detailState.sheets;
    readonly isDetailPending = this.detailState.isPending;
    private readonly listPlace = createCollectionListPlace({
        page: this.hostElement.nativeElement,
        // A list of his own is there before the favourites are read.
        isLoading: computed(
            () => this.isLoading() && !this.favorites.titleLists.opened()
        ),
        detail: this.detailState,
    });

    constructor() {
        // Back on Favourites or the history, its pictures draw in the first
        // frame.
        keepPictures(() => this.mode());
        // The phone's « Tout vider » in the bar.
        setupHistoryClearPhoneAction(this.favorites, this.visibleItems);
        setupListOnSameTab(this.detailState, {
            isOnScreen: () => this.isOnScreen(),
            restoreView: () => {
                this.viewStateSync.restore();
                this.listPlace.arrive();
            },
        });
    }

    ngAfterContentInit(): void {
        this.viewStateSync.restore();
        this.detailState.syncFromHistory();
    }

    @HostListener('window:iptvnator-history-changed')
    @HostListener('window:iptvnator-favorites-changed')
    onFavoritesChanged(): void {
        void this.reload();
    }

    onScopeChange(value: CollectionScope): void {
        this.scopeState.select(value);
    }

    onContentTypeChange(value: CollectionContentType): void {
        this.selectedContentType.set(value);
    }

    goToDashboard(): void {
        void this.router.navigate(['/workspace', 'dashboard']);
    }

    toggleSidebar(): void {
        this.liveSidebar.toggle('collection');
    }

    /**
     * Cmd/Ctrl+B hides the live rail, as in the routed live layouts; only
     * while that tab, and therefore the rail, is on screen.
     */
    @HostListener('document:keydown', ['$event'])
    handleSidebarShortcut(event: KeyboardEvent): void {
        if (
            this.showSidebarToggle() &&
            isCollectionSidebarShortcut(event, this.hostElement.nativeElement)
        ) {
            event.preventDefault();
            if (!event.repeat) this.toggleSidebar();
        }
    }

    onGridItemSelected(item: UnifiedCollectionItem): void {
        if (isCatalogUnavailable(item)) return;
        this.viewStateSync.commitCurrent();

        if (this.detailState.canOpen(item)) {
            this.detailState.openOverList(item);
            return;
        }

        const navigation =
            buildCollectionDetailNavigation(this.mode(), item) ??
            buildCollectionPortalNavigation(item, this.router.url);
        if (!navigation) return;

        void this.router.navigate(navigation.link, {
            state: navigation.state,
        });
    }

    onRemoveItem(item: UnifiedCollectionItem): Promise<void> {
        return this.rowActions.remove(item);
    }

    onFavoriteToggled(item: UnifiedCollectionItem): Promise<void> {
        return this.rowActions.toggleFavorite(item);
    }

    clearAllCurrent(): void {
        this.clearAction.run();
    }

    onReorder(items: UnifiedCollectionItem[]): Promise<void> {
        return this.rowActions.reorder(items);
    }

    onItemPlayed(item: UnifiedCollectionItem): void {
        if (this.mode() !== 'recent') return;
        this.data.promoteRecentItem(item);
    }

    onLiveAutoOpenHandled(): void {
        this.pendingAutoOpenLiveItem.set(null);
        clearNavigationStateKeys([OPEN_LIVE_COLLECTION_ITEM_STATE_KEY]);
    }

    /** Take the just-cleared tab off screen and move to a remaining one. */
    private dropCurrentContentType(): void {
        // The rows shown only: Clear never reaches a hidden one (C56 B).
        this.data.dropContentType(
            this.selectedContentType(),
            new Set(this.currentTypeItems().map((item) => item.uid))
        );
        this.contentType.autoSelect();
    }

    /** The collection again, as storage has it. */
    private reload(): Promise<void> {
        return this.loadData({
            mode: this.mode(),
            portalType: this.portalType(),
            playlistId: this.playlistId(),
            scope: this.effectiveScope(),
        });
    }

    private async loadData(
        params: CollectionLoadRequest & { mode: CollectionMode }
    ): Promise<void> {
        const request = { ...params, sources: this.sources() };
        // The last visit's rows first, read again behind.
        this.settleRows(this.data.showLastVisit(request));
        this.settleRows(await this.data.load(request));
    }

    private settleRows(items: UnifiedCollectionItem[] | null): void {
        if (!items) return;
        this.autoSelectContentType();
        if (
            this.pendingAutoOpenLiveItem() &&
            items.some((item) => item.contentType === 'live')
        ) {
            this.favorites.choose('live');
        }
    }

    /** False while the mini-player keeps this page aside, off the document. */
    private isOnScreen(): boolean {
        return this.hostElement.nativeElement.isConnected;
    }

    /** Never moves off the tab an open inline detail belongs to. */
    private autoSelectContentType(): void {
        if (this.selectedDetailItem()) {
            return;
        }

        this.contentType.autoSelect();
    }
}
