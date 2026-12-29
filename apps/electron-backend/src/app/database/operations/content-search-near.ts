import { sql, type SQL } from 'drizzle-orm';
import {
    keepNearest,
    nearestTitles,
    nearTitleRounds,
    type NearTitleRound,
    type NearTitleScore,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { isOneOf } from './content-search-held-titles';
import { providerTitlesNear } from './tmdb-card-titles.operations';

/** What the rule reads of a row. */
interface TitledRow {
    readonly id: number;
    readonly title: string | null;
}

const matchQueryOf = ({ pieces }: NearTitleRound): string =>
    pieces
        .map((group) => `(${group.map((piece) => `"${piece}"`).join(' OR ')})`)
        .join(' AND ');

const titlesWhere = async (db: AppDatabase, condition: SQL) =>
    (await db.all(
        sql`SELECT id, title FROM content WHERE ${condition}`
    )) as TitledRow[];

/**
 * Idea 115: the titles nearest to a term nothing holds as typed, the nearest
 * first, each marked `nearMatch`. The title index gives the few that may be
 * the one typed, their typos are counted, and `selectRows` reads those left
 * under the search's own filters (account, types, hidden, French). A name
 * TMDB gives in French counts as the provider's.
 *
 * Empty without that index: a search that found nothing, as before.
 */
export async function readNearTitles<TRow extends TitledRow>(
    db: AppDatabase,
    searchTerm: string,
    selectRows: (condition: SQL, limit: number) => Promise<TRow[]>
): Promise<(TRow & { nearMatch: true })[]> {
    try {
        for (const round of nearTitleRounds(searchTerm)) {
            const scores = new Map<number, NearTitleScore>();
            const named = await providerTitlesNear(round);
            // Their ids first: asked by title or by id at once, SQLite would
            // read the whole account.
            for (const { id, title } of await titlesWhere(
                db,
                sql`title IN (SELECT value FROM json_each(${JSON.stringify([...named.keys()])}))`
            )) {
                keepNearest(scores, id, named.get(title ?? ''));
            }
            for (const { id, title } of await titlesWhere(
                db,
                sql`id IN (SELECT rowid FROM content_title_fts WHERE content_title_fts MATCH ${matchQueryOf(round)})`
            )) {
                keepNearest(scores, id, title ? round.scoreOf(title) : null);
            }
            if (scores.size === 0) continue;
            const rows = nearestTitles(
                await selectRows(isOneOf([...scores.keys()]), scores.size),
                ({ id }) => scores.get(id)
            );
            if (rows.length > 0) {
                return rows.map((row) => ({
                    ...row,
                    nearMatch: true as const,
                }));
            }
        }
    } catch {
        // An index it cannot read: nothing is near.
    }
    return [];
}
