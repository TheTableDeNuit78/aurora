import type { XtreamSearchResultItem } from '@iptvnator/portal/xtream/data-access';

/**
 * A card the account's search adds next to its catalog's results (C200): a
 * downloaded file or series, a favorite, a history row. It opens itself.
 */
export interface SearchExtraCard {
    id: string;
    playlist_id: string;
    playlist_name: string;
    title: string;
    poster_url?: string;
    /** `live`: a favorite channel in the account's search groups (C200). */
    type: 'movie' | 'series' | 'live';
    open(): void;
}

/** A card of the account's search: a catalog result, or one of its groups'. */
export type SearchCard = XtreamSearchResultItem | SearchExtraCard;
