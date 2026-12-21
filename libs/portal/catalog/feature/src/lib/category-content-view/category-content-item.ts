/**
 * A card of the catalog page, whatever the provider: the ids each one names
 * its item by, and the rest as it came. Its own file so the page stays under
 * ESLint's 400 lines (C75 A added the card menu's « Télécharger »).
 */
export interface CategoryContentItem {
    id?: number | string;
    is_series?: number | string | boolean;
    movie_id?: number | string;
    xtream_id?: number | string;
    series_id?: number | string;
    stream_id?: number | string;
    category_id?: number | string;
    [key: string]: unknown;
}
