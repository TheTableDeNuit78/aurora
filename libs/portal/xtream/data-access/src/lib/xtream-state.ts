import {
    EpgItem,
    XtreamCategory,
    XtreamLiveStream,
    XtreamSerieItem,
    XtreamVodStream,
} from '@iptvnator/shared/interfaces';
import {
    XtreamContentItem,
    XtreamPlaylistData,
} from './data-sources/xtream-data-source.interface';

export type ContentType = 'live' | 'vod' | 'series';
export type XtreamCachedContentScope = ContentType | 'search';
export type XtreamContentLoadState = 'idle' | 'loading' | 'ready' | 'error';
export type XtreamContentLoadStateByType = Record<
    ContentType,
    XtreamContentLoadState
>;

export type PortalStatusType =
    | 'active'
    | 'inactive'
    | 'expired'
    | 'unavailable';

export type XtreamContentInitBlockReason =
    | 'cancelled'
    | 'expired'
    | 'inactive'
    | 'unavailable'
    | 'response-too-large'
    | 'error';

export interface XtreamPortalStatus {
    status: 'active' | 'inactive' | 'expired' | 'unavailable';
    message?: string;
}

/**
 * A result of the account's search. It could also be a global search row
 * until that page left the app (R3, C215 a, Hugo, 29 Nov 2026 at 20:48).
 */
export type XtreamSearchResultItem = XtreamContentItem;

export interface XtreamState {
    isLoadingCategories: boolean;
    isLoadingContent: boolean;
    isImporting: boolean;
    contentLoadStateByType: XtreamContentLoadStateByType;
    liveCategories: XtreamCategory[];
    vodCategories: XtreamCategory[];
    serialCategories: XtreamCategory[];
    liveStreams: XtreamLiveStream[];
    vodStreams: XtreamVodStream[];
    serialStreams: XtreamSerieItem[];
    page: number;
    limit: number;
    selectedCategoryId: number | null;
    searchResults: XtreamSearchResultItem[];
    selectedContentType: ContentType;
    selectedItem: unknown | null;
    importCount: number;
    itemsToImport: number;
    currentPlaylist: XtreamPlaylistData | null;
    epgItems: EpgItem[];
    hideExternalInfoDialog: boolean;
    portalStatus: PortalStatusType;
    isPendingRestoreBlocked: boolean;
    contentInitBlockReason: XtreamContentInitBlockReason | null;
    streamUrl: string;
    playlistId: string | null;
}
