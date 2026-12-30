import type { GridListItem } from '@iptvnator/portal/shared/ui';
import type {
    XtreamNewTitleShown,
    XtreamNewTitlesAccount,
    XtreamNewTitlesList,
} from '@iptvnator/services';

/** A new title as Films' grid draws it, with its account. */
export interface XtreamNewTitleCard extends GridListItem {
    readonly id: number;
    readonly playlist_id: string;
    readonly xtream_id: number;
    readonly category_id: number;
    readonly title: string;
    readonly poster_url: string;
    readonly rating: string;
    readonly type: 'movie' | 'series';
}

export interface XtreamNewTitlesShown {
    /** Mutable arrays: the grid (`app-grid-list`'s `items`) takes `GridListItem[]`. */
    readonly movies: XtreamNewTitleCard[];
    readonly series: XtreamNewTitleCard[];
    /** Each title's category by its row id: a name without a language wears its category's, as on Films. */
    readonly categoryNames: ReadonlyMap<string, string> | null;
}

interface XtreamNewTitleSourceRow {
    id: number;
    category_id: number;
    title: string;
    rating: string;
    poster_url: string;
    xtream_id: number;
}

/** What the page reads of the database (`DatabaseService`). */
export interface XtreamNewTitlesSource {
    /** In the order asked: null for a title that is gone. */
    getContentByXtreamIds(
        xtreamIds: readonly number[],
        playlistId: string,
        contentType: 'live' | 'movie' | 'series'
    ): Promise<readonly (XtreamNewTitleSourceRow | null)[]>;
    getXtreamCategories(
        playlistId: string,
        type: 'live' | 'movies' | 'series'
    ): Promise<readonly { id: number; name: string }[]>;
}

/**
 * 3R-NOUVEAUTES-ECRAN: the list's titles, read from the database in its
 * order (the provider's newest first), each account after the other. A title
 * the provider took away since is left out; one whose read fails too, only
 * that one (`DatabaseService.getContentByXtreamIds`). One request per kind,
 * asked with the language rule: never one per title. The categories are read
 * only for an account with titles.
 */
export async function loadXtreamNewTitles(
    db: XtreamNewTitlesSource,
    list: XtreamNewTitlesList | null,
    language?: (
        playlistId: string,
        titles: XtreamNewTitlesAccount
    ) => Promise<XtreamNewTitleShown | null>
): Promise<XtreamNewTitlesShown> {
    const movies: XtreamNewTitleCard[] = [];
    const series: XtreamNewTitleCard[] = [];
    const categoryNames = new Map<string, string>();
    for (const account of list?.accounts ?? []) {
        const read = (ids: readonly number[], type: 'movie' | 'series') =>
            db
                .getContentByXtreamIds(ids, account.playlistId, type)
                .catch(() => []);
        // « Français seul » on: only what Films shows, as the message counted
        // (C372); off, every title. The list itself keeps them all.
        const [shown, movieRows, seriesRows] = await Promise.all([
            language
                ? language(account.playlistId, account).catch(() => null)
                : null,
            read(account.movies, 'movie'),
            read(account.series, 'series'),
        ]);
        const cards = (
            rows: readonly (XtreamNewTitleSourceRow | null)[],
            type: 'movie' | 'series'
        ) =>
            rows
                .filter((row) => row !== null)
                .filter((row) => shown?.(type, row) ?? true)
                .map((row): XtreamNewTitleCard => ({
                    id: row.id,
                    playlist_id: account.playlistId,
                    xtream_id: row.xtream_id,
                    category_id: row.category_id,
                    title: row.title,
                    poster_url: row.poster_url,
                    rating: row.rating,
                    type,
                }));
        const accountMovies = cards(movieRows, 'movie');
        const accountSeries = cards(seriesRows, 'series');
        movies.push(...accountMovies);
        series.push(...accountSeries);
        const kinds: Array<'movies' | 'series'> = [];
        if (accountMovies.length > 0) kinds.push('movies');
        if (accountSeries.length > 0) kinds.push('series');
        const named = await Promise.all(
            kinds.map((kind) =>
                db.getXtreamCategories(account.playlistId, kind).catch(() => [])
            )
        );
        for (const categories of named)
            for (const category of categories)
                categoryNames.set(String(category.id), category.name);
    }
    return {
        movies,
        series,
        categoryNames: categoryNames.size > 0 ? categoryNames : null,
    };
}
