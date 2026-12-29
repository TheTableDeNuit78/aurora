import type {
    PortalSeriesBadge,
    PortalWatchState,
} from '@iptvnator/portal/shared/util';

/** What a card of the grid reads of its title, or a tile of its channel. */
export interface GridListItem {
    id?: number | string;
    is_series?: number | string | boolean;
    xtream_id?: number | string;
    series_id?: number | string;
    stream_id?: number | string;
    category_id?: number | string;
    poster_url?: string;
    /** No poster TMDB gives its name alone: it may be another film's. */
    ownPosterOnly?: boolean;
    cover?: string;
    stream_icon?: string;
    title?: string;
    o_name?: string;
    name?: string;
    rating?: string | number;
    rating_imdb?: string | number;
    progress?: number;
    watchState?: PortalWatchState;
    seriesBadge?: PortalSeriesBadge | null;
    /** « 4K dispo », with the quality tags: his provider has better than his file. */
    offeredQuality?: string | null;
    tv_archive?: number | string | null;
    tv_archive_duration?: number | string | null;
    [key: string]: unknown;
}
