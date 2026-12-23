import { sql } from 'drizzle-orm';
import {
    CatalogTitleMatch,
    foldSearchIndexLetters,
    normalizeTitleKeys,
} from '@iptvnator/shared/interfaces';
import { frenchContentSql } from '../content-language-filter';
import type { AppDatabase } from '../database.types';

/**
 * Batched cross-playlist title matching for the actor page's "All portals"
 * scope. For every requested title one trigram-FTS lookup runs against
 * `content_title_fts`. Confirmation is two-tier, mirroring the renderer's
 * portal-scoped matching: the query (a canonical TMDB title) must equal
 * either the candidate's exact normalized title, or its year-stripped form
 * — in which case the stripped year tag is returned so the renderer can
 * reject year-incompatible matches.
 */

const MAX_TITLES_PER_REQUEST = 200;
const PER_TITLE_CANDIDATE_LIMIT = 24;

interface TitleMatchRow {
    title: string;
    xtream_id: number;
    type: 'movie' | 'series';
    category_row_id: number;
    category_xtream_id: number;
    playlist_id: string;
    playlist_name: string;
}

function buildFtsMatchQuery(normalizedTitle: string): string {
    const tokens = normalizedTitle
        .split(' ')
        // The trigram tokenizer cannot match tokens shorter than 3 chars
        .filter((token) => token.length >= 3)
        // As the index holds it: « cœur » → « coeur » (content-title-fold).
        .map(foldSearchIndexLetters)
        .map((token) => `"${token.replace(/"/g, '""')}"`);
    return tokens.join(' AND ');
}

export async function matchTitles(
    db: AppDatabase,
    titles: string[]
): Promise<CatalogTitleMatch[]> {
    const uniqueTitles = [
        ...new Set(
            (titles ?? []).filter(
                (title) => typeof title === 'string' && title.trim() !== ''
            )
        ),
    ].slice(0, MAX_TITLES_PER_REQUEST);

    const matches: CatalogTitleMatch[] = [];
    // "Show French content only": a title in a foreign category or with a
    // foreign tag is not in the library (Hugo, 17 Nov 2026 at 20:28: « il
    // existe qu'en allemand et non en frnacais , donc si j'ai active que
    // l'option francais ne pas dire qu'il est dedans »). Built once for the
    // whole request: each time, it asks the base which titles heard in French
    // have their French copy listed, which takes as long as one search.
    const frenchOnly = frenchContentSql(sql`c.title`, sql`cat.name`);

    for (const queryTitle of uniqueTitles) {
        // TMDB titles are canonical — a trailing year is part of the title
        const wanted = normalizeTitleKeys(queryTitle).exact;
        const matchQuery = buildFtsMatchQuery(wanted);
        if (!wanted || !matchQuery) {
            continue;
        }

        let rows: TitleMatchRow[];
        try {
            rows = (await db.all(sql`
                SELECT
                    c.title AS title,
                    c.xtream_id AS xtream_id,
                    c.type AS type,
                    c.category_id AS category_row_id,
                    cat.xtream_id AS category_xtream_id,
                    cat.playlist_id AS playlist_id,
                    p.name AS playlist_name
                FROM content_title_fts
                INNER JOIN content AS c ON c.id = content_title_fts.rowid
                INNER JOIN categories AS cat ON c.category_id = cat.id
                INNER JOIN playlists AS p ON cat.playlist_id = p.id
                WHERE content_title_fts MATCH ${matchQuery}
                AND c.type IN ('movie', 'series')
                AND cat.hidden = 0
                ${frenchOnly}
                ORDER BY rank, c.title
                LIMIT ${PER_TITLE_CANDIDATE_LIMIT}
            `)) as TitleMatchRow[];
        } catch {
            // Malformed FTS query for exotic titles — skip, don't fail the batch
            continue;
        }

        for (const row of rows) {
            const rowKeys = normalizeTitleKeys(row.title);
            const exactMatch = rowKeys.exact === wanted;
            const baseMatch =
                !exactMatch &&
                rowKeys.base !== rowKeys.exact &&
                rowKeys.base === wanted;
            if (!exactMatch && !baseMatch) {
                continue;
            }
            matches.push({
                queryTitle,
                playlistId: row.playlist_id,
                playlistName: row.playlist_name,
                categoryId: row.category_xtream_id,
                xtreamId: row.xtream_id,
                type: row.type,
                trailingYear: exactMatch ? null : rowKeys.trailingYear,
                catalogTitle: row.title,
                catalogCategoryId: row.category_row_id,
            });
        }
    }

    return matches;
}
