import { and, or, sql, type SQL } from 'drizzle-orm';
import { CONTENT_TITLE_INDEX_IS_WHOLE_SQL } from '@iptvnator/shared/database';
import * as schema from '@iptvnator/shared/database/schema';
import { createShortTermRank } from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import {
    buildContentTitleFtsTokenMatchQuery,
    buildHeldWordFtsMatchQuery,
    buildIntactCompoundFtsMatchQuery,
    buildLabelHeadGlobPatterns,
    buildLabelledTitleFtsMatchQuery,
    buildLikePatterns,
    getSearchWordPlans,
    isShortSearchTokenGroup,
} from './content-search.util';

/**
 * The titles a search reads all at once. On a 153 344-title account, 92
 * three-letter strings of 10 495 have more than 2 000 (22 Dec 2026): years,
 * « the », « ing »…
 */
const FEW_TITLES = 2_500;
/** Beyond (« the », 23 466 titles), gathering them costs more than it saves … */
const MANY_TITLES = 10_000;
/**
 * … but later when only the French ones are shown (24 Dec 2026): fewer titles
 * fill the places, so reading every title goes further before it stops.
 */
const MANY_TITLES_FRENCH_ONLY = 25_000;
/** Sorts after every title that starts with what stands before it. */
const LAST_CHARACTER = '\u{10FFFF}';

const titlesMatching = (matchQuery: string): SQL =>
    sql`SELECT rowid AS id FROM content_title_fts WHERE content_title_fts MATCH ${matchQuery}`;

function titleLike(tokens: readonly string[], mode: 'contains' | 'prefix') {
    return or(
        ...tokens
            .flatMap((token) => buildLikePatterns(token, mode))
            .map(
                (pattern) =>
                    sql`${schema.content.title} LIKE ${pattern} ESCAPE '\\'`
            )
    );
}

/**
 * The ids of every title a search of these words can find, and more: what the
 * indexes hold of them, for its own conditions to be asked of those titles
 * only. Null when no index holds them all.
 *
 * A word of 3 letters or more is in the trigram index, whatever joins it to
 * another (`buildHeldWordFtsMatchQuery`). A term without any (« l'ho »,
 * « le ro ») is found by its first word at the start of a title, which the
 * index on the titles gives by its letter — with the other short words, read
 * there too —, or elsewhere: after a language label, or intact.
 */
function titlesHeldByIndexes(searchTerm: string): SQL | null {
    const plans = getSearchWordPlans(searchTerm);
    const words = plans
        .map(buildHeldWordFtsMatchQuery)
        .filter(Boolean)
        .join(' AND ');
    if (words) return titlesMatching(words);

    const [first, ...others] = plans;
    if (!first || !isShortSearchTokenGroup(first.tokenGroups[0])) return null;
    const [start, ...rest] = first.tokenGroups;
    const labelHeads = buildLabelHeadGlobPatterns(searchTerm);
    const conditions = [
        titleLike(start, 'prefix'),
        ...[
            ...rest,
            ...others.flatMap(({ compound, tokenGroups }) =>
                compound === null ? tokenGroups : []
            ),
        ]
            // A spelling the folded pass asks of the index: LIKE misses some.
            .filter((tokens) => !buildContentTitleFtsTokenMatchQuery(tokens))
            .map((tokens) => titleLike(tokens, 'contains')),
        ...labelHeads.map(
            (pattern) => sql`${schema.content.title} NOT GLOB ${pattern}`
        ),
    ];
    const letters = start
        .flatMap((token) => buildLikePatterns(token, 'prefix'))
        .flatMap(([letter]) => [letter.toLowerCase(), letter.toUpperCase()]);
    const elsewhere =
        first.compound === null
            ? [
                  buildLabelledTitleFtsMatchQuery(searchTerm, 'typed'),
                  buildLabelledTitleFtsMatchQuery(searchTerm, 'folded'),
                  // « |4K| RELAX » is such a name, « |FR| M6 » is not.
                  labelHeads.length || others.length
                      ? ''
                      : buildContentTitleFtsTokenMatchQuery(
                            start.map((token) => `|${token}`)
                        ),
              ]
            : [buildIntactCompoundFtsMatchQuery(first.compound)];
    return sql.join(
        [
            ...[...new Set(letters)].map(
                (letter) =>
                    sql`SELECT id FROM content WHERE title >= ${letter} AND title < ${letter + LAST_CHARACTER} AND ${and(...conditions)}`
            ),
            ...[...new Set(elsewhere)].filter(Boolean).map(titlesMatching),
        ],
        sql` UNION ALL `
    );
}

/** `ids`: a JSON list. */
const isInList = (ids: string): SQL =>
    sql`${schema.content.id} IN (SELECT value FROM json_each(${ids}))`;

export const isOneOf = (ids: readonly number[]): SQL =>
    isInList(JSON.stringify(ids));

/**
 * The titles to ask a search's conditions of, instead of every title of the
 * account (5-RECHERCHE-FILTRES-F3): `few`, all of them read, so their order
 * can be asked too; or many, for a pass that stops at its places. Null when
 * every title has to be read: nothing holds them all, too many, or an index
 * that is not whole. A term of two letters: all of them, uncounted, for
 * `searchContent` to rank.
 *
 * Read once, counted and given in one answer (24 Dec 2026): looked at, counted,
 * then read again by the search, a very common start (« the l », « fr r »)
 * cost more than reading every title.
 */
export async function readHeldTitles(
    db: AppDatabase,
    searchTerm: string,
    frenchOnly: boolean
): Promise<{ few: boolean; count?: number; condition: SQL } | null> {
    try {
        const titles = titlesHeldByIndexes(searchTerm);
        if (!titles) return null;
        const [index] = (await db.all(
            sql.raw(CONTENT_TITLE_INDEX_IS_WHOLE_SQL)
        )) as { whole: number }[];
        if (!index?.whole) return null;
        const all = sql`${schema.content.id} IN (${titles})`;
        if (createShortTermRank(searchTerm)) {
            return { few: true, condition: all };
        }
        const most = frenchOnly ? MANY_TITLES_FRENCH_ONLY : MANY_TITLES;
        const [held] = (await db.all(
            sql`SELECT count(*) AS count, json_group_array(id) AS ids FROM (${titles} LIMIT ${most + 1})`
        )) as { count: number; ids: string }[];
        return held.count > most
            ? null
            : {
                  few: held.count <= FEW_TITLES,
                  count: held.count,
                  condition: isInList(held.ids),
              };
    } catch {
        return null;
    }
}
