import { InjectionToken, Signal } from '@angular/core';
import { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import type { PortalSeriesBadge } from './portal-series-badge';
import type {
    PortalWatchState,
    PortalWatchStateFilter,
} from './portal-watch-state';

export type PortalCatalogProvider = 'xtream' | 'stalker';

export type PortalCatalogSortMode =
    | 'date-desc'
    | 'date-asc'
    | 'name-asc'
    | 'name-desc'
    | 'rating-desc'
    | 'rating-asc';

export interface PortalCatalogPlaylistMeta {
    id: string;
    title?: string;
    portalUrl?: string;
    macAddress?: string;
    userAgent?: string;
    referer?: string;
    origin?: string;
}

/**
 * What a catalog card shows about playback: a percent for the movie
 * progress capsule, and one shared watch state for the corner badge
 * (`resolvePortalWatchState` / `resolvePortalSeriesWatchState`).
 */
export interface PortalCatalogItemProgress {
    progress?: number;
    watchState?: PortalWatchState;
    /** A series' place, the old Series card's badge (T7b, series.md). */
    seriesBadge?: PortalSeriesBadge | null;
}

/**
 * Optional state of a provider's saved-positions read, shown by the movies
 * page's banner (« Chargement de l'historique de visionnage… », « Impossible
 * de mettre à jour la progression. Réessaie. » → Réessayer).
 */
export interface PortalCatalogPositionsLoad {
    readonly loadState: Signal<
        'idle' | 'loading' | 'ready' | 'error' | 'retrying'
    >;
    /** Reads the positions again; nothing unless the last read failed. */
    retryPositions(): void;
}

/**
 * Optional « Sans doublons » (C61 2 B): each title once, its first copy in
 * the list's order, kept for each screen. Unsupported screens hide it.
 */
export interface PortalCatalogMergeDuplicates {
    readonly supported: Signal<boolean>;
    readonly enabled: Signal<boolean>;
    setEnabled(value: boolean): void;
}

/** A platform to choose: « Netflix ». */
export interface PortalCatalogPlatform {
    readonly key: string;
    readonly label: string;
}

/**
 * Optional « Films and Series by platform » (idea 65): what a platform has in
 * France and the provider has too, the most popular first. Its titles come in
 * parts, as the list is read further.
 */
export interface PortalCatalogPlatforms {
    /** Empty without TMDB, and until it has answered: nothing is shown. */
    readonly options: Signal<readonly PortalCatalogPlatform[]>;
    readonly chosen: Signal<PortalCatalogPlatform | null>;
    /** Null shows every title again. */
    choose(key: string | null): void;
    /** Looking for titles, none to show yet. */
    readonly searching: Signal<boolean>;
    /** Looking for the titles after those shown. */
    readonly appending: Signal<boolean>;
    /** TMDB did not answer: with nothing to show, or after some titles. */
    readonly failed: Signal<boolean>;
    readonly appendFailed: Signal<boolean>;
    /** Whether the list may still grow: its count is not the last one. */
    readonly more: Signal<boolean>;
    retry(): void;
}

/** What a list is narrowed to and sorted by, beside its category and search. */
export interface PortalCatalogRefinements {
    readonly sort: PortalCatalogSortMode;
    readonly watch: PortalWatchStateFilter;
    /** The platform's key. */
    readonly platform: string | null;
}

/** A title hidden by hand: its screen and its name as the provider lists it. */
export interface PortalCatalogHiddenTitle {
    readonly type: 'vod' | 'series';
    readonly name: string;
}

/**
 * Optional « Masquer ce titre » (C73 B): the card menu hides a title from
 * the screen shown (Films or Series), and the chip shows them all again.
 */
export interface PortalCatalogHiddenTitles {
    readonly supported: Signal<boolean>;
    /** Titles hidden from the screen shown. */
    readonly count: Signal<number>;
    /** Hides the card's title from the screen shown; what to undo, or null. */
    hide(item: Record<string, unknown>): PortalCatalogHiddenTitle | null;
    unhide(title: PortalCatalogHiddenTitle): void;
    /** Shows every title hidden from the screen shown again. */
    unhideShown(): void;
}

/**
 * The old D635 (`catalogue-ailleurs.ts`): a category holding titles that a
 * search left empty in the category shown, the fullest first; an empty list
 * when none does, null when there is nothing to say (no category, no search,
 * or something found).
 */
export interface PortalCatalogSearchElsewhere {
    readonly name: string;
    readonly count: number;
}

/**
 * Optional star on each catalog card (C68 A): which cards are favourites, by
 * their grid id (`String(xtream_id)`), and the toggle. `ids` stays null until
 * the provider has read its favourites; the grid draws no star until then.
 */
export interface PortalCatalogGridFavorites {
    readonly ids: Signal<ReadonlySet<string> | null>;
    toggle(item: Record<string, unknown>): void;
}

/**
 * Optional bookmark on each catalog card, beside its star (idea 122): which
 * cards are in one of his lists, by their grid id, and what its click and the
 * menu's row do.
 */
export interface PortalCatalogTitleLists {
    readonly ids: Signal<ReadonlySet<string> | null>;
    /** The bookmark: puts the title in his last list, or opens the choice. */
    mark(item: Record<string, unknown>): void;
    /** Opens the choice of its lists. */
    choose(item: Record<string, unknown>): void;
}

/**
 * Optional film rows of the card menu (C75 A; the old card's menu,
 * `films.md` § 3.2): « Marquer comme vu », « Copier le lien du flux » and
 * « Télécharger », each on what the film's page already does. The reads
 * follow signals, so the menu's labels follow the card shown.
 */
export interface PortalCatalogCardActions {
    /** Whether the cards shown are films (none of these rows on a series). */
    readonly supported: Signal<boolean>;
    /** Whether a film can be downloaded here (the desktop app). */
    readonly canDownload: Signal<boolean>;
    isWatched(item: Record<string, unknown>): boolean;
    /** False until the state is known, or while a write or player runs. */
    canToggleWatched(item: Record<string, unknown>): boolean;
    /** Resolves true once the write landed. */
    toggleWatched(item: Record<string, unknown>): Promise<boolean>;
    /** The menu opens on the card: what its link needs is asked for now. */
    prepareLink?(item: Record<string, unknown>): void;
    /** Resolves true once the film's stream link is on the clipboard. */
    copyLink(item: Record<string, unknown>): Promise<boolean>;
}

export interface PortalCatalogFacade<
    TCategory = unknown,
    TItem = unknown,
    TSelectedItem = unknown,
> {
    readonly provider: PortalCatalogProvider;
    /** Arrival state may be consumed only after the destination portal is installed. */
    readonly routeReady?: Signal<boolean>;
    readonly contentType: Signal<string | null | undefined>;
    readonly selectedCategory: Signal<TCategory | null | undefined>;
    readonly paginatedContent: Signal<readonly TItem[] | undefined>;
    readonly selectedItem: Signal<TSelectedItem | null | undefined>;
    readonly isPaginatedContentLoading: Signal<boolean>;
    /**
     * Null while no provider category is selected and the catalog lists every
     * item; the view shows its own translated "All items" title then.
     */
    readonly selectedCategoryTitle: Signal<string | null>;
    /**
     * Optional: the term the list is filtered by, where the list follows each
     * letter typed, ahead of the `q` in the address.
     */
    readonly searchQuery?: Signal<string>;
    readonly categoryItemCount: Signal<number>;
    /**
     * Optional: the account's titles the screen shows, before its category,
     * its search and its sort — the same array until they change. What tells
     * the showcase that the catalogue changed.
     */
    readonly catalogTitles?: Signal<readonly object[]>;
    readonly contentSortMode: Signal<PortalCatalogSortMode | null>;
    readonly playlist: Signal<PortalCatalogPlaylistMeta | null>;
    /**
     * Infinite-scroll contract: the facade grows one continuous list via
     * `loadMore()`; the catalog view renders no paginator.
     */
    readonly hasMore: Signal<boolean>;
    /** True while an asynchronous append is in flight (tail spinner). */
    readonly isAppending: Signal<boolean>;
    /** True when the latest append failed; the tail shows a retry action. */
    readonly appendError: Signal<boolean>;
    /** First-page failure, distinct from a successfully empty category. */
    readonly contentError?: Signal<boolean>;
    retryContent?(): void;
    loadMore(): void;
    retryAppend(): void;
    /**
     * Scroll-position handoff for detail round-trips: the view saves the grid
     * offset when an item opens, and consumes it (the facade restores the
     * matching list window first) when the same list is shown again. Returns
     * null when the saved position no longer matches the current selection.
     */
    saveScrollPosition?(scrollTop: number): void;
    consumeSavedScrollPosition?(): number | null;
    /** Restore Stalker pages and scroll for a specific Similar return entry. */
    restoreCatalogSimilarReturn?(navigationId: number): void;
    /**
     * Optional IMDb-rating capability (Xtream VOD/series). Providers without
     * structured ratings (e.g. Stalker) leave it undefined, and the rating
     * sort options hide themselves in the UI.
     */
    readonly supportsRatingSort?: boolean;
    /** Optional Movies-only watch status filter. Null selects every movie. */
    readonly supportsWatchStateFilter?: boolean;
    readonly watchStateFilter?: Signal<PortalWatchStateFilter>;
    readonly watchFilterLoadState?: Signal<
        'idle' | 'loading' | 'ready' | 'error'
    >;
    setWatchStateFilter?(value: PortalWatchStateFilter): void;
    retryWatchFilterPositions?(): void;
    readonly positionsLoad?: PortalCatalogPositionsLoad;
    readonly mergeDuplicates?: PortalCatalogMergeDuplicates;
    readonly platforms?: PortalCatalogPlatforms;
    /**
     * Optional (APK-MOBILE.md, 4.46): the phone app keeps them, and puts them
     * back in the page it opens after Android closed it. An order put back is
     * for that page only: never written as the user's own.
     */
    readonly refinements?: Signal<PortalCatalogRefinements>;
    restoreRefinements?(kept: PortalCatalogRefinements): void;
    /** Where else an empty search in a category finds its words. */
    readonly searchElsewhere?: Signal<
        readonly PortalCatalogSearchElsewhere[] | null
    >;
    readonly hiddenTitles?: PortalCatalogHiddenTitles;
    /**
     * Optional account for D798 (Xtream's Films and Series): every title of
     * the screen's account, as the store holds them, so a card writes the
     * country closing its name only where it tells two titles apart. Null
     * until the account's titles are there; a provider without it (Stalker)
     * keeps every name as written.
     */
    readonly countryScope?: Signal<readonly object[] | null>;
    /**
     * Optional names for D1202 (Xtream's Films and Series): each category of
     * the account by the id its titles carry in `category_id`, so a card
     * without a language tag wears its category's. Null until read; a
     * provider without it (Stalker) keeps the tag only.
     */
    readonly categoryNames?: Signal<ReadonlyMap<string, string> | null>;
    /**
     * Optional, idée 22 (C106 A): the ids of this account's titles whose
     * sheet was opened these two weeks (`OpenedSheetsService`); their card
     * drops « NOUVEAU ». Null, or a provider without it: the badge as before.
     */
    readonly openedIds?: Signal<ReadonlySet<string> | null>;
    /**
     * Optional star on each card (C68 A). Called once by the page, in its
     * own injection context: the favourites are read and followed as long as
     * the page lives — never by the route's facade, which outlives it.
     */
    createGridFavorites?(): PortalCatalogGridFavorites;
    /** Optional bookmark on each card (idea 122), made as the star is. */
    createTitleLists?(): PortalCatalogTitleLists;
    /**
     * Optional film rows of the card menu (C75 A). Called once by the page,
     * in its own injection context, as the star is.
     */
    createCardActions?(): PortalCatalogCardActions;

    initialize(categoryId?: string | null): void;
    setSearchQuery?(query: string): void;
    clearSelectedItem(): void;
    setContentSortMode(mode: PortalCatalogSortMode): void;
    selectItem(item: TItem): string[] | null;
    /**
     * Optional (C145 d2): asks ahead for the sheet `item` opens — a pointer
     * or the keyboard focus rested 0.15 s on its card, or (`urgent`) the
     * primary button went down on it. Never shows anything: the click asks
     * again whatever did not come. Absent for providers that cannot.
     */
    prefetchItem?(item: TItem, urgent: boolean): void;
    /**
     * Optional: re-fetches a selection that was injected from a stored
     * snapshot (navigation state, favorites) so stale embedded data —
     * e.g. a Stalker embedded-series episode list — is refreshed in the
     * background. No-op for providers whose selections are always fresh.
     */
    refreshSnapshotSelection?(): void;
    getItemProgress(item: TItem): PortalCatalogItemProgress;
}

export interface StalkerPortalCatalogFacade<
    TCategory = unknown,
    TItem = unknown,
    TSelectedItem = unknown,
> extends PortalCatalogFacade<TCategory, TItem, TSelectedItem> {
    readonly provider: 'stalker';

    addToFavorites(item: Record<string, unknown>, onDone?: () => void): void;
    removeFromFavorites(favoriteId: string, onDone?: () => void): void;
    fetchMovieFileId(itemId: string): Promise<string | null>;
    /**
     * `linkFlags` carries the catalog row's `use_http_tmp_link` /
     * `use_load_balancing`; without it the portal is always asked for a
     * temporary link.
     *
     * The shape is spelled out rather than imported as `StalkerLinkFlagSource`
     * on purpose: this lib is `type:util`/`domain:portal-shared` and may not
     * depend on `portal-stalker-data-access` (`type:data-access`/`domain:stalker`)
     * — the Nx module-boundary rule rejects that edge.
     */
    fetchLinkToPlay(
        portalUrl: string,
        macAddress: string,
        cmd: string,
        series?: number,
        linkFlags?: {
            use_http_tmp_link?: unknown;
            use_load_balancing?: unknown;
        }
    ): Promise<string>;
    resolveVodPlayback(
        cmd?: string,
        title?: string,
        thumbnail?: string,
        startTime?: number
    ): Promise<ResolvedPortalPlayback>;
}

export const PORTAL_CATALOG_FACADE = new InjectionToken<PortalCatalogFacade>(
    'PORTAL_CATALOG_FACADE'
);
