import {
    Provider,
    Injectable,
    Injector,
    computed,
    inject,
} from '@angular/core';
import {
    PortalCatalogCardActions,
    PortalCatalogFacade,
    PortalCatalogGridFavorites,
    PortalCatalogItemProgress,
    PortalCatalogPlaylistMeta,
    PortalCatalogRefinements,
    PortalCatalogSortMode,
    PortalCatalogTitleLists,
    PortalWatchStateFilter,
    OpenedSheetsService,
    PORTAL_CATALOG_FACADE,
    portalSeriesBadge,
    resolvePortalSeriesWatchState,
    watchStateFromProgressPercent,
} from '@iptvnator/portal/shared/util';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import {
    XtreamSheetPrefetch,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { createXtreamCardActions } from './xtream-card-actions';
import { createXtreamCatalogCategoryNames } from './xtream-catalog-category-names';
import { createXtreamCatalogCountryScope } from './xtream-catalog-country-scope';
import {
    injectXtreamGridFavorites,
    xtreamGridFavoriteType,
} from './xtream-grid-favorites';
import { createXtreamHiddenTitles } from './xtream-hidden-titles';
import { createXtreamMergeDuplicates } from './xtream-merge-duplicates';
import { injectXtreamGridTitleLists } from './xtream-title-lists';
import { createXtreamPlatforms } from './platforms/xtream-platforms';

const SORT_STORAGE_KEY = 'xtream-category-sort-mode';

/**
 * 3R-NOUVEAUTES-ECRAN: a navigation's state may ask Films or Series for one
 * order for this visit only — « Tous les films → » of the « Nouveautés » page
 * asks « Ajouts récents » —; Hugo's own saved order stays his.
 */
export const XTREAM_CATALOG_SORT_STATE = 'xtreamCatalogSort';

/**
 * The order the navigation asked for, once: taken out of the history entry,
 * so Back from a sheet keeps the order Hugo chose since.
 */
function takeAskedSortMode(): PortalCatalogSortMode | null {
    const state = globalThis.history?.state as Record<string, unknown> | null;
    const asked = state?.[XTREAM_CATALOG_SORT_STATE];
    if (typeof asked !== 'string' || !isValidSortMode(asked)) return null;
    const rest: Record<string, unknown> = {};
    for (const key of Object.keys(state ?? {}))
        if (key !== XTREAM_CATALOG_SORT_STATE) rest[key] = state?.[key];
    globalThis.history.replaceState(rest, '');
    return asked;
}

const isValidSortMode = (mode: string | null): mode is PortalCatalogSortMode =>
    mode === 'date-desc' ||
    mode === 'date-asc' ||
    mode === 'name-asc' ||
    mode === 'name-desc' ||
    mode === 'rating-desc' ||
    mode === 'rating-asc';

const isRatingSortMode = (mode: PortalCatalogSortMode): boolean =>
    mode === 'rating-desc' || mode === 'rating-asc';

@Injectable()
export class XtreamCatalogFacadeService implements PortalCatalogFacade<
    Record<string, unknown>,
    Record<string, unknown>,
    unknown
> {
    private readonly xtreamStore = inject(XtreamStore);
    private readonly injector = inject(Injector);
    private readonly logger = createLogger('XtreamCatalogFacade');

    readonly provider = 'xtream' as const;
    readonly contentType = this.xtreamStore.selectedContentType;

    /** The star on each Films and Series card (C68 A), in the page's context. */
    createGridFavorites(): PortalCatalogGridFavorites {
        return injectXtreamGridFavorites(() =>
            xtreamGridFavoriteType(this.contentType())
        );
    }

    /** The bookmark on each of those cards (idea 122), the same way. */
    createTitleLists(): PortalCatalogTitleLists {
        return injectXtreamGridTitleLists(this.contentType);
    }

    /** The film rows of the card menu (C75 A), in the page's context. */
    createCardActions(): PortalCatalogCardActions {
        return createXtreamCardActions(this.contentType);
    }

    /** The old « Sans doublons » on Films and Series (C61 2 B). */
    readonly mergeDuplicates = createXtreamMergeDuplicates(this.xtreamStore);

    /** « Netflix », « Disney+ »… on Films and Series (idea 65). */
    readonly platforms = createXtreamPlatforms(this.xtreamStore);

    /** Where else an empty search in a category finds its words (D635). */
    readonly searchElsewhere = this.xtreamStore.searchElsewhere;

    /** « Masquer ce titre » on Films and Series (C73 B). */
    readonly hiddenTitles = createXtreamHiddenTitles(this.contentType);

    /** D798: the account's films or series, for the cards' closing country. */
    readonly countryScope = createXtreamCatalogCountryScope(
        this.contentType,
        this.xtreamStore
    );

    /** D1202: each category's name, for a card without a language tag. */
    readonly categoryNames = createXtreamCatalogCategoryNames(
        this.contentType,
        this.xtreamStore
    );

    private readonly openedSheets = inject(OpenedSheetsService);
    /** Idée 22, C106 A: the titles whose sheet was opened on this account. */
    readonly openedIds = computed(() => {
        const type = this.contentType();
        if (type !== 'vod' && type !== 'series') return null;
        return this.openedSheets.openedIds(
            this.xtreamStore.currentPlaylist()?.id,
            type === 'vod' ? 'movie' : 'series'
        );
    });

    readonly selectedCategory = this.xtreamStore.getSelectedCategory;
    readonly paginatedContent = this.xtreamStore.getPaginatedContent;
    readonly selectedItem = this.xtreamStore.selectedItem;
    readonly hasMore = this.xtreamStore.hasMoreContent;
    /** Appends are in-memory slices; only a platform's titles come by parts. */
    readonly isAppending = this.platforms.appending;
    readonly appendError = this.platforms.appendFailed;
    readonly isPaginatedContentLoading = computed(
        () =>
            this.xtreamStore.isPaginatedContentLoading() ||
            this.platforms.searching()
    );
    readonly contentError = this.platforms.failed;
    readonly searchQuery = this.xtreamStore.categorySearchTerm;
    readonly selectedCategoryTitle = computed(() => {
        if (!this.xtreamStore.selectedCategoryId()) {
            return null;
        }
        const category = this.selectedCategory();
        return String(
            category?.['name'] ??
                category?.['title'] ??
                category?.['category_name'] ??
                ''
        );
    });
    readonly categoryItemCount = computed(
        () => this.xtreamStore.selectItemsFromSelectedCategory().length
    );
    readonly catalogTitles = computed<readonly object[]>(() =>
        this.xtreamStore.getVisibleContentByType()(this.contentType())
    );
    /** None over a platform's titles: they keep its own order. */
    readonly contentSortMode = computed<PortalCatalogSortMode | null>(() => {
        if (this.platforms.chosen()) return null;
        const mode = this.xtreamStore.contentSortMode();

        return !this.supportsRatingSort && isRatingSortMode(mode)
            ? 'date-desc'
            : mode;
    });
    get supportsRatingSort(): boolean {
        const type = this.contentType();
        return type === 'vod' || type === 'series';
    }
    get supportsWatchStateFilter(): boolean {
        return this.contentType() === 'vod';
    }
    readonly watchStateFilter = computed<PortalWatchStateFilter>(() =>
        this.supportsWatchStateFilter
            ? this.xtreamStore.watchStateFilter()
            : null
    );
    readonly refinements = computed<PortalCatalogRefinements>(() => ({
        sort: this.xtreamStore.contentSortMode(),
        watch: this.watchStateFilter(),
        platform: this.platforms.wanted(),
    }));
    readonly watchFilterLoadState = computed(() => {
        if (
            !this.supportsWatchStateFilter ||
            !this.xtreamStore.currentPlaylist()?.id ||
            this.xtreamStore.positionsPlaylistId() !==
                this.xtreamStore.currentPlaylist()?.id
        )
            return 'idle';
        const state = this.xtreamStore.positionsLoadState();
        // Read again, the rows stay: the page keeps its grid and its place.
        return state === 'refreshing' ? 'ready' : state;
    });

    readonly playlist = computed<PortalCatalogPlaylistMeta | null>(() => {
        const playlist = this.xtreamStore.currentPlaylist();
        if (!playlist) {
            return null;
        }

        return {
            id: String(playlist.id),
            title: playlist.name ?? playlist.title ?? 'Xtream',
        };
    });

    initialize(categoryId?: string | null): void {
        const asked = takeAskedSortMode();
        const savedSortMode = localStorage.getItem(SORT_STORAGE_KEY);
        if (asked) {
            // This visit only: never written as his choice.
            this.xtreamStore.setContentSortMode(asked);
            this.platforms.choose(null);
        } else if (isValidSortMode(savedSortMode)) {
            this.setContentSortMode(savedSortMode);
        }

        // Every genuine catalog entry (including Back from inline playback)
        // refreshes persisted progress. Filtering and append remain memory-only.
        this.refreshPositions();
        this.mergeDuplicates.restore();
        this.platforms.restore();

        this.clearSelectedItem();

        if (categoryId) {
            this.xtreamStore.setSelectedCategory(Number(categoryId));
        } else {
            this.xtreamStore.setSelectedCategory(null);
        }
    }

    clearSelectedItem(): void {
        this.xtreamStore.setSelectedItem(null);
    }

    setSearchQuery(query: string): void {
        this.xtreamStore.setCategorySearchTerm(query);
    }

    loadMore(): void {
        this.xtreamStore.loadMoreContent();
    }

    retryAppend(): void {
        this.platforms.retry();
    }

    retryContent(): void {
        this.platforms.retry();
    }

    saveScrollPosition(scrollTop: number): void {
        this.xtreamStore.saveCatalogScrollState(scrollTop);
    }

    consumeSavedScrollPosition(): number | null {
        return this.xtreamStore.consumeCatalogScrollState();
    }

    setContentSortMode(mode: PortalCatalogSortMode): void {
        if (!this.supportsRatingSort && isRatingSortMode(mode)) {
            return;
        }

        this.xtreamStore.setContentSortMode(mode);
        localStorage.setItem(SORT_STORAGE_KEY, mode);
    }

    setWatchStateFilter(value: PortalWatchStateFilter): void {
        if (!this.supportsWatchStateFilter) return;
        this.xtreamStore.setWatchStateFilter(value);
    }

    restoreRefinements(kept: PortalCatalogRefinements): void {
        if (isValidSortMode(kept.sort)) {
            this.xtreamStore.setContentSortMode(kept.sort);
        }
        this.setWatchStateFilter(kept.watch);
        if (kept.platform) this.platforms.chooseOnceListed(kept.platform);
    }

    retryWatchFilterPositions(): void {
        if (this.supportsWatchStateFilter) this.refreshPositions();
    }

    private refreshPositions(): void {
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        if (!playlistId) return;
        void this.xtreamStore.loadAllPositions(playlistId).catch((error) => {
            this.logger.warn(
                'Failed to load catalog playback positions',
                error
            );
        });
    }

    selectItem(item: Record<string, unknown>): string[] | null {
        const xtreamId = item['xtream_id'];
        if (xtreamId === undefined || xtreamId === null) {
            return null;
        }

        const selectedCategoryId = this.xtreamStore.selectedCategoryId();
        if (selectedCategoryId !== null && selectedCategoryId !== undefined) {
            return [String(xtreamId)];
        }

        const categoryId = item['category_id'];
        if (categoryId === undefined || categoryId === null) {
            return null;
        }

        return [String(categoryId), String(xtreamId)];
    }

    /**
     * C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
     * ect »): a film's or a series' sheet asked before its card is clicked;
     * nothing for a channel. The asker is made on the first card only.
     */
    prefetchItem(item: Record<string, unknown>, urgent: boolean): void {
        const kind = this.contentType();
        const id = item['xtream_id'];
        if (kind !== 'vod' && kind !== 'series') return;
        if (typeof id !== 'string' && typeof id !== 'number') return;
        this.injector.get(XtreamSheetPrefetch).prefetch({ kind, id }, urgent);
    }

    getItemProgress(item: Record<string, unknown>): PortalCatalogItemProgress {
        const isSeries = this.contentType() === 'series';
        const itemId = Number(
            item['xtream_id'] ?? item['series_id'] ?? item['stream_id']
        );
        if (Number.isNaN(itemId)) {
            return {};
        }

        if (isSeries) {
            // The old Series card's badge (T7b): the episode played last.
            const seriesBadge = portalSeriesBadge(
                this.xtreamStore.seriesPositions().get(itemId)
            );
            return {
                watchState: resolvePortalSeriesWatchState(
                    this.xtreamStore.hasSeriesProgress(itemId)
                ),
                ...(seriesBadge ? { seriesBadge } : {}),
            };
        }

        const progress = this.xtreamStore.getProgressPercent(itemId, 'vod');
        return {
            progress,
            watchState: watchStateFromProgressPercent(progress),
        };
    }
}

export function provideXtreamCatalogFacade(): Provider[] {
    return [
        XtreamCatalogFacadeService,
        {
            provide: PORTAL_CATALOG_FACADE,
            useExisting: XtreamCatalogFacadeService,
        },
    ];
}
