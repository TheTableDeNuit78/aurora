/**
 * One confident cross-playlist title match returned by the Electron DB
 * worker (`DB_MATCH_TITLES`). Used by the actor page's "All portals"
 * scope: matching runs over the trigram FTS index of the `content` table
 * (Xtream playlists only — Stalker content is never imported).
 */
export interface CatalogTitleMatch {
    /** The title from the request this row matched (verbatim) */
    queryTitle: string;
    playlistId: string;
    playlistName: string;
    /** Xtream category id (route param for detail navigation) */
    categoryId: number;
    xtreamId: number;
    type: 'movie' | 'series';
    /**
     * Release-year tag stripped from the matched catalog title when the
     * match happened on the year-stripped tier ("The Matrix 1999" matching
     * the query "The Matrix"), null for exact-title matches. Consumers
     * with a known query year must reject incompatible years — this keeps
     * "Blade Runner" from claiming a catalog "Blade Runner 2049".
     */
    trailingYear: number | null;
    /**
     * The matched catalog row's own title, as the provider wrote it
     * ("FR - Claws (2017) (US)"), so a card that opens it can be written as
     * every other card of that title is: its language framed, its year kept
     * (window 5, 22 Nov 2026 — the home page's TMDB rails wrote the TMDB
     * name, « Claws », without either).
     */
    catalogTitle?: string;
    /**
     * The matched catalog row's category, by its row id (what a title's
     * `category_id` holds) — not the provider's id in `categoryId` —, for the
     * language a category names when the title tells none (D1202).
     */
    catalogCategoryId?: number;
    /**
     * That category's name: « VOD - FRENCH 4K » says of a film what its own
     * title often does not.
     */
    catalogCategoryName?: string;
}
