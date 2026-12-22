import { XtreamContentItem } from './data-sources/xtream-data-source.interface';

export type ContentType = 'live' | 'vod' | 'series';
export type XtreamCachedContentScope = ContentType | 'search';
export type XtreamContentLoadState = 'idle' | 'loading' | 'ready' | 'error';
export type XtreamContentLoadStateByType = Record<
    ContentType,
    XtreamContentLoadState
>;

export type PortalStatusType =
    'active' | 'inactive' | 'expired' | 'unavailable';

export type XtreamContentInitBlockReason =
    | 'cancelled'
    | 'expired'
    | 'inactive'
    | 'unavailable'
    | 'response-too-large'
    | 'error';

/**
 * A result of the account's search. It could also be a global search row
 * until that page left the app (R3, C215 a, Hugo, 29 Nov 2026 at 20:48).
 */
export type XtreamSearchResultItem = XtreamContentItem;
