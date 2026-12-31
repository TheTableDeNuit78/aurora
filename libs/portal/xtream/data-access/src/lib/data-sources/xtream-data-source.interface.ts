import type {
    AuroraRecentLists,
    XtreamFavoriteCatalogStatus,
} from '@iptvnator/shared/interfaces';
import { InjectionToken } from '@angular/core';
import {
    ContentMetadataPatch,
    KeptXtreamDetailAnswer,
    XtreamContentType,
    XtreamDetailAnswerWrite,
    PlaybackPositionData,
    XtreamPendingRestoreState,
    VodSourceCandidateRow,
    XtreamCategory,
    XtreamLiveStream,
    XtreamSerieItem,
    XtreamVodStream,
} from '@iptvnator/shared/interfaces';
import type { DbOperationEvent } from '@iptvnator/services';
import {
    CategoryType,
    StreamType,
    XtreamCredentials,
} from '../services/xtream-api.service';
import type { XtreamSheetIdentity } from '../xtream-content-metadata.util';

// Re-export for backward compatibility
export type { PlaybackPositionData };

export {
    XTREAM_CONTENT_TYPES,
    type XtreamContentType,
} from '@iptvnator/shared/interfaces';

/** Captured from the content that actually starts playback, not a later catalog lookup. */
export interface XtreamPlayedContent extends ContentMetadataPatch {
    readonly title: string;
    readonly posterUrl?: string;
    readonly categoryId?: number | string;
}

/** SQLite row id on Electron; provider id on PWA. Always carry type for PWA. */
export interface TypedXtreamCollectionRef {
    /** Portable provider ID when a retained favorite has no catalog row. */
    readonly providerId?: number;
    readonly id: number;
    readonly type: XtreamContentType;
    /**
     * Expected identity of the rendered collection row, independent of catalog
     * hydration (`tmdbId`, `releaseYear`). A detail view passes its whole
     * metadata patch: a cold PWA Favorite save applies it as its backfill
     * would (3R-E2E-XTREAM-FAVORITES-RESTORE-INSTABLE-F4).
     */
    readonly identity?: Readonly<XtreamSheetIdentity>;
}
export type XtreamCollectionRef = number | TypedXtreamCollectionRef;

export function xtreamCollectionId(ref: XtreamCollectionRef): number {
    return typeof ref === 'number' ? ref : ref.id;
}

/**
 * Playlist representation in the data source
 */
export interface XtreamPlaylistData {
    id: string;
    name: string;
    title?: string; // Alias for name, used in some templates
    updateDate?: number;
    serverUrl: string;
    username: string;
    password: string;
    type: string;
    userAgent?: string;
    referrer?: string;
    origin?: string;
    serverTimezone?: string;
    xtreamContentTypes?: XtreamContentType[];
    allowedOutputFormats?: string[];
}

/**
 * Content item from the data source.
 * Includes fields from XtreamItem for template compatibility.
 */
export interface XtreamContentItem {
    // Core DB fields
    id: number;
    category_id: number | string; // Can be number (DB) or string (API)
    title: string;
    rating: string;
    added: string;
    poster_url: string;
    backdrop_url?: string | null;
    tmdb_id?: number | null;
    release_year?: number | null;
    original_title?: string | null;
    epg_channel_id?: string | null;
    tv_archive?: number | null;
    tv_archive_duration?: number | null;
    direct_source?: string | null;
    xtream_id: number;
    type: string;
    added_at?: string;
    viewed_at?: string;
    position?: number | null;
    /** Idea 115: found in spite of a typo, nothing holding the term as typed. */
    nearMatch?: boolean;
    /** Last confirmed availability of a persisted collection snapshot. */
    catalog_status?: XtreamFavoriteCatalogStatus;
    /** PWA evidence: absence may recover sparsely; a known conflict needs confirmation. */
    catalog_missing_reason?: 'absent' | 'identity_conflict' | null;

    // XtreamItem compatibility fields (optional for search/navigation)
    num?: number;
    name?: string;
    stream_type?: 'live' | 'movie';
    stream_id?: number;
    stream_icon?: string;
    custom_sid?: string;
    rating_imdb?: string;

    // Global search result fields
    description?: string;
    playlist_id?: string;
    playlist_name?: string;
}

/** An update's titles of one type, under his box and his categories (4.68). */
export interface XtreamNewTitlesHeld {
    /** The newest first. */
    readonly rows: readonly XtreamContentItem[];
    readonly categories: readonly XtreamCategory[];
}

/** Shared history can arrive before its native catalog row exists. */
export interface XtreamRecentItem extends Omit<XtreamContentItem, 'id'> {
    id: number | null;
}

export interface XtreamFavoriteItem extends Omit<
    XtreamContentItem,
    'id' | 'category_id'
> {
    id: number | null;
    category_id: number | string | null;
    favorite_id?: number;
}

/**
 * Category from the database with additional fields
 */
export interface XtreamCategoryFromDb {
    id: number;
    name: string;
    playlist_id: string;
    type: 'movies' | 'live' | 'series';
    xtream_id: number;
    hidden: boolean;
}

/**
 * 3R-TEL-CATEGORIES-GERER-F5: one category of the PC's own list, as its
 * catalog brings it to the phone — hidden ones too — with the PC's « French
 * only » mark (`PC_CATALOG_FRENCH`): `hidden` for another language not shown
 * by hand, `kept` otherwise.
 */
export interface XtreamPcCategory {
    readonly xtreamId: number;
    readonly name: string;
    readonly hidden: boolean;
    readonly fr?: number;
}

/** What the phone's dialog changed, in the provider's ids, for the PC. */
export interface XtreamPcCategoryChange {
    readonly hide: readonly number[];
    readonly show: readonly number[];
    /** This type's categories of another language shown by hand, all of them. */
    readonly shownByHand?: readonly number[];
}

/** The PC's own category lists, as the phone reads and saves them. */
export interface XtreamPcCategoryLists {
    /**
     * Every category of the type, hidden ones too; null when this account's
     * catalog does not come from the PC.
     */
    read(
        playlistId: string,
        type: DbCategoryType
    ): Promise<readonly XtreamPcCategory[] | null>;
    /**
     * Sent to the PC, which writes it as its own dialog does; true once
     * written there and this device's lists read again.
     */
    save(
        playlistId: string,
        type: DbCategoryType,
        change: XtreamPcCategoryChange
    ): Promise<boolean>;
}

/**
 * Database category type mapping (differs from API type)
 */
export type DbCategoryType = 'live' | 'movies' | 'series';

/**
 * Maps CategoryType to DbCategoryType
 */
export function mapCategoryTypeToDbType(type: CategoryType): DbCategoryType {
    switch (type) {
        case 'live':
            return 'live';
        case 'vod':
            return 'movies';
        case 'series':
            return 'series';
    }
}

/**
 * Progress callback for bulk operations
 */
export type ProgressCallback = (count: number) => void;

export interface XtreamOperationOptions {
    /** Renderer-local cancellation; never serialized across IPC. */
    signal?: AbortSignal;
    operationId?: string;
    sessionId?: string;
    onEvent?: (event: DbOperationEvent) => void;
    onPhaseChange?: (phase: string) => void;
    /**
     * `getContent` of an account's first import: the list asked for next,
     * downloaded while this one is written. The desktop's source only.
     */
    nextType?: StreamType;
    /**
     * `getContent` off the desktop database: the titles « Show French content
     * only » leaves out as well — for a favorite of one (3.38), never a list.
     */
    everyLanguage?: boolean;
}

/**
 * Abstract interface for Xtream data source.
 * Allows different implementations for Electron (DB-first) and PWA (API-only).
 */
export interface IXtreamDataSource {
    // =========================================================================
    // Playlist Operations
    // =========================================================================

    /**
     * Get playlist by ID
     */
    getPlaylist(playlistId: string): Promise<XtreamPlaylistData | null>;

    /**
     * Create a new playlist
     */
    createPlaylist(playlist: XtreamPlaylistData): Promise<void>;

    /**
     * Update playlist details
     */
    updatePlaylist(
        playlistId: string,
        updates: Partial<XtreamPlaylistData>
    ): Promise<void>;

    /**
     * Persist the panel clock a successful account-info check learned
     * (`resolveXtreamServerTimezone`) onto the stored playlist row, which
     * the Favorites / Recent catch-up resolver reads instead of the store
     * (issue #1562). Each runtime applies it atomically against the row's
     * current connection: the write lands only while the row still points
     * at `credentials`, so an edit that moved the source meanwhile keeps
     * the clock the edit flow dropped, and a row already carrying the value
     * is left untouched. Never rejects — a failed write is retried by the
     * next check.
     */
    rememberServerTimezone(
        playlistId: string,
        credentials: XtreamCredentials,
        serverTimezone: string
    ): Promise<void>;

    /**
     * Delete a playlist and all its data
     */
    deletePlaylist(playlistId: string): Promise<void>;

    // =========================================================================
    // Category Operations
    // =========================================================================

    /**
     * Check if categories exist for a playlist and type
     */
    hasCategories(playlistId: string, type: DbCategoryType): Promise<boolean>;

    /**
     * Get categories for a playlist and type
     * Returns only visible categories by default
     */
    getCategories(
        playlistId: string,
        credentials: XtreamCredentials,
        type: CategoryType,
        options?: XtreamOperationOptions
    ): Promise<XtreamCategory[] | XtreamCategoryFromDb[]>;

    /**
     * Get persisted categories without contacting the Xtream API.
     * Electron reads SQLite; the PWA gives this session's lists — the PC's
     * catalog, or the provider's answer — in `getCategories`' shape
     * (3R-DIRECT-VIDE-PORTAIL-INDISPO-F5).
     */
    getCachedCategories(
        playlistId: string,
        type: CategoryType
    ): Promise<XtreamCategory[] | XtreamCategoryFromDb[]>;

    /**
     * Get all categories including hidden (for management)
     */
    getAllCategories(
        playlistId: string,
        type: DbCategoryType
    ): Promise<XtreamCategoryFromDb[]>;

    /**
     * 3R-TEL-CATEGORIES-GERER-F5 (Hugo, 8 Dec 2026: « cache nimporte quelle
     * cate dans direct pareil pour film et serie »; 19:17, « B »): the phone
     * whose catalog comes from the PC manages the PC's own list. Only the
     * phone's data source has it; its code loads with the dialog.
     */
    pcCategoryLists?(): Promise<XtreamPcCategoryLists>;

    // =========================================================================
    // Content/Stream Operations
    // =========================================================================

    /**
     * Check if content exists for a playlist and type
     */
    hasContent(
        playlistId: string,
        type: 'live' | 'movie' | 'series'
    ): Promise<boolean>;

    /**
     * « Réessayer »: the lists of a type this session looked for and did not
     * find — on the PC, or on this phone — are looked for again. Those it has
     * stay. Only the phone's data source remembers that it found none.
     */
    forgetMissingLists?(playlistId: string): void;

    /**
     * Get content/streams for a playlist and type
     * @param onProgress - Optional callback for import progress (count)
     * @param onTotal - Optional callback for total items to import
     */
    getContent(
        playlistId: string,
        credentials: XtreamCredentials,
        type: StreamType,
        onProgress?: ProgressCallback,
        onTotal?: (total: number) => void,
        options?: XtreamOperationOptions
    ): Promise<
        | XtreamLiveStream[]
        | XtreamVodStream[]
        | XtreamSerieItem[]
        | XtreamContentItem[]
    >;

    /**
     * Get persisted content without contacting the Xtream API.
     * Electron reads SQLite; the PWA gives this session's lists, as
     * `getContent` (3R-DIRECT-VIDE-PORTAIL-INDISPO-F5).
     */
    getCachedContent(
        playlistId: string,
        type: StreamType
    ): Promise<XtreamContentItem[]>;

    /**
     * 5-FILMS-F3: reads a type's saved lists now, for the next
     * `getCachedCategories` and `getCachedContent` to give without a wait.
     * Only where a read costs one (the PC's database).
     */
    readAhead?(playlistId: string, type: StreamType): Promise<void>;

    /**
     * The pointer reaches a page's tab: whether the lists read ahead are
     * still true is asked now, its click then waits for no answer.
     */
    askAhead?(): Promise<void>;

    /** Whether the lists given on that answer are true now. */
    aheadStillTrue?(): Promise<boolean>;

    // =========================================================================
    // Search Operations
    // =========================================================================

    /**
     * Search content within a playlist. `nearly`: when nothing holds the
     * term as typed, the titles nearest to it, each marked `nearMatch` (idea
     * 115). Only the search page asks for it: a title « Me prévenir » waits
     * for has not arrived because another one looks like it.
     */
    searchContent(
        playlistId: string,
        searchTerm: string,
        types: string[],
        excludeHidden?: boolean,
        nearly?: boolean
    ): Promise<XtreamContentItem[]>;

    /**
     * The search page is open on lists already read: the phone folds their
     * titles ahead. Absent on the PC, whose database has its own index.
     */
    prepareSearch?(playlistId: string): void;

    // =========================================================================
    // Favorites Operations
    // =========================================================================

    /**
     * Get all favorites for a playlist
     */
    /** Cache-only archive reads keep membership actions independent of provider availability. */
    getFavorites(
        playlistId: string,
        hydrate?: boolean
    ): Promise<XtreamFavoriteItem[]>;

    /**
     * Add content to favorites.
     * @param backdropUrl optionally persisted to `content.backdrop_url` when
     * the row doesn't already have one. Enables the dashboard hero to surface
     * a cinematic backdrop without a separate round-trip.
     */
    addFavorite(
        contentId: XtreamCollectionRef,
        playlistId: string,
        backdropUrl?: string
    ): Promise<void>;

    /**
     * Remove content from favorites
     */
    removeFavorite(
        contentId: XtreamCollectionRef,
        playlistId: string
    ): Promise<void>;

    /**
     * Check if content is favorited
     */
    isFavorite(
        contentId: XtreamCollectionRef,
        playlistId: string
    ): Promise<boolean>;

    /**
     * 3R-TEL-ACCUEIL-NOUVEAUTES-F5: the phone's only — the newest films and
     * series its PC's Home reads, or, in the phone app without a PC, those of
     * the provider's lists (3.42), « French only » ticked (`french`) or not;
     * `null`: a plain web page, or nothing put. Never throws.
     */
    getPcRecentlyAdded?(french: boolean): Promise<AuroraRecentLists | null>;

    /**
     * 4.68: the phone app's only — the titles its last update brought, for the
     * « Nouveautés » page; `null`: anywhere else, the database has them. Never
     * throws.
     */
    getNewTitles?(
        playlistId: string,
        type: 'movie' | 'series'
    ): Promise<XtreamNewTitlesHeld | null>;

    // =========================================================================
    // Recently Viewed Operations
    // =========================================================================

    /**
     * Get recently viewed items for a playlist
     */
    getRecentItems(playlistId: string): Promise<XtreamRecentItem[]>;

    /**
     * Add item to recently viewed. See `addFavorite` for `backdropUrl`.
     */
    addRecentItem(
        contentId: XtreamCollectionRef,
        playlistId: string,
        backdropUrl?: string,
        playedContent?: XtreamPlayedContent
    ): Promise<void>;

    /**
     * Remove item from recently viewed
     */
    removeRecentItem(
        contentId: XtreamCollectionRef,
        playlistId: string
    ): Promise<void>;

    /**
     * Clear recently viewed for a playlist
     */
    clearRecentItems(playlistId: string): Promise<void>;

    // =========================================================================
    // Content Lookup
    // =========================================================================

    /**
     * Get content by xtream ID
     */
    getContentByXtreamId(
        xtreamId: number,
        playlistId: string,
        contentType?: 'live' | 'movie' | 'series',
        identity?: ContentMetadataPatch,
        /** SQLite-only local category restriction when verifying route context. */
        categoryId?: number
    ): Promise<XtreamContentItem | null>;

    /**
     * Persist what a detail view learned about an already-known content item —
     * its backdrop, and the identity (TMDB id, release year, original title)
     * that lets the dashboard repeat this view's lookup instead of rebuilding
     * a weaker one from the display title. Never changes favorites or recent
     * ordering, and never overwrites a column that already has a value.
     */
    setContentMetadataIfMissing(
        contentId: XtreamCollectionRef,
        playlistId: string,
        patch: ContentMetadataPatch
    ): Promise<void>;

    // =========================================================================
    // Playback Position Operations
    // =========================================================================

    /**
     * Save/update playback position for content
     */
    savePlaybackPosition(
        playlistId: string,
        data: PlaybackPositionData
    ): Promise<void>;

    /**
     * Loads, reading nothing, the code a position read needs where it ships
     * apart (the PWA's `pwa-playback-positions`); absent where it does not.
     * The account's space calls it at idle with the sheets' code
     * (`XtreamSheetPrefetch.warmSheetCode`): the read a hover makes
     * (H26 4-R9) then fetches no script as the card is clicked.
     */
    warmPlaybackPositions?(): Promise<unknown>;

    /**
     * Get playback position for a specific content item
     */
    getPlaybackPosition(
        playlistId: string,
        contentXtreamId: number,
        contentType: 'vod' | 'episode'
    ): Promise<PlaybackPositionData | null>;

    /**
     * Get all episode positions for a series (for highlighting watched episodes)
     */
    getSeriesPlaybackPositions(
        playlistId: string,
        seriesXtreamId: number
    ): Promise<PlaybackPositionData[]>;

    /**
     * Get recently watched items with positions (for "Continue Watching" section)
     */
    getRecentPlaybackPositions(
        playlistId: string,
        limit?: number
    ): Promise<PlaybackPositionData[]>;

    /**
     * Get all playback positions for a playlist (for grid view)
     */
    getAllPlaybackPositions(
        playlistId: string
    ): Promise<PlaybackPositionData[]>;

    /**
     * Clear playback position (mark as unwatched)
     */
    clearPlaybackPosition(
        playlistId: string,
        contentXtreamId: number,
        contentType: 'vod' | 'episode'
    ): Promise<void>;

    /**
     * Save/update many playback positions at once (season-level "mark as
     * watched"). Rejects when nothing was persisted.
     */
    savePlaybackPositionsBatch(
        playlistId: string,
        items: PlaybackPositionData[]
    ): Promise<void>;

    /**
     * Clear many playback positions at once (season-level "mark as
     * unwatched"). Rejects when nothing was cleared.
     */
    clearPlaybackPositionsBatch(
        playlistId: string,
        items: { contentXtreamId: number; contentType: 'vod' | 'episode' }[]
    ): Promise<void>;

    // =========================================================================
    // Cleanup Operations
    // =========================================================================

    /**
     * Clear any in-memory session cache for a playlist.
     * Called when the store resets for a playlist switch so stale data
     * cannot bleed into the new session (relevant for the PWA implementation).
     */
    clearSessionCache(playlistId: string): void;

    /**
     * The other copies of a film, in the lists the phone app keeps (4.34).
     * Absent on the PC, whose database answers.
     */
    findFilmSources?(
        request: FilmSourcesRequest
    ): Promise<VodSourceCandidateRow[]>;

    /**
     * C145 d1: the playlist's recently opened sheets kept on disk, the most
     * recent first, so one opened again after a restart is drawn whole at
     * once. Absent where nothing is kept across restarts (the PWA).
     */
    getKeptDetailAnswers?(
        playlistId: string
    ): Promise<KeptXtreamDetailAnswer[]>;

    /**
     * C145 d1: keeps a sheet's answer, its TMDB merge, or an opening. The page
     * keeps none: a series' answer renumbers its episodes begun (4.25).
     */
    keepDetailAnswer?(entry: XtreamDetailAnswerWrite): void;

    /**
     * Restore user data after refresh
     */
    restoreFavoriteSnapshots?(
        playlistId: string,
        restoreState: XtreamPendingRestoreState
    ): Promise<void>;

    restoreUserData(
        playlistId: string,
        restoreState: XtreamPendingRestoreState,
        options?: XtreamOperationOptions
    ): Promise<void>;
}

/** The film whose other copies « Sources » offers. */
export interface FilmSourcesRequest {
    readonly title: string;
    readonly year?: number | null;
    /** The account open. */
    readonly currentPlaylistId: string;
    /** The film open in it. */
    readonly currentContentId?: number | null;
    /** A copy to keep there whatever its name: the one he pinned. */
    readonly keepContentId?: number | null;
}

/**
 * Injection token for the data source
 */
export const XTREAM_DATA_SOURCE = new InjectionToken<IXtreamDataSource>(
    'XtreamDataSource'
);
