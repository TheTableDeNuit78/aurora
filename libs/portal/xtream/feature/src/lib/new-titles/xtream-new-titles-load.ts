import type { GridListItem } from '@iptvnator/portal/shared/ui';
import type { IXtreamDataSource } from '@iptvnator/portal/xtream/data-access';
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
    /** The series' own, where one number names a category of each kind. */
    readonly seriesCategoryNames?: ReadonlyMap<string, string> | null;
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

const cardOf = (
    row: Omit<XtreamNewTitleSourceRow, 'category_id'> & {
        readonly category_id: number | string;
    },
    playlistId: string,
    type: 'movie' | 'series'
): XtreamNewTitleCard => ({
    id: row.id,
    playlist_id: playlistId,
    xtream_id: row.xtream_id,
    category_id: Number(row.category_id),
    title: row.title,
    poster_url: row.poster_url,
    rating: row.rating,
    type,
});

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
                .map((row) => cardOf(row, account.playlistId, type));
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

/**
 * 4.68: the phone app has no database. Its data source holds the titles of the
 * last update, in their order and under his box already (`getNewTitles`); a
 * kind the list does not name is an older update's.
 */
export async function loadPhoneNewTitles(
    source: Pick<IXtreamDataSource, 'getNewTitles'> | null,
    list: XtreamNewTitlesList | null
): Promise<XtreamNewTitlesShown> {
    const read = async (type: 'movie' | 'series') => {
        const cards: XtreamNewTitleCard[] = [];
        const names = new Map<string, string>();
        for (const { playlistId, movies, series } of list?.accounts ?? []) {
            if ((type === 'movie' ? movies : series).length === 0) continue;
            const held = await source?.getNewTitles?.(playlistId, type);
            for (const row of held?.rows ?? [])
                cards.push(cardOf(row, playlistId, type));
            for (const category of held?.categories ?? [])
                names.set(String(category.category_id), category.category_name);
        }
        return { cards, names };
    };
    const [movies, series] = await Promise.all([read('movie'), read('series')]);
    return {
        movies: movies.cards,
        series: series.cards,
        categoryNames: movies.names,
        seriesCategoryNames: series.names,
    };
}
