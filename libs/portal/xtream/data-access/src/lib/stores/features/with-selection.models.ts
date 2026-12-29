import type { PortalWatchStateFilter } from '@iptvnator/portal/shared/util/tokens';
import { ContentType, XtreamContentLoadState } from '../../xtream-state';

export type XtreamCategorySortMode =
    | 'date-desc'
    | 'date-asc'
    | 'name-asc'
    | 'name-desc'
    | 'rating-desc'
    | 'rating-asc';

/**
 * Direct's one sort, for the grid and the channel list (C64 A): the provider's
 * order — the old « Numéro de chaîne », the base keeps the channels in it —
 * or by name. The same values as the channel list's `PortalChannelSortMode`.
 */
export type XtreamLiveSortMode = 'server' | 'name-asc' | 'name-desc';

/**
 * First render window of the infinite-scroll catalog grid. Growing the window
 * is a free in-memory slice, so the initial batch is a generous constant — the
 * shared scroll directive tops it up by measuring container overflow rather
 * than by computing card counts from the viewport.
 */
export const CATALOG_INITIAL_WINDOW = 50;

/** How many more items each `loadMoreContent()` reveals. */
export const CATALOG_WINDOW_CHUNK = 50;

/**
 * Grid scroll position captured when a list view goes away (detail opened,
 * tab switched), so returning to the same list restores both the render
 * window and the scroll offset. The selection coordinates identify the
 * snapshot: only an exact match may restore it.
 */
export interface CatalogScrollState {
    contentType: ContentType;
    categoryId: number | null;
    searchTerm: string;
    sortMode: XtreamCategorySortMode;
    watchStateFilter: PortalWatchStateFilter;
    /** « Sans doublons » on for this list (C61 2 B): another list of rows. */
    mergeDuplicates: boolean;
    /** Direct sorted by name (C64 A); absent in the provider's order. */
    liveSortMode?: Exclude<XtreamLiveSortMode, 'server'>;
    /** The platform chosen (idea 65), by its key; absent without one. */
    platform?: string;
    visibleCount: number;
    scrollTop: number;
}

/**
 * Idea 65: the titles of one platform (« Netflix »), by their `xtream_id`,
 * each with its place in the platform's own order, the most popular first.
 */
export interface XtreamPlatformFilter {
    readonly key: string;
    readonly ranks: ReadonlyMap<number, number>;
}

/** The old « Sans doublons », on or off for Films and Series apart. */
export type XtreamMergeDuplicates = Readonly<Record<'vod' | 'series', boolean>>;

/**
 * Snapshots are kept per selection identity (one slot would let a tab detour
 * — VOD → Series → VOD — overwrite the first tab's spot with the second's on
 * destroy). Bounded so a long browsing session cannot accumulate one entry
 * per category visited.
 */
export const MAX_SAVED_CATALOG_SCROLLS = 8;

/**
 * Selection state for managing UI selection and the infinite-scroll window
 */
export interface SelectionState {
    selectedContentType: ContentType;
    selectedCategoryId: number | null;
    selectedItem: XtreamSelectionItem | null;
    visibleCount: number;
    savedCatalogScrolls: CatalogScrollState[];
    contentSortMode: XtreamCategorySortMode;
    liveSortMode: XtreamLiveSortMode;
    categorySearchTerm: string;
    watchStateFilter: PortalWatchStateFilter;
    mergeDuplicates: XtreamMergeDuplicates;
    platformFilter: XtreamPlatformFilter | null;
    isLoadingDetails: boolean;
    detailsError: string | null;
    /**
     * 3R-FICHE-HORS-LIGNE-F5 (C487 C): what the failure said beyond its
     * message — the HTTP status (0: no answer at all, on the phone the PC
     * silent) and the network code — for the sheet to say why, in words.
     */
    detailsErrorStatus: number | null;
    detailsErrorCode: string | null;
    /**
     * How many times the selection was emptied with its account (`resetStore`):
     * an open sheet then lost its detail, and asks for it again
     * (DEFAUT-FICHE-CHARGE-SANS-FIN).
     */
    selectionResets: number;
}

/**
 * Initial selection state
 */
export const initialSelectionState: SelectionState = {
    selectedContentType: 'vod',
    selectedCategoryId: null,
    selectedItem: null,
    visibleCount: CATALOG_INITIAL_WINDOW,
    savedCatalogScrolls: [],
    contentSortMode: 'date-desc',
    liveSortMode: 'server',
    categorySearchTerm: '',
    watchStateFilter: null,
    mergeDuplicates: { vod: false, series: false },
    platformFilter: null,
    isLoadingDetails: false,
    detailsError: null,
    detailsErrorStatus: null,
    detailsErrorCode: null,
    selectionResets: 0,
};

/** Back to the start, and counted. */
export const emptiedSelection = (state: SelectionState): SelectionState => ({
    ...initialSelectionState,
    selectionResets: state.selectionResets + 1,
});

export const matchesCurrentSelection = (
    snapshot: CatalogScrollState,
    current: Omit<CatalogScrollState, 'visibleCount' | 'scrollTop'>
): boolean =>
    snapshot.contentType === current.contentType &&
    snapshot.categoryId === current.categoryId &&
    snapshot.searchTerm === current.searchTerm &&
    snapshot.sortMode === current.sortMode &&
    snapshot.watchStateFilter === current.watchStateFilter &&
    snapshot.mergeDuplicates === current.mergeDuplicates &&
    snapshot.liveSortMode === current.liveSortMode &&
    snapshot.platform === current.platform;

export interface XtreamSelectionCategory {
    readonly [key: string]: unknown;
    readonly category_name?: string;
    readonly category_id?: string | number;
    readonly id?: string | number;
    readonly name?: string;
    readonly type?: ContentType;
    readonly hidden?: boolean;
}

export interface XtreamSelectionItem {
    readonly [key: string]: unknown;
    readonly added?: string;
    readonly category_id?: string | number;
    readonly episodes?: unknown;
    readonly id?: string | number;
    readonly info?:
        | {
              readonly actors?: string;
              readonly backdrop_path?: string[];
              readonly cast?: string;
              readonly country?: string;
              readonly cover?: string;
              readonly description?: string;
              readonly director?: string;
              readonly duration?: string;
              readonly episode_run_time?: number | string;
              readonly genre?: string;
              readonly movie_image?: string;
              readonly name?: string;
              readonly plot?: string;
              readonly rating?: number | string;
              readonly rating_imdb?: string;
              readonly rating_kinopoisk?: string;
              readonly releaseDate?: string;
              readonly releasedate?: string;
              readonly youtube_trailer?: string;
          }
        | []
        | null;
    readonly last_modified?: string;
    readonly movie_data?: {
        readonly name?: string;
    };
    readonly name?: string;
    readonly series_id?: string | number;
    readonly stream_id?: string | number;
    readonly title?: string;
    readonly xtream_id?: number;
}

export type ParentSelectionStoreLike = {
    contentLoadStateByType?: () => Record<ContentType, XtreamContentLoadState>;
    isLoadingContent?: () => boolean;
    liveCategories?: () => XtreamSelectionCategory[];
    liveStreams?: () => XtreamSelectionItem[];
    serialCategories?: () => XtreamSelectionCategory[];
    serialStreams?: () => XtreamSelectionItem[];
    vodCategories?: () => XtreamSelectionCategory[];
    vodStreams?: () => XtreamSelectionItem[];
};
