import type Database from 'better-sqlite3';
import { HEARD_FRENCH_TABLE } from '@iptvnator/shared/database';
import {
    CARD_TITLE_LOOKUP_PREFIX,
    type TmdbIdOfTitle,
} from '@iptvnator/shared/interfaces';

/** The first key after every « cardTitle:… » one (« cardTitle; »). */
const KEYS_END = `${CARD_TITLE_LOOKUP_PREFIX.slice(0, -1)};`;

/** Names read at once: the worker answers the screens between two pages. */
const PAGE = 2000;

/**
 * TMDB's number of each provider's name, as the cards' search kept it
 * (`tmdb_metadata`, whatever its language): 44,647 on Hugo's base, 250 ms in
 * one read. None while no title is heard in French.
 */
export async function tmdbNumbersOfTitles(
    sqlite: Database.Database,
    page = PAGE
): Promise<TmdbIdOfTitle> {
    const numbers = new Map<string, number>();
    const anyHeard = sqlite
        .prepare(`SELECT 1 FROM ${HEARD_FRENCH_TABLE} WHERE f = 1 LIMIT 1`)
        .get();
    const read = sqlite.prepare(
        'SELECT lookup_key AS key, tmdb_id AS id FROM tmdb_metadata ' +
            'WHERE media_type = ? AND lookup_key > ? AND lookup_key < ? ' +
            'ORDER BY lookup_key LIMIT ?'
    );
    for (const type of anyHeard ? (['movie', 'series'] as const) : []) {
        const media = type === 'movie' ? 'movie' : 'tv';
        let after: string | undefined = CARD_TITLE_LOOKUP_PREFIX;
        while (after !== undefined) {
            const rows = read.all(media, after, KEYS_END, page) as {
                key: string;
                id: number | null;
            }[];
            for (const { key, id } of rows) {
                const title = key.slice(CARD_TITLE_LOOKUP_PREFIX.length);
                if (id) numbers.set(`${type}:${title}`, id);
            }
            after = rows.length < page ? undefined : rows.at(-1)?.key;
            await new Promise<void>((resolve) => setImmediate(resolve));
        }
    }
    return (type, title) => numbers.get(`${type}:${title}`);
}
