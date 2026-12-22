import type { XtreamFavoriteSnapshot } from './xtream-favorite.interface';
import type { FirebaseBackupFileConnection } from './firebase-backup-file.interface';
import { PlaybackPositionData } from './playback-position.interface';
import { M3uRecentlyViewedItem } from './playlist-recently-viewed.interface';
import type { Settings } from './settings.interface';
import { StalkerPortalItem } from './stalker-portal-item.interface';

export const PLAYLIST_BACKUP_KIND = 'iptvnator-playlist-backup';
export const PLAYLIST_BACKUP_VERSION = 1;

export type PlaylistBackupPortalType = 'm3u' | 'xtream' | 'stalker';
export type M3uBackupSourceKind = 'url' | 'file' | 'text';
export type XtreamBackupContentType = 'live' | 'movie' | 'series';
export type XtreamBackupCategoryType = 'live' | 'movies' | 'series';

export interface PlaylistBackupSettings {
    /**
     * The EPG addresses (`Settings.epgUrl`): merged with this PC's on
     * restore, never replaced. Always written, even empty, so every version
     * reads the file.
     */
    epgUrls: string[];
    /**
     * 3R-SAUVEGARDE-FICHIER-TOUT: every other setting, as the settings store
     * saves it — the TMDB key included (`tmdb.apiKey`). Absent in archives
     * written before it, which restore the EPG addresses only. Restore keeps
     * this PC's value for an unknown setting, a value of another type, an
     * empty TMDB key, and a path this PC lacks.
     */
    values?: Partial<Settings>;
}

export interface PlaylistBackupBaseEntry {
    portalType: PlaylistBackupPortalType;
    exportedId: string;
    title: string;
    autoRefresh: boolean;
    position?: number;
}

export interface M3uPlaylistBackupEntry extends PlaylistBackupBaseEntry {
    portalType: 'm3u';
    autoImportEpg?: boolean;
    /** Enabled sources may have unknown origin in legacy playlists. */
    epgUrls?: string[];
    /** Absent in legacy archives; retain local overrides when merging those. */
    manualEpgUrls?: string[];
    disabledEpgUrls?: string[];
    source: {
        kind: M3uBackupSourceKind;
        rawM3u: string;
        url?: string;
        userAgent?: string;
        referrer?: string;
        origin?: string;
        filePathHint?: string;
    };
    userState: {
        favorites: string[];
        recentlyViewed: M3uRecentlyViewedItem[];
        hiddenGroupTitles: string[];
    };
}

export interface XtreamBackupHiddenCategory {
    categoryType: XtreamBackupCategoryType;
    xtreamId: number;
}

export interface XtreamBackupFavoriteItem {
    contentType: XtreamBackupContentType;
    xtreamId: number;
    addedAt?: string;
    position?: number | null;
    snapshot?: XtreamFavoriteSnapshot;
}

export interface XtreamBackupRecentlyViewedItem {
    contentType: XtreamBackupContentType;
    xtreamId: number;
    viewedAt: string;
    /**
     * Artwork the browser build saved with this view, shown ahead of the
     * title snapshot's. Optional; the desktop build neither writes nor
     * reads it.
     */
    backdropUrl?: string;
    /** Browser view metadata, independent of a retained favorite with the same provider key. */
    collectionItem?: XtreamBackupCollectionItem;
}

/**
 * A per-movie preferred source, carried under the playlist it points AT.
 *
 * `matchKey` identifies the film, not the portal, so it survives the restore
 * untouched — only the playlist id has to be remapped to the imported copy.
 */
export interface XtreamBackupSourcePin {
    matchKey: string;
    contentId: number;
    updatedAt?: string;
}

/**
 * A favorite or recently viewed title as the browser build last displayed it,
 * so the restored lists show titles and artwork before the provider catalog
 * is fetched again. Every other field is the item exactly as it was stored.
 */
export interface XtreamBackupCollectionItem {
    type: XtreamBackupContentType;
    xtream_id: number;
    [field: string]: unknown;
}

export interface XtreamBackupUserState {
    hiddenCategories: XtreamBackupHiddenCategory[];
    favorites: XtreamBackupFavoriteItem[];
    recentlyViewed: XtreamBackupRecentlyViewedItem[];
    playbackPositions: PlaybackPositionData[];
    /** Optional: absent in archives written before multi-source existed. */
    sourcePins?: XtreamBackupSourcePin[];
    /**
     * Optional and written only by the browser build, which keeps no catalog
     * between sessions. A cache, not user state: restore merges it into the
     * playlist's snapshots, and the desktop build ignores it.
     */
    collectionItems?: XtreamBackupCollectionItem[];
}

export interface XtreamPlaylistBackupEntry extends PlaylistBackupBaseEntry {
    portalType: 'xtream';
    xtreamContentTypes?: import('./xtream-content-selection').XtreamContentType[];
    connection: {
        serverUrl: string;
        username: string;
        password?: string;
        /** C96-2 B; absent in archives written before backup addresses. */
        backupServerUrls?: string[];
    };
    userState: XtreamBackupUserState;
}

export interface StalkerPlaylistBackupEntry extends PlaylistBackupBaseEntry {
    portalType: 'stalker';
    connection: {
        portalUrl: string;
        macAddress: string;
        isFullStalkerPortal?: boolean;
        username?: string;
        password?: string;
        userAgent?: string;
        referrer?: string;
        origin?: string;
        stalkerSerialNumber?: string;
        stalkerDeviceId1?: string;
        stalkerDeviceId2?: string;
        stalkerSignature1?: string;
        stalkerSignature2?: string;
    };
    userState: {
        favorites: StalkerPortalItem[];
        recentlyViewed: StalkerPortalItem[];
        /** Absent in historical archives: preserve existing local activity on restore. */
        playbackPositions?: PlaybackPositionData[];
    };
}

export type PlaylistBackupEntry =
    | M3uPlaylistBackupEntry
    | XtreamPlaylistBackupEntry
    | StalkerPlaylistBackupEntry;

export interface PlaylistBackupManifestV1 {
    kind: typeof PLAYLIST_BACKUP_KIND;
    version: typeof PLAYLIST_BACKUP_VERSION;
    exportedAt: string;
    includeSecrets: boolean;
    settings?: PlaylistBackupSettings;
    /**
     * The Firebase backup connection (3R-SAUVEGARDE-FICHIER-FIREBASE, C384 b):
     * the session and the backup key in clear, written by Electron when this
     * PC is connected; a restore gives it to Electron, which connects a PC
     * not connected yet and checks it whole (any JSON may come here).
     */
    firebase?: FirebaseBackupFileConnection;
    playlists: PlaylistBackupEntry[];
}
