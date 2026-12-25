import { sql } from 'drizzle-orm';
import {
    CatalogTitleMatch,
    foldSearchIndexLetters,
    normalizeTitleKeys,
} from '@iptvnator/shared/interfaces';
import { frenchContentSql } from '../content-language-filter';
import type { AppDatabase } from '../database.types';
import type * as schema from '@iptvnator/shared/database/schema';

/**
 * Batched cross-playlist title matching for the actor page's "All portals"
 * scope. For every requested title one trigram-FTS lookup runs against
 * `content_title_fts`, by one statement prepared for the whole request
 * (5-TITRES-TMDB-UN-PAR-UN-F1). Confirmation is two-tier, mirroring the
 * renderer's portal-scoped matching: the query (a canonical TMDB title)
 * must equal either the candidate's exact normalized title, or its
 * year-stripped form — in which case the stripped year tag is returned so
 * the renderer can reject year-incompatible matches.
 */

const MAX_TITLES_PER_REQUEST = 200;
/**
 * Twice what the commonest name finds among 150 000 titles (2,564, 24 Dec
 * 2026): it only holds back a common word in a base of millions. At 24, real
 * copies of a name stayed behind titles that merely hold its words.
 */
const PER_TITLE_CANDIDATE_LIMIT = 5000;

/**
 * A word in pieces of three letters, end to end, the last one overlapping:
 * « matrix » gives « mat » and « rix ». The index holds every three letters
 * in a row: asked whole, the word reads four of its lists and lines them up;
 * its pieces read two. They let a few more titles through, which the
 * comparison of the normalized titles turns away.
 */
function threeLetterPieces(word: string): string[] {
    const letters = [...word];
    const pieces: string[] = [];
    for (let end = 3; end <= letters.length; end += 3) {
        pieces.push(letters.slice(end - 3, end).join(''));
    }
    if (letters.length % 3 !== 0) {
        pieces.push(letters.slice(-3).join(''));
    }
    return pieces;
}

function buildFtsMatchQuery(normalizedTitle: string): string {
    const pieces = normalizedTitle
        .split(' ')
        // The trigram tokenizer cannot match tokens shorter than 3 chars
        .filter((token) => token.length >= 3)
        // As the index holds it: « cœur » → « coeur » (content-title-fold).
        .flatMap((token) => threeLetterPieces(foldSearchIndexLetters(token)))
        .map((piece) => `"${piece.replace(/"/g, '""')}"`);
    return [...new Set(pieces)].join(' AND ');
}

/**
 * The lookup of one title, prepared once for all those of a request. Shortest
 * catalog titles first: a match is the wanted title and its labels, nothing
 * more, so it comes before the longer titles that hold the same words, and
 * SQLite has no relevance to work out for each of them, as `rank` asks.
 */
function prepareTitleLookup(db: AppDatabase) {
    // "Show French content only": a title in a foreign category or with a
    // foreign tag is not in the library (Hugo, 17 Nov 2026 at 20:28: « il
    // existe qu'en allemand et non en frnacais , donc si j'ai active que
    // l'option francais ne pas dire qu'il est dedans »). Built once for the
    // whole request, not for each title.
    const frenchOnly = frenchContentSql(sql`c.title`, sql`cat.name`);
    // The tables are joined by hand, as drizzle knows no FTS table: named as
    // `content`, since it types nothing that follows a FROM of raw SQL.
    return db
        .select({
            title: sql<string>`c.title`,
            xtreamId: sql<number>`c.xtream_id`,
            type: sql<'movie' | 'series'>`c.type`,
            categoryRowId: sql<number>`c.category_id`,
            categoryXtreamId: sql<number>`cat.xtream_id`,
            categoryName: sql<string>`cat.name`,
            playlistId: sql<string>`cat.playlist_id`,
            playlistName: sql<string>`p.name`,
        })
        .from(
            sql`content_title_fts
                INNER JOIN content AS c ON c.id = content_title_fts.rowid
                INNER JOIN categories AS cat ON c.category_id = cat.id
                INNER JOIN playlists AS p ON cat.playlist_id = p.id` as unknown as typeof schema.content
        )
        .where(
            sql`content_title_fts MATCH ${sql.placeholder('words')}
                AND c.type IN ('movie', 'series')
                AND cat.hidden = 0
                ${frenchOnly}`
        )
        .orderBy(sql`LENGTH(c.title)`, sql`c.title`)
        .limit(PER_TITLE_CANDIDATE_LIMIT)
        .prepare();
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

    const wantedTitles = uniqueTitles
        .map((queryTitle) => {
            // TMDB titles are canonical — a trailing year is part of the title
            const wanted = normalizeTitleKeys(queryTitle).exact;
            return { queryTitle, wanted, words: buildFtsMatchQuery(wanted) };
        })
        .filter(({ wanted, words }) => wanted && words);
    const matches: CatalogTitleMatch[] = [];
    if (wantedTitles.length === 0) {
        return matches;
    }

    const lookup = prepareTitleLookup(db);
    for (const { queryTitle, wanted, words } of wantedTitles) {
        let rows: ReturnType<typeof lookup.all>;
        try {
            rows = lookup.all({ words });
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
                playlistId: row.playlistId,
                playlistName: row.playlistName,
                categoryId: row.categoryXtreamId,
                xtreamId: row.xtreamId,
                type: row.type,
                trailingYear: exactMatch ? null : rowKeys.trailingYear,
                catalogTitle: row.title,
                catalogCategoryId: row.categoryRowId,
                catalogCategoryName: row.categoryName,
            });
        }
    }

    return matches;
}
