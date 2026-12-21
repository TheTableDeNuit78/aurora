import { sql } from 'drizzle-orm';
import type { AppDatabase } from '../database.types';
import { frenchContentSql } from '../content-language-filter';
import { enabledXtreamCatalogCondition } from './xtream-content-selection';

/**
 * Where the provider's sheet of one shown film is read: its account and the
 * film's number there. For the main process only — never sent to a window.
 */
export interface TmdbCardSheetSource {
    readonly serverUrl: string;
    readonly username: string;
    readonly password: string;
    /** The account's own user agent, as its catalog requests send it. */
    readonly userAgent: string | null;
    readonly xtreamId: number;
}

/**
 * C204 c: the account and the number of one row of a film the French-names
 * pass asks about — a row it shows, as the pass's own reading
 * (`providerPostersOf`): an enabled catalog, a category not hidden by hand,
 * « Seulement le français » as Films reads it —, so the sheet asked is one
 * the app shows. The most recently added copy first, then the account and
 * the number: one row, the same at each asking. An account without its
 * address, user or password is passed over; no row, null.
 */
export async function getTmdbCardSheetSource(
    db: AppDatabase,
    title: string
): Promise<TmdbCardSheetSource | null> {
    if (typeof title !== 'string' || title === '') return null;
    const rows = (await db.all(sql`
        SELECT c.xtream_id AS xtreamId, p.serverUrl AS serverUrl,
               p.username AS username, p.password AS password,
               p.userAgent AS userAgent
        FROM content AS c
        INNER JOIN categories AS cat ON c.category_id = cat.id
        INNER JOIN playlists AS p ON p.id = cat.playlist_id
        WHERE c.title = ${title}
          AND +c.type = 'movie'
          AND ${enabledXtreamCatalogCondition(sql`cat.playlist_id`, sql`c.type`)}
          AND cat.hidden = 0
          ${frenchContentSql(sql`c.title`, sql`cat.name`)}
          AND p.type = 'xtream'
          AND TRIM(COALESCE(p.serverUrl, '')) <> ''
          AND TRIM(COALESCE(p.username, '')) <> ''
          AND TRIM(COALESCE(p.password, '')) <> ''
        ORDER BY c.added DESC, cat.playlist_id, c.xtream_id
        LIMIT 1
    `)) as {
        xtreamId: number;
        serverUrl: string;
        username: string;
        password: string;
        userAgent: string | null;
    }[];
    const row = rows[0];
    if (!row) return null;
    return {
        serverUrl: row.serverUrl,
        username: row.username,
        password: row.password,
        userAgent: row.userAgent?.trim() || null,
        xtreamId: row.xtreamId,
    };
}
