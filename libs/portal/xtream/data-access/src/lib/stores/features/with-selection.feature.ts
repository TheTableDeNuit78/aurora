import { computed, inject } from '@angular/core';
import {
    patchState,
    signalStoreFeature,
    type,
    withComputed,
    withMethods,
    withState,
} from '@ngrx/signals';
import {
    RuntimeCapabilitiesService,
    TmdbCardNamesTick,
} from '@iptvnator/services';
import type { PortalWatchStateFilter } from '@iptvnator/portal/shared/util/tokens';
import type { PlaybackPositionsState } from './with-playback-positions.feature';
import { ContentType } from '../../xtream-state';
import {
    CATALOG_INITIAL_WINDOW,
    CATALOG_WINDOW_CHUNK,
    CatalogScrollState,
    SelectionState,
    XtreamCategorySortMode,
    XtreamLiveSortMode,
    XtreamSelectionItem,
    ParentSelectionStoreLike,
    emptiedSelection,
    initialSelectionState,
    matchesCurrentSelection,
} from './with-selection.models';
import {
    inPlatformOrder,
    keptByType,
    readsShownNames,
    sortByMode,
    sortLiveByMode,
    filterBySearchTerm,
    prepareSearchOf,
    buildCountMap,
    categoriesOfType,
    categoryById,
    toPlatform,
} from './with-selection-content.util';
import { injectShownCatalog } from './with-selection-french-only';
import {
    catalogSelectionIdentity,
    rememberCatalogScroll,
} from './with-selection-scroll.util';
import {
    createWatchStateKeeper,
    foundElsewhere,
} from './with-selection-elsewhere.util';
import { shownTitles } from './with-hidden-titles.feature';
import { livePlatformsLast } from './with-selection-live-order.util';
import { injectLiveLines } from './with-selection-live-lines.util';
import { injectLiveList } from './with-selection-live-list';
import { injectWithoutLiveSectionTitles } from '../../live-section-titles.util';
export {
    CATALOG_INITIAL_WINDOW,
    CATALOG_WINDOW_CHUNK,
} from './with-selection.models';
export type {
    SelectionState,
    CatalogScrollState,
    XtreamCategorySortMode,
    XtreamLiveSortMode,
} from './with-selection.models';
export { getNumericRating } from './with-selection-content.util';

/**
 * Selection feature store for managing UI selection and the infinite-scroll
 * render window. Handles:
 * - Content type selection (live, vod, series)
 * - Category selection
 * - Item selection
 * - Infinite-scroll window (visibleCount) + detail-round-trip scroll restore
 */
export function withSelection() {
    return signalStoreFeature(
        {
            state: type<
                Pick<
                    PlaybackPositionsState,
                    | 'playbackPositions'
                    | 'positionsPlaylistId'
                    | 'positionsLoadState'
                > & { currentPlaylist: { id: string } | null }
            >(),
        },
        withState<SelectionState>(initialSelectionState),

        withComputed((store) => {
            const runtime = inject(RuntimeCapabilitiesService);
            // C338 a: Films and Séries sort again on the names their cards
            // show (C337 a) when this moves, never at each packet of names
            // a TMDB pass learns (`sortByMode` reads them untracked).
            const cardNames = inject(TmdbCardNamesTick);
            // Direct's « ##### SPORT ##### » rows, out of its grid, lists,
            // search, zapping, header and counts, unless the settings show
            // them; kept in the database (idea 7, C104 B).
            const withoutSections = injectWithoutLiveSectionTitles();

            const parent = store as ParentSelectionStoreLike;
            // Off the desktop database, "Show French content only" is applied
            // here: rows, counts and categories (3R-TEL-LANGUE-CONTENU-F5).
            const shown = injectShownCatalog(
                parent,
                () => runtime.supportsXtreamSqliteDataSource
            );
            const getVisibleContentForType = keptByType((contentType) =>
                withoutSections(contentType, shown.streams(contentType))
            );

            // One line per channel, its versions in a menu (idea 44).
            const live = injectLiveLines(store, () => liveInProviderOrder());

            /** Titles of one type, in the order its screen asks for. */
            const inOrder = (
                content: XtreamSelectionItem[],
                contentType: ContentType
            ): XtreamSelectionItem[] => {
                // Direct: its own sort (C64 A), no longer the newest first.
                if (contentType === 'live') {
                    return sortLiveByMode(content, store.liveSortMode());
                }
                // A platform's titles keep its own order (idea 65).
                const platform = store.platformFilter();
                if (platform) return inPlatformOrder(content, platform.ranks);
                const sortMode = store.contentSortMode();
                if (readsShownNames(sortMode)) cardNames.version();
                return sortByMode(content, sortMode, contentType);
            };

            // Direct's whole account in the provider's order, which no sort
            // moves: what the header counts and the countries are read from.
            // Reading the sorted list there sorted all the account again,
            // and all that follows it, for a sort of one category.
            const liveInProviderOrder = computed(() =>
                livePlatformsLast(parent, getVisibleContentForType('live'))
            );

            // Each type's sorted list, kept while another type is on screen:
            // Films, Séries, then Films again sorts nothing a second time
            // (5-FILMS-RETOUR-TRI-GARDE-F1).
            const inItsOrder = keptByType((type) => {
                if (type === 'live' && store.liveSortMode() === 'server')
                    return liveInProviderOrder();
                const sorted = inOrder(getVisibleContentForType(type), type);
                return type === 'live'
                    ? livePlatformsLast(parent, sorted)
                    : sorted;
            });
            const sortedContent = computed(() =>
                inItsOrder(store.selectedContentType())
            );

            // ---------------------------------------------------------------------------
            // Per-type category item-count maps.
            // Each computed only recomputes when ITS streams array changes —
            // switching content tabs no longer triggers an O(n) full scan.
            // ---------------------------------------------------------------------------
            // A channel counts once in its category, as its tiles show it
            // (ideas 3 and 44); a section title hidden from Direct, not at
            // all (idea 7).
            const liveList = injectLiveList(live, {
                streams: () => parent.liveStreams?.() ?? [],
                counted: () => withoutSections('live', shown.counted('live')),
                inProviderOrder: liveInProviderOrder,
            });
            const itemCounts = keptByType((type) =>
                type === 'live'
                    ? liveList.itemCounts()
                    : buildCountMap(shown.counted(type))
            );
            const selectedTypeContentState = computed(() => {
                const selectedType = store.selectedContentType();
                return (
                    parent.contentLoadStateByType?.()?.[selectedType] ?? 'idle'
                );
            });
            const selectedTypeContentLoading = computed(
                () => selectedTypeContentState() === 'loading'
            );
            const selectedTypeContentReady = computed(
                () => selectedTypeContentState() === 'ready'
            );

            // ---------------------------------------------------------------------------
            // Stable filter + sort intermediate.
            // Depends on category / search / sort — but NOT on page or limit.
            // This prevents re-sorting the full array on every page-navigation.
            // ---------------------------------------------------------------------------
            // 3R-FILTRES-PLI-LENTEUR-F5: the list the search runs through,
            // apart from the term — the same array from one letter to the
            // next, so the search folds its titles once, not at each letter
            // (a category was filtered anew at each one). Sorted here, once,
            // before the search: what a search keeps of a sorted list is
            // sorted already, while sorting after it cost each letter up to
            // 107,000 films (3R-FILTRE-LISTE-ATTEND-FIN-DE-FRAPPE-F4).
            const searchedContent = computed(() => {
                const categoryId = store.selectedCategoryId();
                const categoryType = store.selectedContentType();
                if (!categoryId) {
                    return sortedContent();
                }
                const rows = getVisibleContentForType(categoryType);
                return inOrder(live.filedIn(rows, categoryId), categoryType);
            });
            // 3R-LISTE-CHERCHE-TITRE-MONTRE-F1: a film answers to the name
            // its card shows too, and the search folds a list once: a new
            // array at each tick, folded again with the names learnt since.
            const asSearched = (
                sorted: XtreamSelectionItem[],
                contentType: ContentType
            ) => {
                if (contentType === 'live') return sorted;
                cardNames.version();
                return [...sorted];
            };
            // Kept by type too: its titles are folded once for both visits.
            const searchedOfType = keptByType((type) =>
                asSearched(inItsOrder(type), type)
            );
            const searchedWholeType = computed(() =>
                searchedOfType(store.selectedContentType())
            );
            const searchedRows = computed(() =>
                store.selectedCategoryId()
                    ? asSearched(searchedContent(), store.selectedContentType())
                    : searchedWholeType()
            );
            // The list « elsewhere » searches (`foundElsewhere`), read only
            // once the page is idle: opening a category does not sort the
            // whole type for it.
            const wholeTypeOnceIdle = (): XtreamSelectionItem[] =>
                searchedWholeType();

            const filteredAndSortedContent = computed(() => {
                const categoryId = store.selectedCategoryId();
                const categoryType = store.selectedContentType();
                const searchTerm = store.categorySearchTerm();
                const searched = searchedRows();
                if (!searchTerm.trim()) {
                    // Its titles folded while the page is idle: the first
                    // letter typed does not pay for them.
                    prepareSearchOf(searched, categoryType);
                    if (
                        categoryId &&
                        (categoryType === 'vod' || categoryType === 'series')
                    ) {
                        // And the whole type's, which « elsewhere » looks
                        // through when the category finds nothing.
                        prepareSearchOf(wholeTypeOnceIdle, categoryType);
                    }
                    // The sorted list itself: no tick moves a grid by date.
                    return searchedContent();
                }

                return filterBySearchTerm(searched, searchTerm, categoryType);
            });

            // « Masquer les vus » (C109 1) and « Masquer ce titre » (C73 B),
            // then « Sans doublons » (C61 2 B): each title's first copy that
            // is kept, in the sorted list, before the watch filter and the
            // render window.
            const keptContent = computed(() =>
                shownTitles(store, filteredAndSortedContent())
            );
            const mergedContent = live.contentOf(keptContent);

            const inWatchState = createWatchStateKeeper(store);
            const watchFilteredContent = computed(() =>
                inWatchState(mergedContent())
            );

            // The old D635: a category's search that finds nothing looks
            // through the whole type, as « Tout » would show it.
            const searchElsewhere = computed(() =>
                selectedTypeContentReady() && !watchFilteredContent().length
                    ? foundElsewhere(
                          store,
                          inWatchState,
                          searchedWholeType,
                          () =>
                              categoriesOfType(
                                  parent,
                                  store.selectedContentType()
                              )
                      )
                    : null
            );

            return {
                /**
                 * Get the selected category from the parent store's categories
                 */
                getSelectedCategory: computed(() => {
                    const categoryId = store.selectedCategoryId();
                    // Every item: the view supplies the translated title.
                    if (!categoryId) {
                        const type = store.selectedContentType();
                        return { id: 0, name: '', type };
                    }
                    return categoryById(parent, categoryId);
                }),

                /**
                 * Get catalog items that belong to visible categories.
                 * Hidden categories remain in the underlying catalog for
                 * lookups and global search, but are excluded from section views.
                 */
                getVisibleContentByType: computed(
                    () => getVisibleContentForType
                ),

                /**
                 * The visible slice of the selected category — the first
                 * `visibleCount` items of the stable `filteredAndSortedContent`
                 * intermediate, so growing the window never re-sorts the array.
                 */
                getPaginatedContent: computed(() =>
                    watchFilteredContent().slice(0, store.visibleCount())
                ),

                /**
                 * Get all items from the selected category (without pagination).
                 * Reuses the `filteredAndSortedContent` intermediate to avoid
                 * duplicating the filter+sort work already done for pagination.
                 */
                selectItemsFromSelectedCategory: computed(() =>
                    watchFilteredContent()
                ),

                searchElsewhere,

                /**
                 * Direct's whole account, « Tout » without category, search
                 * nor sort: what its header counts (C63 A, as the old header).
                 */
                liveRootContent: computed(() =>
                    store.selectedContentType() === 'live'
                        ? liveList.root()
                        : []
                ),

                /** Direct's lines, a channel each, and their menus (idea 44). */
                liveLines: computed(() => live.lines),

                /**
                 * The category's channels, every version: a search looks
                 * through them before it makes its lines.
                 */
                liveVersionRows: keptContent,

                /**
                 * The same before the word typed over the list, the very
                 * array when there is none: the list over the picture has a
                 * word of its own.
                 */
                liveRowsBeforeSearch: searchedContent,

                /**
                 * Whether the filtered list extends beyond the current render
                 * window.
                 */
                hasMoreContent: computed(
                    () => watchFilteredContent().length > store.visibleCount()
                ),

                /**
                 * Check if paginated content is loading
                 */
                isPaginatedContentLoading: computed(
                    () =>
                        selectedTypeContentLoading() ||
                        (store.selectedContentType() === 'vod' &&
                            store.watchStateFilter() !== null &&
                            store.positionsLoadState() === 'loading')
                ),

                selectedTypeContentState,

                selectedTypeContentLoading,

                selectedTypeContentReady,

                selectedTypeCountsReady: selectedTypeContentReady,

                /**
                 * Memoized category item counts map.
                 * Selects from per-type pre-computed maps so switching content tabs
                 * is O(1) — no full array scan on every tab switch.
                 */
                getCategoryItemCounts: computed(() =>
                    itemCounts(store.selectedContentType())
                ),

                /**
                 * Get categories for the currently selected content type
                 */
                getCategoriesBySelectedType: computed(() =>
                    shown.categories(store.selectedContentType())
                ),
            };
        }),

        withMethods((store) => ({
            /**
             * Set the content type (live, vod, series)
             */
            setSelectedContentType(type: ContentType): void {
                if (store.selectedContentType() === type) return;

                patchState(store, {
                    selectedContentType: type,
                    watchStateFilter: null,
                    platformFilter: null,
                    selectedCategoryId: null,
                    visibleCount: CATALOG_INITIAL_WINDOW,
                    categorySearchTerm: '',
                });
            },

            /**
             * Set the selected category
             * Only resets the render window when the category actually changes
             */
            setSelectedCategory(categoryId: number | null): void {
                const newCategoryId =
                    categoryId !== null ? Number(categoryId) : null;
                const currentCategoryId = store.selectedCategoryId();

                // Only reset the window if the category actually changed
                if (currentCategoryId !== newCategoryId) {
                    patchState(store, {
                        selectedCategoryId: newCategoryId,
                        visibleCount: CATALOG_INITIAL_WINDOW,
                        categorySearchTerm: '',
                    });
                }
            },

            /**
             * Set the selected item
             */
            setSelectedItem(item: XtreamSelectionItem | null): void {
                patchState(store, { selectedItem: item });
            },

            /**
             * Set the loading details state
             */
            setIsLoadingDetails(isLoading: boolean): void {
                patchState(store, { isLoadingDetails: isLoading });
            },

            /**
             * Set the details error state — with what the failure carried
             * (`status`, `code`: 3R-FICHE-HORS-LIGNE-F5), or none: a
             * `null` error clears all three.
             */
            setDetailsError(error: string | null, failure?: unknown): void {
                // Whatever failed (an Error, an HTTP answer): read, not trusted.
                const carried = failure as
                    | { readonly status?: unknown; readonly code?: unknown }
                    | null
                    | undefined;
                patchState(store, {
                    detailsError: error,
                    detailsErrorStatus:
                        error !== null && typeof carried?.status === 'number'
                            ? carried.status
                            : null,
                    detailsErrorCode:
                        error !== null && typeof carried?.code === 'string'
                            ? carried.code
                            : null,
                });
            },

            /**
             * Reveal the next chunk of the filtered list. No-op once the
             * window already covers everything.
             */
            loadMoreContent(): void {
                const total = store.selectItemsFromSelectedCategory().length;
                if (store.visibleCount() >= total) {
                    return;
                }

                patchState(store, {
                    visibleCount: store.visibleCount() + CATALOG_WINDOW_CHUNK,
                });
            },

            /**
             * Capture the grid scroll offset together with the selection
             * coordinates it belongs to. One snapshot per selection identity:
             * re-saving the same list replaces its entry, saving another list
             * (a tab detour's destroy hook) leaves it intact, and the oldest
             * entry falls out past the bound.
             */
            saveCatalogScrollState(scrollTop: number): void {
                const snapshot: CatalogScrollState = {
                    ...catalogSelectionIdentity(store),
                    visibleCount: store.visibleCount(),
                    scrollTop,
                };

                patchState(store, {
                    savedCatalogScrolls: rememberCatalogScroll(
                        store.savedCatalogScrolls(),
                        snapshot
                    ),
                });
            },

            /**
             * If a snapshot exists for the current selection, restore its
             * render window, remove it, and return the scroll offset to
             * re-apply. Returns null (leaving other snapshots intact)
             * otherwise, so a detour through another list never destroys a
             * saved spot.
             */
            consumeCatalogScrollState(): number | null {
                const current = catalogSelectionIdentity(store);
                const saved = store
                    .savedCatalogScrolls()
                    .find((snapshot) =>
                        matchesCurrentSelection(snapshot, current)
                    );
                if (!saved) {
                    return null;
                }

                patchState(store, {
                    visibleCount: saved.visibleCount,
                    savedCatalogScrolls: store
                        .savedCatalogScrolls()
                        .filter((snapshot) => snapshot !== saved),
                });
                return saved.scrollTop;
            },

            /**
             * Set category content sort mode
             */
            setContentSortMode(mode: XtreamCategorySortMode): void {
                if (store.contentSortMode() === mode) return;
                patchState(store, {
                    contentSortMode: mode,
                    visibleCount: CATALOG_INITIAL_WINDOW,
                });
            },

            /**
             * Direct's sort (C64 A), the grid's and the channel list's: the
             * grid starts over from its first rows when it changes.
             */
            setLiveSortMode(mode: XtreamLiveSortMode): void {
                if (store.liveSortMode() === mode) return;
                patchState(store, {
                    liveSortMode: mode,
                    visibleCount: CATALOG_INITIAL_WINDOW,
                });
            },

            /**
             * The old « Sans doublons » for one screen (C61 2 B): the list
             * starts over from its first rows when it changes.
             */
            setMergeDuplicates(type: 'vod' | 'series', value: boolean): void {
                const merge = store.mergeDuplicates();
                if (merge[type] === value) return;
                patchState(store, {
                    mergeDuplicates: { ...merge, [type]: value },
                    visibleCount: CATALOG_INITIAL_WINDOW,
                });
            },

            /** Idea 65: one platform's titles, or every title. */
            setPlatformFilter(filter: SelectionState['platformFilter']): void {
                patchState(store, toPlatform(filter));
            },

            /**
             * Set the watch-state filter of the films; nothing changes on
             * another content type, or when the filter is the same.
             */
            setWatchStateFilter(value: PortalWatchStateFilter): void {
                if (
                    store.selectedContentType() !== 'vod' ||
                    store.watchStateFilter() === value
                )
                    return;
                patchState(store, {
                    watchStateFilter: value,
                    visibleCount: CATALOG_INITIAL_WINDOW,
                });
            },

            /**
             * Set selected category search term
             */
            setCategorySearchTerm(term: string): void {
                if (store.categorySearchTerm() === term) return;

                store.liveLines().searchFor(term);
                patchState(store, {
                    categorySearchTerm: term,
                    visibleCount: CATALOG_INITIAL_WINDOW,
                });
            },

            /**
             * Reset selection state
             */
            resetSelection(): void {
                patchState(store, emptiedSelection);
            },
        }))
    );
}
