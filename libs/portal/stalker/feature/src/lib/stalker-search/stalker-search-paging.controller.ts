import {
    type Signal,
    computed,
    linkedSignal,
    resource,
    signal,
} from '@angular/core';
import type { Logger } from '@iptvnator/portal/shared/util';
import {
    loadStalkerSearchPage,
    type StalkerPortalRepairService,
    type StalkerSearchContentType,
    type StalkerSessionService,
    type StalkerVodSource,
} from '@iptvnator/portal/stalker/data-access';
import {
    type DataService,
    resetHostConnectivityGuard,
} from '@iptvnator/services';
import {
    GLOBAL_SEARCH_MIN_LENGTH,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { isStalkerSearchRequestCurrent } from './stalker-search-request.util';
import { dedupeSearchResults } from './stalker-search-results.util';

interface StalkerSearchPagingControllerConfig {
    searchTerm: Signal<string>;
    selectedFilterType: Signal<StalkerSearchContentType>;
    /** The portal being searched; null while none is resolved. */
    currentPlaylist: Signal<PlaylistMeta | null>;
    dataService: DataService;
    stalkerSession: StalkerSessionService;
    portalRepair: StalkerPortalRepairService;
    logger: Logger;
}

interface SearchReturnSnapshot {
    navigationId: number;
    key: string;
    page: number;
    results: StalkerVodSource[];
    total: number | null;
    hasMore: boolean;
    retryAppend: boolean;
}

function searchKey(
    playlist: PlaylistMeta,
    type: StalkerSearchContentType,
    term: string
): string {
    return JSON.stringify([
        playlist._id,
        playlist.sourceSyncRevision,
        type,
        term,
    ]);
}

/**
 * Owns the result paging of the Stalker search page: the portal page being
 * requested and the pages accumulated into one list.
 */
export class StalkerSearchPagingController {
    // Retain one return snapshot in memory. Portal rows never enter history state.
    private static similarReturn: SearchReturnSnapshot | null = null;
    /**
     * Identity of the accumulated results (portal, sync revision, filter,
     * term); a similar-return snapshot is restored only under the same one.
     */
    private searchResultsKey = '';

    constructor(private readonly config: StalkerSearchPagingControllerConfig) {}

    /**
     * Portal page for the current term+filter+portal; resets when any of
     * them changes. The playlist belongs to the identity: Angular reuses the
     * search route across `/stalker/A/search` -> `/stalker/B/search`, and a
     * surviving page number would append portal B's later page onto portal
     * A's accumulated results while skipping B's first page.
     */
    readonly searchPage = linkedSignal({
        source: () => ({
            term: this.config.searchTerm(),
            type: this.config.selectedFilterType(),
            playlistId: this.config.currentPlaylist()?._id ?? null,
        }),
        computation: () => 1,
    });
    /** Pages accumulated into one continuous, deduplicated result list. */
    private readonly accumulatedSearchResults = signal<StalkerVodSource[]>([]);
    readonly searchResults = this.accumulatedSearchResults.asReadonly();
    readonly searchHasMore = signal(false);
    /** The portal's own count for this search, when it gives one. */
    private readonly reportedTotal = signal<number | null>(null);
    /**
     * How many titles were FOUND, not how many are loaded: the portal sends
     * one page at a time, so the header would count up while scrolling. Its
     * total stands in until the last page; then the list itself is counted,
     * since titles repeated across pages were dropped.
     */
    readonly searchResultsFound = computed(() => {
        const loaded = this.accumulatedSearchResults().length;
        const total = this.reportedTotal();
        return loaded > 0 && total !== null && this.searchHasMore()
            ? Math.max(total, loaded)
            : loaded;
    });
    /**
     * A failed append page. The next near-end RETRIES that page instead of
     * advancing — incrementing past it would silently omit its results.
     */
    readonly searchAppendError = signal(false);
    readonly searchError = signal(false);

    readonly searchResultsResource = resource({
        params: () => ({
            contentType: this.config.selectedFilterType(),
            search: this.config.searchTerm(),
            page: this.searchPage(),
            playlistId: this.config.currentPlaylist()?._id ?? null,
        }),
        loader: async ({ params, abortSignal }) => {
            if (params.search.length < GLOBAL_SEARCH_MIN_LENGTH) {
                this.resetSearchAccumulator();
                return [];
            }
            const playlist = this.config.currentPlaylist();
            if (!playlist) {
                // A reused route can land on a deleted/unresolved portal —
                // the previous portal's cards must not keep rendering.
                this.resetSearchAccumulator();
                return [];
            }
            const { portalUrl, macAddress } = playlist;
            if (!portalUrl || !macAddress) {
                this.resetSearchAccumulator();
                return [];
            }
            const contentType = params.contentType;
            this.searchError.set(false);
            this.searchResultsKey = searchKey(
                playlist,
                contentType,
                params.search
            );

            // A stale response (term/filter/page/portal moved on while this
            // page was in flight) must not clobber the accumulated list: the
            // request is not aborted.
            const isCurrent = (): boolean =>
                !abortSignal.aborted &&
                isStalkerSearchRequestCurrent(params, {
                    search: this.config.searchTerm(),
                    contentType: this.config.selectedFilterType(),
                    page: this.searchPage(),
                    playlistId: this.config.currentPlaylist()?._id ?? null,
                });

            try {
                const { rawItems: items, totalItems } =
                    await loadStalkerSearchPage(
                        this.config,
                        playlist,
                        contentType,
                        params.search,
                        params.page
                    );
                if (!isCurrent()) {
                    return items;
                }

                return this.applySearchPageSuccess(
                    params.page,
                    items,
                    totalItems
                );
            } catch (error) {
                this.config.logger.warn('Stalker search page failed', {
                    page: params.page,
                    error,
                });
                if (!isCurrent()) {
                    return this.accumulatedSearchResults();
                }

                return this.applySearchPageFailure(params.page);
            }
        },
    });

    saveForSimilarReturn(navigationId: number): void {
        const results = this.accumulatedSearchResults();
        if (!results.length || this.isInitialSearchLoading()) return;
        StalkerSearchPagingController.similarReturn = {
            navigationId,
            key: this.searchResultsKey,
            page: this.searchPage(),
            results,
            total: this.reportedTotal(),
            hasMore: this.searchHasMore(),
            retryAppend:
                this.searchAppendError() || this.isAppendingSearchResults(),
        };
    }

    restoreAfterSimilarReturn(navigationId: number): void {
        const snapshot = StalkerSearchPagingController.similarReturn;
        if (snapshot?.navigationId !== navigationId) return;
        StalkerSearchPagingController.similarReturn = null;
        const playlist = this.config.currentPlaylist();
        if (
            !playlist ||
            snapshot.key !==
                searchKey(
                    playlist,
                    this.config.selectedFilterType(),
                    this.config.searchTerm()
                )
        )
            return;

        this.searchResultsKey = snapshot.key;
        this.searchPage.set(snapshot.page);
        this.reportedTotal.set(snapshot.total);
        this.searchHasMore.set(snapshot.hasMore);
        this.searchError.set(false);
        this.searchAppendError.set(snapshot.retryAppend);
        this.accumulatedSearchResults.set(snapshot.results);
        // A local resource value cancels an initial load already in flight.
        this.searchResultsResource.set(snapshot.results);
    }

    /**
     * Empties the accumulator and every paging flag — used whenever there is
     * no searchable portal (short term, missing playlist, malformed row).
     */
    resetSearchAccumulator(): void {
        this.accumulatedSearchResults.set([]);
        this.searchHasMore.set(false);
        this.searchAppendError.set(false);
        this.searchError.set(false);
    }

    /** Merges a successful portal page into the accumulated result list. */
    applySearchPageSuccess(
        page: number,
        items: StalkerVodSource[],
        totalItems: number | undefined
    ): StalkerVodSource[] {
        const previous = page === 1 ? [] : this.accumulatedSearchResults();
        const merged =
            page === 1 ? items : dedupeSearchResults([...previous, ...items]);
        // Paging continues only while pages make progress — with OR without
        // a reported total. Dedup after mid-list portal mutations can leave
        // the unique list permanently shorter than total_items, and a
        // repeated page dedupes to no growth; either way a no-progress
        // append is the practical end of the results.
        const madeProgress = page === 1 || merged.length > previous.length;
        this.reportedTotal.set(totalItems ?? null);
        this.searchHasMore.set(
            madeProgress &&
                (typeof totalItems === 'number' && totalItems >= 0
                    ? merged.length < totalItems
                    : items.length > 0)
        );
        this.searchAppendError.set(false);
        this.searchError.set(false);
        this.accumulatedSearchResults.set(merged);
        return merged;
    }

    /**
     * A failed FRESH search (page 1) must not keep rendering the previous
     * query's cards; a failed append keeps the accumulated pages and flags
     * the error so the next near-end retries this page instead of advancing.
     */
    applySearchPageFailure(page: number): StalkerVodSource[] {
        if (page === 1) {
            this.accumulatedSearchResults.set([]);
            this.searchHasMore.set(false);
            this.searchAppendError.set(false);
            this.searchError.set(true);
            return [];
        }

        this.searchAppendError.set(true);
        return this.accumulatedSearchResults();
    }

    /**
     * Result-set identity for the layout's near-end latch and auto-fill
     * budget — term, filter, and portal, mirroring the paging identity.
     */
    readonly searchScrollResetKey = computed(() =>
        [
            this.config.searchTerm(),
            this.config.selectedFilterType(),
            this.config.currentPlaylist()?._id ?? '',
        ].join('|')
    );

    readonly isInitialSearchLoading = computed(
        () => this.searchResultsResource.isLoading() && this.searchPage() === 1
    );
    readonly isAppendingSearchResults = computed(
        () => this.searchResultsResource.isLoading() && this.searchPage() > 1
    );

    loadMoreSearchResults(): void {
        if (this.searchResultsResource.isLoading() || !this.searchHasMore()) {
            return;
        }

        if (this.searchAppendError()) {
            // Retry the SAME page — advancing would permanently omit it.
            void this.retrySearchPage();
            return;
        }

        this.searchPage.update((page) => page + 1);
    }

    /**
     * Two failed search pages are exactly what opens the main process'
     * connectivity guard, so the reset has to precede the reload — otherwise
     * this retry fast-fails without contacting a portal that may have
     * recovered, and keeps repeating the same error until the window expires.
     */
    async retrySearchPage(): Promise<void> {
        // Clear the flag synchronously: awaiting first would leave this branch
        // re-enterable, and the next `nearEnd` event would fire a second retry.
        this.searchAppendError.set(false);
        this.searchError.set(false);
        await resetHostConnectivityGuard(
            this.config.dataService,
            this.config.currentPlaylist()?.portalUrl
        );
        this.searchResultsResource.reload();
    }
}
