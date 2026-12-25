import { inject } from '@angular/core';
import {
    patchState,
    signalStoreFeature,
    withHooks,
    withMethods,
    withState,
} from '@ngrx/signals';
import {
    onContentLanguageChange,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import {
    measureRendererPerformancePhase,
    RENDERER_PERFORMANCE_PHASE,
} from '@iptvnator/shared/logging';
import {
    XTREAM_DATA_SOURCE,
    XtreamContentItem,
} from '../../data-sources/xtream-data-source.interface';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import { XtreamSearchResultItem } from '../../xtream-state';

/**
 * Search filters configuration
 */
export interface SearchFilters {
    live: boolean;
    movie: boolean;
    series: boolean;
}

/**
 * Search state for managing search results
 */
export interface SearchState {
    searchTerm: string;
    searchFilters: SearchFilters;
    searchResults: XtreamSearchResultItem[];
    /**
     * The term `searchResults` answers: '' once emptied for a term too short
     * to search, null while nothing answers (never searched, failed).
     */
    searchResultsTerm: string | null;
    isSearching: boolean;
    searchError: boolean;
}

type SearchContentParams = {
    term: string;
    types: string[];
    excludeHidden?: boolean;
    /** Nothing as typed: the titles nearest to it (idea 115). */
    nearly?: boolean;
};

/**
 * Initial search filters
 */
const initialSearchFilters: SearchFilters = {
    live: true,
    movie: true,
    series: true,
};

/**
 * Initial search state
 */
const initialSearchState: SearchState = {
    searchTerm: '',
    searchFilters: initialSearchFilters,
    searchResults: [],
    searchResultsTerm: null,
    isSearching: false,
    searchError: false,
};

/**
 * Search feature store for the account's content search (the bar's loupe).
 * The global search it also fed left the app (R3, C215 a, Hugo, 29 Nov 2026
 * at 20:48): only the current playlist is searched.
 */
export function withSearch() {
    const logger = createLogger('withSearch');
    type ParentSearchStoreLike = {
        playlistId?: () => string | null;
    };

    return signalStoreFeature(
        withState<SearchState>(initialSearchState),

        withMethods((store) => {
            const dataSource = inject(XTREAM_DATA_SOURCE);
            const runtime = inject(RuntimeCapabilitiesService);
            let searchRequestVersion = 0;
            /**
             * The query the app's own database is answering, on the PC. It
             * runs its queries in line and never drops one: a letter every
             * 30 ms (Backspace held) against 60 to 80 ms a query on a large
             * catalog would leave the last term behind all the others. So one
             * is sent at a time, and of the terms typed meanwhile only the
             * last is asked. A server answers side by side: it never waits.
             */
            let databaseQuery: Promise<void> | null = null;
            const databaseFree = () => {
                databaseQuery = null;
            };
            /**
             * 5-RECHERCHE-FILTRE-REMIS-F6: what the last term found, by the
             * rest of its question (its types, the hidden ones). A type
             * ticked back finds its answer at the click; the source is asked
             * all the same, and its word is the last. Forgotten, a new map
             * takes its place: a search in flight writes in the old one.
             */
            let answers = new Map<string, XtreamSearchResultItem[]>();
            let answersTerm = '';

            return {
                /**
                 * Search content within the current playlist
                 */
                async searchContent(
                    searchTermOrParams: string | SearchContentParams,
                    typesArg?: string[],
                    excludeHiddenArg?: boolean
                ): Promise<XtreamContentItem[]> {
                    const searchTerm =
                        typeof searchTermOrParams === 'string'
                            ? searchTermOrParams
                            : searchTermOrParams.term;
                    const types =
                        typeof searchTermOrParams === 'string'
                            ? (typesArg ?? [])
                            : searchTermOrParams.types;
                    const excludeHidden =
                        typeof searchTermOrParams === 'string'
                            ? excludeHiddenArg
                            : searchTermOrParams.excludeHidden;
                    const nearly =
                        typeof searchTermOrParams === 'string'
                            ? undefined
                            : searchTermOrParams.nearly;

                    // Access parent store's playlistId (from withPortal)
                    const storeAny = store as ParentSearchStoreLike;
                    const playlistId = storeAny.playlistId?.();
                    const requestVersion = ++searchRequestVersion;

                    if (!playlistId || !searchTerm.trim()) {
                        patchState(store, {
                            searchResults: [],
                            searchResultsTerm: '',
                            isSearching: false,
                            searchError: false,
                        });
                        return [];
                    }

                    const asked = JSON.stringify([playlistId, searchTerm]);
                    if (asked !== answersTerm) answers = new Map();
                    answersTerm = asked;
                    const kept = answers;
                    const question = JSON.stringify([
                        [...types].sort(),
                        excludeHidden,
                        nearly,
                    ]);
                    const known = kept.get(question);
                    patchState(store, {
                        isSearching: true,
                        searchError: false,
                        ...(known && {
                            searchResults: known,
                            searchResultsTerm: searchTerm,
                        }),
                    });

                    try {
                        while (databaseQuery) {
                            await databaseQuery;
                            if (requestVersion !== searchRequestVersion) {
                                return [];
                            }
                        }
                        const query = dataSource.searchContent(
                            playlistId,
                            searchTerm,
                            types,
                            excludeHidden,
                            nearly
                        );
                        if (runtime.supportsXtreamSqliteDataSource) {
                            databaseQuery = query.then(
                                databaseFree,
                                databaseFree
                            );
                        }
                        const results = await query;

                        if (requestVersion !== searchRequestVersion) {
                            return results;
                        }

                        kept.set(question, results);
                        measureRendererPerformancePhase(
                            RENDERER_PERFORMANCE_PHASE.XTREAM_SEARCH_RESULTS,
                            () =>
                                patchState(store, {
                                    searchResults: results,
                                    searchResultsTerm: searchTerm,
                                    isSearching: false,
                                }),
                            () => ({ items: results.length })
                        );

                        return results;
                    } catch (error) {
                        logger.error('Error searching content', error);

                        if (requestVersion !== searchRequestVersion) {
                            return [];
                        }

                        answers = new Map();
                        patchState(store, {
                            searchResults: [],
                            searchResultsTerm: null,
                            isSearching: false,
                            searchError: true,
                        });
                        return [];
                    }
                },

                /** The lists are read: the source may ready their search. */
                prepareSearch(): void {
                    const parent = store as ParentSearchStoreLike;
                    const playlistId = parent.playlistId?.();
                    if (playlistId) {
                        dataSource.prepareSearch?.(playlistId);
                    }
                },

                /**
                 * Empty the results and keep the term and the filters: the
                 * term became too short to search. A search still in flight
                 * for the longer term no longer lands under the short one.
                 */
                clearSearchResults(): void {
                    searchRequestVersion++;
                    patchState(store, {
                        searchResults: [],
                        searchResultsTerm: '',
                        isSearching: false,
                        searchError: false,
                    });
                },

                /**
                 * The answer kept no longer stands for anything: the next
                 * search has nothing to leave on screen while it runs. A
                 * search in flight goes on.
                 */
                forgetSearchAnswer(): void {
                    answers = new Map();
                    patchState(store, {
                        searchResults: [],
                        searchResultsTerm: null,
                    });
                },

                /**
                 * Set the search term
                 */
                setSearchTerm(term: string): void {
                    patchState(store, { searchTerm: term });
                },

                /**
                 * Update a single filter
                 */
                updateSearchFilter(
                    key: keyof SearchFilters,
                    value: boolean
                ): void {
                    patchState(store, {
                        searchFilters: {
                            ...store.searchFilters(),
                            [key]: value,
                        },
                    });
                },

                /**
                 * Clear search results
                 */
                resetSearchResults(): void {
                    searchRequestVersion++;
                    answers = new Map();
                    patchState(store, initialSearchState);
                },
            };
        }),

        withHooks({
            // "Show French content only" changed, on whatever page: what was
            // found under the other value never comes back on screen.
            onInit(store) {
                onContentLanguageChange(() => store.forgetSearchAnswer());
            },
        })
    );
}
