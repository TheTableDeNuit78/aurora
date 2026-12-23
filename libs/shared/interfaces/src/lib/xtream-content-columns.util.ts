/**
 * 5-TRAJET-DES-LISTES-F3 (Hugo, 20 Dec 2026: « tres bien reduire tout le temps
 * en ms de chaque truc de l'app »): a whole list of Films, Séries or Direct on
 * its way from the database worker to the page, as one text.
 *
 * Row by row, every object was copied three times — worker to main process,
 * main process to preload, preload to page — and the page was held meanwhile.
 * A text crosses as it is. By columns, each field's name is written once, and
 * the page builds its rows in one go: 9,484 films, 63 → 18 ms from the request
 * to the list, the page held 39 → 7 ms (22 Dec 2026).
 */

/** `selectContentFields`'s names, in its order. */
export const XTREAM_CONTENT_COLUMNS = [
    'id',
    'category_id',
    'title',
    'rating',
    'added',
    'poster_url',
    'epg_channel_id',
    'tv_archive',
    'tv_archive_duration',
    'direct_source',
    'xtream_id',
    'type',
] as const;

export type XtreamContentColumn = (typeof XTREAM_CONTENT_COLUMNS)[number];

/** How a page asks `dbGetContent` for its list: this text, not the rows. */
export const XTREAM_CONTENT_AS_COLUMNS = 'columns';

/** The rows as one text: a JSON array of columns, in the order above. */
export function xtreamContentToColumns(
    rows: readonly Readonly<Record<XtreamContentColumn, unknown>>[]
): string {
    return JSON.stringify(
        XTREAM_CONTENT_COLUMNS.map((name) => rows.map((row) => row[name]))
    );
}

/**
 * The same rows again. One literal builds them all: every row has the same
 * shape, its fields in the order the database gave them.
 */
export function xtreamContentFromColumns<T>(text: string): T[] {
    const columns = JSON.parse(text) as unknown[][];
    if (columns.length !== XTREAM_CONTENT_COLUMNS.length) {
        throw new Error('Unexpected columns in a content list');
    }
    const [
        id,
        category,
        title,
        rating,
        added,
        poster,
        epgChannel,
        archive,
        archiveDuration,
        directSource,
        xtreamId,
        type,
    ] = columns;
    return id.map(
        (value, row) =>
            ({
                id: value,
                category_id: category[row],
                title: title[row],
                rating: rating[row],
                added: added[row],
                poster_url: poster[row],
                epg_channel_id: epgChannel[row],
                tv_archive: archive[row],
                tv_archive_duration: archiveDuration[row],
                direct_source: directSource[row],
                xtream_id: xtreamId[row],
                type: type[row],
            }) as unknown as T
    );
}
