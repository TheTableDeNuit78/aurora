import { sql, type SQL } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';

const TABLES = [
    schema.epgChannels,
    schema.epgPrograms,
    schema.epgChannelSources,
];

/**
 * The addresses of the guides this PC keeps something of: a channel, a
 * programme, or a channel's name in a guide. Each one once.
 */
export async function getStoredEpgSourceUrls(
    db: AppDatabase
): Promise<string[]> {
    const urls = new Set<string>();
    for (const table of TABLES) {
        const rows = (await db.all(eachSourceOnce(table))) as {
            url: string;
        }[];
        for (const { url } of rows) urls.add(url);
    }
    return [...urls];
}

/**
 * From one address to the next one, through the index on it. Asked with a
 * DISTINCT, SQLite read that index whole, an entry per programme, for the two
 * or three addresses it holds: at each start, in the process that holds the
 * whole app (5-SOURCES-DU-GUIDE-TOUTES-LES-EMISSIONS-F4). A row without an
 * address has no guide to name: `min` leaves it out.
 */
function eachSourceOnce(table: (typeof TABLES)[number]): SQL {
    return sql`
        WITH RECURSIVE kept(url) AS (
            SELECT min(${table.sourceUrl}) FROM ${table}
            UNION ALL
            SELECT (
                SELECT min(${table.sourceUrl})
                FROM ${table}
                WHERE ${table.sourceUrl} > kept.url
            )
            FROM kept
            WHERE kept.url IS NOT NULL
        )
        SELECT url FROM kept WHERE url IS NOT NULL
    `;
}
