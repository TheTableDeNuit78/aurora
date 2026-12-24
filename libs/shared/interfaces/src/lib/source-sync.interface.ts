export const SOURCE_SYNC_CAPABILITY = 'sources-v1';

export interface SourceDefinition {
    id: string;
    title: string;
    kind: 'm3u-url' | 'm3u-text' | 'xtream' | 'stalker';
    url?: string;
    serverUrl?: string;
    portalUrl?: string;
    username?: string;
    password?: string;
    macAddress?: string;
    userAgent?: string;
    referrer?: string;
    origin?: string;
    isFullStalkerPortal?: boolean;
    stalkerSerialNumber?: string;
    stalkerDeviceId1?: string;
    stalkerDeviceId2?: string;
    stalkerSignature1?: string;
    stalkerSignature2?: string;
    rawM3u?: string;
}

export interface SourceInventoryEntry {
    source: SourceDefinition;
    revision: string;
}

export interface SourceInventory {
    entries: SourceInventoryEntry[];
}

/** Persisted selection contains no access token. */
export interface SourceServerConnection {
    apiUrl: string;
    instanceId: string;
}

export interface SavedSourceServerConnection extends SourceServerConnection {
    hasToken: boolean;
}

/** A TMDB key as a user may have typed it: what may be sent on as one. */
export function isTmdbApiKey(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        value.length > 0 &&
        value.length <= 2048 &&
        !/[^!-~]/.test(value)
    );
}

/** Narrow IPC surface; paths and arbitrary headers are never caller-supplied. */
export interface SourceServerRequest {
    operation:
        | 'instance'
        | 'list'
        | 'get'
        | 'create'
        | 'update'
        | 'delete'
        | 'clear'
        | 'activity-context'
        | 'activity-list'
        | 'activity-read'
        | 'activity-apply'
        | 'history-read'
        | 'history-apply'
        | 'favorites-context'
        | 'favorites-list'
        | 'favorites-read'
        | 'favorites-apply'
        // C277 b1: « Retirer de ton accueil », shared with the PC (`cursor`: the revision).
        | 'home-hidden-read'
        | 'home-hidden-apply'
        // Idea 122: his lists of titles, shared with the PC (`cursor`: the revision).
        | 'title-lists-read'
        | 'title-lists-apply'
        // T3, step 5: what the phone reads now, for the PC's downloads.
        | 'playing-report'
        // Idea 174: the film the PC plays, for the phone's Home.
        | 'playing-read'
        // Idea 174, the other way: the PC heard (`id`: this phone's name),
        // then given the film this phone plays.
        | 'film-wait'
        | 'film-give'
        // C647 B: a film cut on the phone, for the PC to keep.
        | 'cut-report'
        // C249 b: the TV from the phone (asked, its answer, its state).
        | 'tv-request'
        | 'tv-answer'
        | 'tv-status';
    favorite?: {
        address: import('./favorites-sync/favorites-sync.contract').FavoriteAddress;
        operation?: import('./favorites-sync/favorites-sync.contract').FavoriteOperation;
    };
    history?: {
        scope: import('./history-sync/history.contract').HistoryScope;
        operation: import('./history-sync/history.contract').HistoryOperation;
    };
    cursor?: string;
    homeHidden?: import('./aurora-home-hidden-sync').AuroraHomeHiddenRequest;
    titleLists?: import('./aurora-title-lists-sync').AuroraTitleListsRequest;
    playing?: import('./aurora-playing').AuroraPlayingReport;
    film?: import('./aurora-playing-film').AuroraPhoneFilmGiven;
    cut?: import('./playback-cut').PlaybackCut;
    tv?: import('./aurora-tv').AuroraTvRequest;
    activity?: {
        address: import('./activity-sync/activity-sync.contract').ActivityAddress;
        operation?: import('./activity-sync/activity-sync.contract').ActivityOperation;
    };
    id?: string;
    source?: SourceDefinition;
    revision?: string;
}

export interface SourceServerResponse {
    status: number;
    etag?: string;
    body?: unknown;
}
