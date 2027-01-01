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
import { GLOBAL_SEARCH_MIN_LENGTH } from '@iptvnator/shared/interfaces';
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
import { SearchAhead } from './search-ahead';

/** « Sans ce que tu as caché », as the search page keeps it. */
export const SEARCH_EXCLUDE_HIDDEN_KEY = 'xtream-search-exclude-hidden';

/** Under the time between two letters typed fast. */
const DRAWN_BETWEEN_LETTERS_MS = 80;

/**
 * Search filters configuration
 */
export interface SearchFilters {
    live: boolean;
    movie: boolean;
    series: boolean;
}

/** The types ticked, as a search asks them. */
export function tickedTypes(filters: SearchFilters): string[] {
    return Object.entries(filters)
        .filter(([, enabled]) => enabled)
        .map(([type]) => type);
}

/** An answer asked without `nearly` is the same with it, unless empty. */
function answers(rows: XtreamContentItem[], nearly?: boolean): boolean {
    return rows.length > 0 || !nearly;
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
            /** The search of the lists in memory: the next one stops it. */
            let latest = new AbortController();
            const supersede = (): number => {
                latest.abort();
                latest = new AbortController();
                return ++searchRequestVersion;
            };
            /** The last answer was drawn before a next letter could come. */
            let drawnInTime = true;
            /**
             * The query the app's own database is answering, on the PC. It
             * runs its queries in line and never drops one: a letter every
             * 30 ms (Backspace held) against 60 to 80 ms a query on a large
             * catalog would leave the last term behind all the others. So one
             * is sent at a time, and of the terms typed meanwhile only the
             * last is asked. The phone searches its lists in memory and stops
             * at once: it never waits.
             */
            let databaseQuery: Promise<void> | null = null;
            const ask = (
                playlistId: string,
                term: string,
                types: string[],
                excludeHidden?: boolean,
                nearly?: boolean
            ): Promise<XtreamContentItem[]> => {
                const inDatabase = runtime.supportsXtreamSqliteDataSource;
                // Too slow to follow the letters: none to let in between.
                const inMemory: [signal?: AbortSignal, atOnce?: true] =
                    inDatabase
                        ? []
                        : drawnInTime
                          ? [latest.signal]
                          : [latest.signal, true];
                const query = dataSource.searchContent(
                    playlistId,
                    term,
                    types,
                    excludeHidden,
                    nearly,
                    ...inMemory
                );
                if (inDatabase) {
                    const free = (): void => {
                        if (databaseQuery === running) databaseQuery = null;
                    };
                    const running: Promise<void> = query.then(free, free);
                    databaseQuery = running;
                }
                return query;
            };
            const publish = (rows: XtreamContentItem[], term: string): void =>
                measureRendererPerformancePhase(
                    RENDERER_PERFORMANCE_PHASE.XTREAM_SEARCH_RESULTS,
                    () =>
                        patchState(store, {
                            searchResults: rows,
                            searchResultsTerm: term,
                            isSearching: false,
                            searchError: false,
                        }),
                    () => ({ items: rows.length })
                );
            const ahead = new SearchAhead();
            onContentLanguageChange(() => ahead.forget());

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
                    const requestVersion = supersede();

                    if (!playlistId || !searchTerm.trim()) {
                        patchState(store, {
                            searchResults: [],
                            searchResultsTerm: '',
                            isSearching: false,
                            searchError: false,
                        });
                        return [];
                    }

                    const early = ahead.take({
                        playlistId,
                        term: searchTerm,
                        types,
                        excludeHidden: !!excludeHidden,
                    });
                    // There already: the page's first image shows it.
                    if (early?.rows && answers(early.rows, nearly)) {
                        publish(early.rows, searchTerm);
                        return early.rows;
                    }

                    patchState(store, {
                        isSearching: true,
                        searchError: false,
                    });

                    try {
                        let results = early && (await early.answer);
                        if (early && requestVersion !== searchRequestVersion) {
                            return [];
                        }
                        if (!results || !answers(results, nearly)) {
                            while (databaseQuery) {
                                await databaseQuery;
                                if (requestVersion !== searchRequestVersion) {
                                    return [];
                                }
                            }
                            results = await ask(
                                playlistId,
                                searchTerm,
                                types,
                                excludeHidden,
                                nearly
                            );
                        }

                        if (requestVersion !== searchRequestVersion) {
                            return results;
                        }

                        publish(results, searchTerm);

                        return results;
                    } catch (error) {
                        // Stopped by the next term, most often.
                        if (requestVersion !== searchRequestVersion) {
                            return [];
                        }
                        logger.error('Error searching content', error);

                        patchState(store, {
                            searchResults: [],
                            searchResultsTerm: null,
                            isSearching: false,
                            searchError: true,
                        });
                        return [];
                    }
                },

                /**
                 * The bar is about to open this account's search: the app's
                 * own database is asked now, not once the page is built
                 * ({@link SearchAhead}). The account is given: from the home
                 * page, the store has none open yet. Never on the phone,
                 * whose lists may not be read yet.
                 */
                searchAhead(playlistId: string, term: string): void {
                    if (
                        !runtime.supportsXtreamSqliteDataSource ||
                        term.length < GLOBAL_SEARCH_MIN_LENGTH
                    ) {
                        return;
                    }
                    const types = tickedTypes(store.searchFilters());
                    const excludeHidden =
                        localStorage.getItem(SEARCH_EXCLUDE_HIDDEN_KEY) ===
                        'true';
                    ahead.ask({ playlistId, term, types, excludeHidden }, () =>
                        ask(playlistId, term, types, excludeHidden, false)
                    );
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
                    supersede();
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
                 * Each letter typed is searched at once: on the PC, always;
                 * from the lists in memory, as long as the page draws an
                 * answer in time. On a slow phone, they piled up, and the
                 * last one came later than after the typing's pause
                 * (5-TEL-TAPER-RECHERCHE-ATTENTE-F5).
                 */
                followsTyping(): boolean {
                    return (
                        runtime.supportsXtreamSqliteDataSource || drawnInTime
                    );
                },

                /** What the page took to draw the last answer. */
                noteAnswerDrawn(ms: number): void {
                    drawnInTime = ms <= DRAWN_BETWEEN_LETTERS_MS;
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
                    supersede();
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
