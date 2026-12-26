import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import {
    CARD_ORIGINAL_LOOKUP_PREFIX,
    CARD_TITLE_LOOKUP_PREFIX,
    type TmdbCardTitleCandidate,
    type TmdbCardTitleVerdict,
    withoutDirectionMarks,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';

/**
 * 3B-RECHERCHE-TITRE-ORIGINE (C320 b; Hugo, 3 Dec 2026 at 14:14: « Que si le
 * nom a été traduit en français et que moi je cherche dans l'application avec
 * le nom en anglais, j'imagine que je ne le trouverai pas. » ; 14:18 :
 * « 320B »): TMDB's original title of each card's match, kept beside its name
 * (« cardOriginal:<the provider's name> », `tmdb_id` the match it belongs to,
 * `payload` the title or null). The searches read it with the French names;
 * no card ever wears it (`getTmdbCardTitles` reads `cardTitle:` only).
 */

const mediaTypeOf = (type: TmdbCardTitleCandidate['type']): 'movie' | 'tv' =>
    type === 'movie' ? 'movie' : 'tv';

const TARGET = [
    schema.tmdbMetadata.mediaType,
    schema.tmdbMetadata.lookupKey,
    schema.tmdbMetadata.language,
];

/**
 * Beside a batch of verdicts: a match that tells its original writes it,
 * without its invisible marks (null: none to search by); a miss keeps none.
 * A match that tells nothing keeps the original of the same match, and has a
 * line all the same (null), so that it is never asked again for it.
 */
export async function writeCardOriginals(
    db: AppDatabase,
    language: string,
    verdicts: readonly TmdbCardTitleVerdict[],
    fetchedAt: string
): Promise<void> {
    const row = (verdict: TmdbCardTitleVerdict, payload: string | null) => ({
        mediaType: mediaTypeOf(verdict.type),
        lookupKey: `${CARD_ORIGINAL_LOOKUP_PREFIX}${verdict.title}`,
        language,
        tmdbId: verdict.tmdbId,
        payload,
        fetchedAt,
    });
    const untold = (verdict: TmdbCardTitleVerdict) =>
        verdict.tmdbId !== null && verdict.original === undefined;
    const told = verdicts.filter((verdict) => !untold(verdict));
    if (told.length > 0) {
        await db
            .insert(schema.tmdbMetadata)
            .values(
                told.map((verdict) =>
                    row(
                        verdict,
                        verdict.tmdbId === null
                            ? null
                            : withoutDirectionMarks(verdict.original ?? '') ||
                                  null
                    )
                )
            )
            .onConflictDoUpdate({
                target: TARGET,
                set: {
                    tmdbId: sql`excluded.tmdb_id`,
                    payload: sql`excluded.payload`,
                    fetchedAt: sql`excluded.fetched_at`,
                },
            });
    }
    const silent = verdicts.filter(untold);
    if (silent.length > 0) {
        await db
            .insert(schema.tmdbMetadata)
            .values(silent.map((verdict) => row(verdict, null)))
            .onConflictDoUpdate({
                target: TARGET,
                set: {
                    tmdbId: sql`excluded.tmdb_id`,
                    payload: sql`CASE WHEN tmdb_metadata.tmdb_id = excluded.tmdb_id THEN tmdb_metadata.payload END`,
                    fetchedAt: sql`excluded.fetched_at`,
                },
            });
    }
}

/**
 * The candidates' test of a fresh verdict (`t`): a miss is one, a match only
 * with its original's line — a match written before them is asked again.
 */
export function withItsOriginalSql(title: SQL): SQL {
    return sql`AND (t.tmdb_id IS NULL OR EXISTS (
                    SELECT 1 FROM tmdb_metadata AS o
                    WHERE o.media_type = t.media_type
                      AND o.lookup_key = ${CARD_ORIGINAL_LOOKUP_PREFIX} || ${title}
                      AND o.language = t.language
                ))`;
}

/**
 * The TMDB number of each of the batch's names whose fresh match has no
 * original's line: asked by it, once, never searched again. Read through the
 * names' keys, the batch's only, as `getTmdbCardPosters` reads. C419 B: and of
 * each one still without a name that `askedAgain` names (a recent title, asked
 * again after 3 days by its number, `tmdb-card-titles-recent.ts`). Never one
 * `searchedAgain` names: its match itself is judged anew.
 */
export async function matchesWithoutOriginal(
    db: AppDatabase,
    language: string,
    batch: readonly Pick<TmdbCardTitleCandidate, 'title' | 'type'>[],
    searchedAgain: (
        title: string,
        match: {
            readonly payload: string | null;
            readonly fetchedAt: string | null;
        }
    ) => boolean,
    askedAgain: (title: string) => boolean
): Promise<Map<string, number>> {
    const known = new Map<string, number>();
    if (batch.length === 0) return known;
    const keys = batch.flatMap(({ title }) => [
        `${CARD_TITLE_LOOKUP_PREFIX}${title}`,
        `${CARD_ORIGINAL_LOOKUP_PREFIX}${title}`,
    ]);
    const rows = await db
        .select({
            mediaType: schema.tmdbMetadata.mediaType,
            lookupKey: schema.tmdbMetadata.lookupKey,
            tmdbId: schema.tmdbMetadata.tmdbId,
            payload: schema.tmdbMetadata.payload,
            fetchedAt: schema.tmdbMetadata.fetchedAt,
        })
        .from(schema.tmdbMetadata)
        .where(
            and(
                inArray(schema.tmdbMetadata.mediaType, ['movie', 'tv']),
                inArray(schema.tmdbMetadata.lookupKey, [...new Set(keys)]),
                eq(schema.tmdbMetadata.language, language)
            )
        );
    const found = new Map(
        rows.map((row) => [`${row.mediaType}\n${row.lookupKey}`, row])
    );
    for (const { title, type } of batch) {
        const media = mediaTypeOf(type);
        const match = found.get(
            `${media}\n${CARD_TITLE_LOOKUP_PREFIX}${title}`
        );
        if (!match || match.tmdbId === null || searchedAgain(title, match))
            continue;
        const again = match.payload === null && askedAgain(title);
        if (
            !again &&
            found.has(`${media}\n${CARD_ORIGINAL_LOOKUP_PREFIX}${title}`)
        )
            continue;
        known.set(`${type}|${title}`, match.tmdbId);
    }
    return known;
}

/**
 * 5-LANCEMENT-F4: the keys under one prefix, written out as the partial index
 * `tmdb_metadata_card_titles` has them (connection.ts): SQLite reads it only
 * for a query that says its condition; `LIKE` walked the table.
 */
export const lookupKeysUnder = (prefix: string): SQL =>
    sql.raw(
        `lookup_key >= '${prefix}' AND lookup_key < '${prefix.slice(0, -1)};'`
    );

/** A name the searches read, with its row's number. */
export interface SearchedNameRow {
    readonly id: number;
    readonly title: string;
    readonly name: string;
}

/**
 * The searches' names: TMDB's names to wear and the matches' original titles,
 * every language's, in the order the table holds them — all of them, or those
 * of these provider's names alone. Read through the table's indexes
 * (5-LANCEMENT-NOMS-RECHERCHE-TOUTE-LA-TABLE-F6), never the 155,022 rows of
 * Hugo's base.
 */
export async function searchedNameRows(
    db: AppDatabase,
    ofTitles?: readonly string[]
): Promise<SearchedNameRow[]> {
    const select = sql.raw(
        `SELECT id, substr(lookup_key, instr(lookup_key, ':') + 1) AS title,
                payload AS name
         FROM tmdb_metadata WHERE payload IS NOT NULL AND`
    );
    const cards = sql.raw("media_type IN ('movie', 'tv') AND");
    const keys = ofTitles?.flatMap((title) => [
        `${CARD_TITLE_LOOKUP_PREFIX}${title}`,
        `${CARD_ORIGINAL_LOOKUP_PREFIX}${title}`,
    ]);
    const rows = (await db.all(
        keys
            ? sql`${select} ${cards} lookup_key IN (SELECT value FROM json_each(${JSON.stringify(keys)}))`
            : sql`${select} ${lookupKeysUnder(CARD_TITLE_LOOKUP_PREFIX)}
                  UNION ALL
                  ${select} ${cards} ${lookupKeysUnder(CARD_ORIGINAL_LOOKUP_PREFIX)}`
    )) as SearchedNameRow[];
    return rows.sort((a, b) => a.id - b.id);
}
