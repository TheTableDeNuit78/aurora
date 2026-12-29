import { selectContentFields } from './content-fields';
import { contentFieldsWithAlsoInFrench } from './also-in-french';
import {
    providerTitlesNamedLike,
    selectContentNamedInFrench,
} from './tmdb-card-titles.operations';
import { catalogRowsToRead } from './catalog-rows-to-read';
import { setAppState } from './playlist.operations';
import { hasCatalogTitles } from './titles-of-his';
import { isHistoryJournaled } from './xtream-history-recovery';
import { enabledXtreamCatalogCondition } from './xtream-content-selection';
import {
    frenchContentCondition,
    frenchContentConditionOf,
} from '../content-language-filter';
export {
    getContentByXtreamId,
    getContentByXtreamIds,
} from './content-identity-lookup';
import { reconcileFavoriteIdentity } from './favorite-catalog';
import { and, asc, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import {
    XTREAM_DATABASE_PERFORMANCE_PHASE,
    createShortTermRank,
    getXtreamRecentlyAddedMaxEpochSeconds,
    isUnderTwoLetters,
    rankedByShortTerm,
    toXtreamRecentlyAddedEpochSeconds,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import {
    countContentRowsByCategory,
    sumCategoryRowCounts,
} from './catalog-deletion';
import {
    buildCompoundLikePatterns,
    buildContentTitleFtsTokenMatchQuery,
    buildFoldedWordFtsMatchQuery,
    buildGluedCompoundFtsMatchQuery,
    buildLabelledTitleFtsMatchQuery,
    buildLabelledTitleLikePatterns,
    buildLikePatterns,
    getSearchWordPlans,
    isShortSearchTokenGroup,
} from './content-search.util';
import { isOneOf, readHeldTitles } from './content-search-held-titles';
import { readNearTitles } from './content-search-near';
import { readOnePerFilm } from './search-one-per-film';
import type { OperationControl } from './operation-control';
import type { DatabaseOperationPerformancePhaseCapture } from './performance-phase-capture';
import {
    deleteXtreamCacheRows,
    normalizeXtreamContentValues,
    rankSearchCandidates,
    SEARCH_RESULT_LIMIT,
    writeXtreamContentValues,
    type XtreamContentValue,
} from './xtream-content-operation-steps';
import {
    markSeriesBackdropsFilled,
    seriesListBackdrop,
} from './xtream-series-backdrop-fill';

export { scoreSearchTextMatch } from './content-search.util';

/** The rows one account search reads before its ranking keeps 50. */
const SEARCH_CANDIDATE_LIMIT = 200;

/**
 * Per-word title conditions, AND-ed by the caller. A word's condition is the
 * AND of its token-group LIKE conditions; a punctuation-joined word ("A&E")
 * additionally matches as an intact contains pattern anywhere in the title
 * (issue #1161). Composing per word keeps the other words' constraints on
 * the compound arm, so "A&E HD" cannot fill the SQL candidate limit with
 * titles that only contain "A&E".
 *
 * A plain short first word is also looked up right after a language label
 * ("FR - Up"): through the trigram FTS index (`arm: 'fts'`, the
 * per-playlist search — +5 to +18 ms on a 153 344-title source, against
 * +50 to +67 ms for five more LIKE per row, window 5, 22 Nov 2026), or as
 * LIKE patterns where that table cannot be read (`'like'`).
 *
 * Through the same index, every word of 3 letters or more is also found
 * without its accents: LIKE folds only ASCII case, so "amelie" never reached
 * "Amélie" — the search across every account did it through that index, and
 * it left the app (R3, C215 a; window 5, 30 Nov 2026). That is the `folded`
 * pass: such a word is looked up in the index alone (a superset of its LIKE
 * patterns, without their scan), the others as in the `typed` pass, which
 * is the search as it was before. `foldsAccents`: the term has such a word.
 *
 * 3R-RECHERCHE-SANS-ACCENTS-F5 (Hugo, 9 Dec 2026: « si je mets pas d'accent
 * ou de ' … il ne trouve pas le film »): the folded pass also asks the index
 * for a word typed without its apostrophe or hyphen (« lhomme » →
 * "l'homme", "l’homme"…), for a joined word with the other apostrophe
 * (« l'homme » → « l’homme »), and for a short first word typed without its
 * accent at the start of a name (« a l'homme » → « À l'homme »): a term
 * with any of them sets `foldsAccents` too.
 *
 * `withinFolded`: whatever the typed pass finds, the folded one finds too. A
 * joined word's intact spelling (« a&e ») is the typed pass's alone, and so is
 * a spelling under 3 letters of a word whose other one is longer: the index
 * is asked for the long one only (« 서울 », six letters once decomposed;
 * « Ⅷ », « viii »).
 * The folded pass's plain words are asked of the index all together (« the
 * lion » never reads every « the »); `otherConditions`: the rest of its
 * conditions, for titles already known to hold those words.
 */
function buildContentTitleSearchConditions(
    searchTerm: string,
    arm: 'fts' | 'like' = 'like',
    pass: 'typed' | 'folded' = 'typed'
) {
    let groupIndex = 0;
    const labelledMatchQuery =
        arm === 'fts' ? buildLabelledTitleFtsMatchQuery(searchTerm, pass) : '';
    let foldsAccents =
        arm === 'fts' &&
        buildLabelledTitleFtsMatchQuery(searchTerm, 'folded') !==
            buildLabelledTitleFtsMatchQuery(searchTerm, 'typed');

    const plans = getSearchWordPlans(searchTerm);
    const indexedWords: string[] = [];
    let everySpellingIndexed = true;
    const otherConditions = plans
        .map((plan) => {
            const tokenConditions = plan.tokenGroups
                .map((tokens) => {
                    const mode =
                        groupIndex === 0 && isShortSearchTokenGroup(tokens)
                            ? 'prefix'
                            : 'contains';
                    groupIndex += 1;
                    const wordMatchQuery =
                        arm !== 'fts' || mode !== 'contains'
                            ? ''
                            : pass === 'folded' && plan.compound === null
                              ? buildFoldedWordFtsMatchQuery(tokens)
                              : buildContentTitleFtsTokenMatchQuery(tokens);
                    if (wordMatchQuery) {
                        foldsAccents = true;
                        if (tokens.some((token) => [...token].length < 3)) {
                            everySpellingIndexed = false;
                        }
                        if (pass === 'folded' && plan.compound === null) {
                            indexedWords.push(wordMatchQuery);
                            return undefined;
                        }
                        if (pass === 'folded') {
                            return sql`${schema.content.id} IN (SELECT rowid FROM content_title_fts WHERE content_title_fts MATCH ${wordMatchQuery})`;
                        }
                    }
                    const afterLabel =
                        mode === 'prefix' && plan.compound === null;
                    const likeConditions = tokens.flatMap((token) =>
                        [
                            ...buildLikePatterns(token, mode),
                            ...(afterLabel && !labelledMatchQuery
                                ? buildLabelledTitleLikePatterns(token)
                                : []),
                        ].map(
                            (pattern) =>
                                sql`${schema.content.title} LIKE ${pattern} ESCAPE '\\'`
                        )
                    );
                    if (afterLabel && labelledMatchQuery) {
                        likeConditions.push(
                            sql`${schema.content.id} IN (SELECT rowid FROM content_title_fts WHERE content_title_fts MATCH ${labelledMatchQuery})`
                        );
                    }
                    return or(...likeConditions);
                })
                .filter((condition) => condition !== undefined);

            const tokenArm =
                tokenConditions.length > 0
                    ? and(...tokenConditions)
                    : undefined;
            if (plan.compound === null) {
                return tokenArm;
            }
            const gluedMatchQuery =
                arm === 'fts'
                    ? buildGluedCompoundFtsMatchQuery(plan.compound)
                    : '';
            if (gluedMatchQuery) {
                foldsAccents = true;
            }
            // The compound arm's LIKE cannot fold a title's accents: the
            // typed pass already found all it can. The folded pass asks the
            // index for its glued spellings instead (« l’homme »).
            const foldedArms = [
                tokenArm,
                gluedMatchQuery
                    ? sql`${schema.content.id} IN (SELECT rowid FROM content_title_fts WHERE content_title_fts MATCH ${gluedMatchQuery})`
                    : undefined,
            ].filter((condition) => condition !== undefined);
            if (pass === 'folded' && foldedArms.length > 0) {
                return or(...foldedArms);
            }

            const compoundConditions = buildCompoundLikePatterns(
                plan.compound
            ).map(
                (pattern) =>
                    sql`${schema.content.title} LIKE ${pattern} ESCAPE '\\'`
            );
            return tokenArm === undefined
                ? or(...compoundConditions)
                : or(tokenArm, ...compoundConditions);
        })
        .filter((condition) => condition !== undefined);
    const wordsMatchQuery = indexedWords.join(' AND ');
    return {
        conditions: wordsMatchQuery
            ? [
                  sql`${schema.content.id} IN (SELECT rowid FROM content_title_fts WHERE content_title_fts MATCH ${wordsMatchQuery})`,
                  ...otherConditions,
              ]
            : otherConditions,
        otherConditions,
        foldsAccents,
        withinFolded:
            everySpellingIndexed &&
            plans.every((plan) => plan.compound === null),
    };
}

export type GlobalRecentlyAddedKind = 'all' | 'vod' | 'series';

function getRecentlyAddedContentTypes(
    kind: GlobalRecentlyAddedKind
): Array<'movie' | 'series'> {
    if (kind === 'vod') {
        return ['movie'];
    }

    if (kind === 'series') {
        return ['series'];
    }

    return ['movie', 'series'];
}

export async function hasContent(
    db: AppDatabase,
    playlistId: string,
    type: 'live' | 'movie' | 'series'
): Promise<boolean> {
    const result = await db
        .select({ count: sql<number>`count(*)` })
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                eq(schema.content.type, type)
            )
        );

    // Titles kept for him alone are not a saved catalog to fall back on.
    return (
        result[0].count > 0 && (await hasCatalogTitles(db, playlistId, type))
    );
}

/** What one playlist holds, by type (T19d, the « Catalogue » box of Comptes). */
export interface ContentCountByType {
    live: number;
    movie: number;
    series: number;
}

/**
 * Counts a playlist's channels, films and series, each category's straight
 * from the `(category_id, type, xtream_id)` index: one grouped query put the
 * whole catalogue (155 000 rows) through a temporary table, and held the
 * database four times as long. A type it lacks counts 0. Hidden categories
 * count too: it is the account's whole catalogue, as the provider gave it.
 */
export async function countContentByType(
    db: AppDatabase,
    playlistId: string
): Promise<ContentCountByType> {
    const inCategory = (type: keyof ContentCountByType) =>
        sql`(SELECT count(*) FROM content c WHERE c.category_id = k.id AND c.type = ${type})`;
    const [counts] = (await db.all(sql`
        SELECT
            sum(${inCategory('live')}) AS live,
            sum(${inCategory('movie')}) AS movie,
            sum(${inCategory('series')}) AS series
        FROM categories k
        WHERE k.playlist_id = ${playlistId}
    `)) as Record<keyof ContentCountByType, number | null>[];
    // No category at all: the sums are null.
    return {
        live: Number(counts?.live ?? 0),
        movie: Number(counts?.movie ?? 0),
        series: Number(counts?.series ?? 0),
    };
}

export async function getContent(
    db: AppDatabase,
    playlistId: string,
    type: 'live' | 'movie' | 'series',
    capturePhase?: DatabaseOperationPerformancePhaseCapture
) {
    const baseQuery = db
        // A title heard in French of a hidden category: « Aussi en français ».
        .select(contentFieldsWithAlsoInFrench(playlistId, type))
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                catalogRowsToRead(playlistId, type),
                enabledXtreamCatalogCondition(),
                // Its own titles heard only (`s1-6-diag-series.txt`).
                frenchContentConditionOf(playlistId, type)
            )
        );

    // Two titles added the same second: the last written first, as the index
    // gave them, whatever way SQLite takes to the rows.
    const query =
        type === 'live'
            ? baseQuery.orderBy(asc(schema.content.id))
            : baseQuery.orderBy(
                  desc(schema.content.added),
                  desc(schema.content.id)
              );

    return capturePhase
        ? capturePhase.captureAsync(
              XTREAM_DATABASE_PERFORMANCE_PHASE.SQLITE_CONTENT_READ,
              async () => query,
              (rows) => ({ itemCount: rows.length })
          )
        : query;
}

export type RecentlyAddedPlaylistType =
    'xtream' | 'stalker' | 'm3u-file' | 'm3u-text' | 'm3u-url';

export async function getGlobalRecentlyAdded(
    db: AppDatabase,
    kind: GlobalRecentlyAddedKind = 'all',
    limit = 200,
    playlistType?: RecentlyAddedPlaylistType
) {
    const normalizedLimit = Number.isFinite(limit)
        ? Math.min(Math.max(Math.trunc(limit), 1), 200)
        : 200;

    const contentTypes = getRecentlyAddedContentTypes(kind);

    if (contentTypes.length > 1) {
        const rows = await Promise.all(
            contentTypes.map((type) =>
                getGlobalRecentlyAddedByType(
                    db,
                    type,
                    normalizedLimit,
                    playlistType
                )
            )
        );

        return rows
            .flat()
            .sort(
                (left, right) =>
                    getRecentlyAddedSortValue(right) -
                    getRecentlyAddedSortValue(left)
            )
            .slice(0, normalizedLimit);
    }

    return getGlobalRecentlyAddedByType(
        db,
        contentTypes[0],
        normalizedLimit,
        playlistType
    );
}

function getRecentlyAddedSortValue(item: {
    added?: string | null;
    added_at?: string | null;
}): number {
    const value = Number(item.added_at || item.added || 0);

    return Number.isFinite(value) ? value : 0;
}

function getGlobalRecentlyAddedByType(
    db: AppDatabase,
    type: 'movie' | 'series',
    limit: number,
    playlistType?: RecentlyAddedPlaylistType
) {
    const whereConditions: Array<SQL | undefined> = [
        enabledXtreamCatalogCondition(),
        eq(schema.content.type, type),
        eq(schema.categories.hidden, false),
        sql`${schema.content.added} <> ''`,
        sql`${schema.content.added} <= ${getXtreamRecentlyAddedMaxEpochSeconds()}`,
        // In SQL, before the limit: the 200 newest stay 200 (17 Nov 2026).
        frenchContentCondition(),
    ];

    if (playlistType) {
        whereConditions.push(eq(schema.playlists.type, playlistType));
    }

    // Sort by `added` directly. Xtream import and DB startup migrations
    // normalize recently-added epochs to 10-digit seconds strings, so
    // lexicographic sort is equivalent to numeric sort. Wrapping the column in
    // CAST(... AS INTEGER) blocks SQLite from using idx_content_type_added and
    // forces a full table scan + sort on the entire content table (often 100k+
    // rows) on every dashboard load.
    return db
        .select({
            ...selectContentFields(),
            // The showcase keeps the titles that have a wide image
            // (`dashboard-hero-slides.presenter.ts`, `wideImageState`), and
            // reads these rows beside the recently viewed ones, which carry
            // it (`recently-viewed.operations.ts`). Without it here, the
            // series being watched, whose list sent its backdrop (H26 4-8),
            // was the only title with one, and « Reprendre » took the
            // showcase from every newest addition (e2e
            // `dashboard-detail-loading`, 27 Nov 2026; the home rows hand it
            // on in `mapDbRecentlyAddedToItem`). 200 rows a type at most,
            // never the whole catalogue (`selectContentRowFields`).
            backdrop_url: schema.content.backdropUrl,
            added_at: schema.content.added,
            playlist_id: schema.playlists.id,
            playlist_name: schema.playlists.name,
        })
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .innerJoin(
            schema.playlists,
            eq(schema.categories.playlistId, schema.playlists.id)
        )
        .where(and(...whereConditions))
        .orderBy(desc(schema.content.added))
        .limit(limit);
}

type XtreamContentSource = Record<string, unknown> & {
    category_id?: string | number;
    rating?: string | number;
    rating_imdb?: string;
    last_modified?: string;
    added?: string;
    stream_icon?: string;
    poster?: string;
    cover?: string;
    name?: string;
    title?: string;
    epg_channel_id?: string;
    tv_archive?: string | number;
    tv_archive_duration?: string | number;
    direct_source?: string;
    series_id?: string | number;
    stream_id?: string | number;
    backdrop_path?: unknown;
};

/** One provider row as the catalog keeps it; also read by the daily update (`xtream-catalog-sync.ts`). */
export function toXtreamContentValue(
    stream: Record<string, unknown>,
    type: 'live' | 'movie' | 'series',
    categoryMap: Map<number, number>
): XtreamContentValue | null {
    const source = stream as XtreamContentSource;
    const streamCategoryId =
        type === 'series'
            ? parseInt(String(source.category_id || '0'))
            : parseInt(String(source.category_id));

    const categoryId = categoryMap.get(streamCategoryId);
    if (!categoryId) {
        return null;
    }

    const title =
        type === 'series'
            ? source.title ||
              source.name ||
              `Unknown Series ${source.series_id ?? ''}`.trim()
            : source.name ||
              source.title ||
              `Unknown Stream ${source.stream_id ?? ''}`.trim();

    const value: XtreamContentValue = {
        categoryId,
        title,
        rating: String(source.rating || source.rating_imdb || ''),
        added: toXtreamRecentlyAddedEpochSeconds(
            type === 'series'
                ? source.last_modified || source.added
                : source.added || source.last_modified
        ),
        posterUrl: String(
            source.stream_icon || source.poster || source.cover || ''
        ),
        epgChannelId:
            type === 'live'
                ? String(source.epg_channel_id ?? '').trim() || null
                : null,
        tvArchive:
            type === 'live'
                ? Number.parseInt(String(source.tv_archive ?? '0'), 10) || 0
                : null,
        tvArchiveDuration:
            type === 'live'
                ? Number.parseInt(
                      String(source.tv_archive_duration ?? '0'),
                      10
                  ) || 0
                : null,
        directSource:
            type === 'live'
                ? String(source.direct_source ?? '').trim() || null
                : null,
        xtreamId:
            type === 'series'
                ? parseInt(String(source.series_id || '0'))
                : parseInt(String(source.stream_id || '0')),
        type,
    };
    // H26 4-8: a series keeps its list's backdrop (`seriesListBackdrop`).
    // Its year is not kept: `release_year` is a favorite's evidence of
    // identity (`favorite-catalog.ts`), and a list's year that disagreed with
    // the detail's would mark a saved favorite as conflicting.
    if (type === 'series') {
        const backdropUrl = seriesListBackdrop(source.backdrop_path);
        if (backdropUrl) value.backdropUrl = backdropUrl;
    }
    return value;
}

export async function saveContent(
    db: AppDatabase,
    playlistId: string,
    streams: Array<Record<string, unknown>>,
    type: 'live' | 'movie' | 'series',
    control?: OperationControl,
    capturePhase?: DatabaseOperationPerformancePhaseCapture
): Promise<{ success: boolean; count: number }> {
    const dbType =
        type === 'series' ? 'series' : type === 'movie' ? 'movies' : 'live';

    const existingContent = await db
        .select({ count: sql<number>`count(*)` })
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                eq(schema.categories.type, dbType),
                eq(schema.content.type, type)
            )
        );

    // Titles kept for him alone are not an import: the rest is written
    // around them, their ids — and his history with them — unchanged.
    if (
        (existingContent[0]?.count ?? 0) > 0 &&
        (await hasCatalogTitles(db, playlistId, type))
    ) {
        return { success: true, count: existingContent[0].count };
    }

    const categoriesQuery = db
        .select({
            id: schema.categories.id,
            xtreamId: schema.categories.xtreamId,
        })
        .from(schema.categories)
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                eq(schema.categories.type, dbType)
            )
        );

    const categories = capturePhase
        ? await capturePhase.captureAsync(
              XTREAM_DATABASE_PERFORMANCE_PHASE.SQLITE_CONTENT_CATEGORY_MAP_READ,
              async () => categoriesQuery,
              (rows) => ({ itemCount: rows.length })
          )
        : await categoriesQuery;
    const values = capturePhase
        ? capturePhase.captureSync(
              XTREAM_DATABASE_PERFORMANCE_PHASE.NORMALIZE_CONTENT,
              () =>
                  normalizeXtreamContentValues(
                      streams,
                      type,
                      categories,
                      toXtreamContentValue
                  ),
              (result) => ({ itemCount: result.length })
          )
        : normalizeXtreamContentValues(
              streams,
              type,
              categories,
              toXtreamContentValue
          );

    // A process exit between commits must leave recoverable unfinished state.
    await setAppState(
        db,
        `xtream-import-status:${playlistId}:${type}`,
        'importing'
    );

    const written = await (capturePhase
        ? capturePhase.captureAsync(
              XTREAM_DATABASE_PERFORMANCE_PHASE.SQLITE_CONTENT_WRITE_TRANSACTIONS,
              () => writeXtreamContentValues(db, values, control),
              (result) => ({ itemCount: result.count })
          )
        : writeXtreamContentValues(db, values, control));
    // C158 a: these series kept their list's backdrops; the account's fill
    // has nothing left to do.
    if (type === 'series') await markSeriesBackdropsFilled(db, playlistId);
    return written;
}

export async function clearXtreamImportCache(
    db: AppDatabase,
    playlistId: string,
    type: 'live' | 'movie' | 'series',
    capturePhase?: DatabaseOperationPerformancePhaseCapture
): Promise<{ success: boolean }> {
    const dbType =
        type === 'series' ? 'series' : type === 'movie' ? 'movies' : 'live';

    const categoryRows = await db
        .select({ id: schema.categories.id })
        .from(schema.categories)
        .where(
            and(
                eq(schema.categories.playlistId, playlistId),
                eq(schema.categories.type, dbType)
            )
        );

    const categoryIds = categoryRows.map((category) => category.id);
    if (categoryIds.length === 0) {
        return capturePhase
            ? capturePhase.captureAsync(
                  XTREAM_DATABASE_PERFORMANCE_PHASE.SQLITE_XTREAM_CACHE_CLEAR_WRITE_TRANSACTIONS,
                  async () => ({ success: true }),
                  () => ({ itemCount: 0 })
              )
            : { success: true };
    }

    reconcileFavoriteIdentity(
        db,
        and(
            eq(schema.favorites.playlistId, playlistId),
            eq(schema.favorites.type, type)
        )
    );

    // Count and delete stay scoped to the captured ids, not to the
    // playlist/type predicate, so a category a concurrent import creates
    // between the read and the delete survives.
    const contentRowCounts = await countContentRowsByCategory(
        db,
        inArray(schema.categories.id, categoryIds)
    );
    // Journaled, his history comes back with the next catalog: this one goes
    // whole. After a changed address, a title left here would be the former
    // provider's, under a number the new one gives to another.
    const keepWatched = !isHistoryJournaled(db, playlistId, type);
    const deleteRows = () =>
        deleteXtreamCacheRows(db, contentRowCounts, categoryIds, keepWatched);

    return capturePhase
        ? capturePhase.captureAsync(
              XTREAM_DATABASE_PERFORMANCE_PHASE.SQLITE_XTREAM_CACHE_CLEAR_WRITE_TRANSACTIONS,
              deleteRows,
              () => ({
                  itemCount:
                      sumCategoryRowCounts(contentRowCounts) +
                      categoryIds.length,
              })
          )
        : deleteRows();
}

/**
 * An account's search. `nearly`: when nothing holds the term as typed, the
 * titles nearest to it, each marked `nearMatch` (idea 115).
 */
export async function searchContent(
    db: AppDatabase,
    playlistId: string,
    searchTerm: string,
    types: string[],
    excludeHidden = false,
    capturePhase?: DatabaseOperationPerformancePhaseCapture,
    nearly = false
) {
    if (!types || types.length === 0 || isUnderTwoLetters(searchTerm)) {
        return [];
    }

    const sourceConditions = [
        enabledXtreamCatalogCondition(),
        eq(schema.categories.playlistId, playlistId),
        inArray(
            schema.content.type,
            types as Array<'live' | 'movie' | 'series'>
        ),
    ];
    const filterConditions = [];
    if (excludeHidden) {
        filterConditions.push(eq(schema.categories.hidden, false));
    }
    const frenchOnly = frenchContentCondition();
    if (frenchOnly) {
        filterConditions.push(frenchOnly);
    }

    const typed = buildContentTitleSearchConditions(searchTerm, 'fts');
    const selectCandidates = (
        titleConditions: ReturnType<
            typeof buildContentTitleSearchConditions
        >['conditions'],
        limit: number
    ) =>
        db
            .select(selectContentFields())
            .from(schema.content)
            .innerJoin(
                schema.categories,
                eq(schema.content.categoryId, schema.categories.id)
            )
            .where(
                and(
                    ...sourceConditions,
                    ...titleConditions,
                    ...filterConditions
                )
            )
            .limit(limit);
    // The trigram FTS reaches a short first word behind a language label; a
    // database without that table gets the same search with LIKE patterns. A
    // term without such a word builds the same query on both arms.
    // R3-accents-noel (window 1's measure, 30 Nov 2026): the titles written
    // as typed come first — this query is the search of before the accents —,
    // then those found only without their accents, in the places left. One
    // unordered query for both let SQLite fill all 50 places of « noel » with
    // « Noël » and drop its 26 « Noel ».
    // 5-RECHERCHE-FILTRES-F3 (22 Dec 2026): the typed pass read every title of
    // the account, where the indexes give those that can answer
    // (`readHeldTitles`). A few: they are the whole answer, the ones written as
    // typed first, then the others, each in the order both passes read them
    // (type, then row). Many (« the », 23 459): both passes, over them alone —
    // the first often finds its places at once.
    const selectAmongFew = (among: SQL) => {
        const folded = buildContentTitleSearchConditions(
            searchTerm,
            'fts',
            'folded'
        );
        const asTyped = and(...typed.conditions);
        return db
            .select(selectContentFields())
            .from(schema.content)
            .innerJoin(
                schema.categories,
                eq(schema.content.categoryId, schema.categories.id)
            )
            .where(
                and(
                    ...sourceConditions,
                    among,
                    typed.withinFolded
                        ? and(...folded.otherConditions)
                        : or(asTyped, and(...folded.conditions)),
                    ...filterConditions
                )
            )
            .orderBy(
                desc(sql<number>`(${asTyped})`),
                asc(schema.content.type),
                asc(schema.content.id)
            )
            .limit(SEARCH_CANDIDATE_LIMIT);
    };
    // Two letters (idea 117): the names they start, the whole word first. All
    // the titles held are read, however many — « Jo » can be stored after more
    // « Jobs » than there are places —, and the whole rows of the places alone.
    const selectShortTerm = async (among: SQL) => {
        const titles = await db
            .select({ id: schema.content.id, title: schema.content.title })
            .from(schema.content)
            .innerJoin(
                schema.categories,
                eq(schema.content.categoryId, schema.categories.id)
            )
            .where(and(...sourceConditions, among, ...filterConditions))
            .orderBy(asc(schema.content.type), asc(schema.content.id));
        const ids = rankedByShortTerm(
            titles,
            searchTerm,
            ({ title }) => title ?? ''
        )
            .slice(0, SEARCH_CANDIDATE_LIMIT)
            .map(({ id }) => id);
        if (ids.length === 0) return [];
        const rows = await selectCandidates([isOneOf(ids)], ids.length);
        return rows.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    };
    const selectOwnNames = async () => {
        const held = await readHeldTitles(db, searchTerm);
        if (held?.count === 0) return [];
        if (held?.few) {
            try {
                return createShortTermRank(searchTerm)
                    ? await selectShortTerm(held.condition)
                    : await selectAmongFew(held.condition);
            } catch {
                // An index it cannot read: the search below, without it.
            }
        }
        const among = held && !held.few ? [held.condition] : [];
        let asTyped;
        try {
            asTyped = await selectCandidates(
                [...among, ...typed.conditions],
                SEARCH_CANDIDATE_LIMIT
            );
        } catch {
            return selectCandidates(
                buildContentTitleSearchConditions(searchTerm, 'like')
                    .conditions,
                SEARCH_CANDIDATE_LIMIT
            );
        }
        if (!typed.foldsAccents || asTyped.length >= SEARCH_CANDIDATE_LIMIT) {
            return asTyped;
        }
        // The index matches the typed spellings too: ask for as many more as
        // were found already, and keep each title once. Without the index
        // (the typed query never read it), the typed titles alone.
        let folded;
        try {
            folded = await selectCandidates(
                [
                    ...among,
                    ...buildContentTitleSearchConditions(
                        searchTerm,
                        'fts',
                        'folded'
                    ).conditions,
                ],
                SEARCH_CANDIDATE_LIMIT + asTyped.length
            );
        } catch {
            return asTyped;
        }
        const seen = new Set(asTyped.map((item) => item.id));
        return [
            ...asTyped,
            ...folded.filter((item) => !seen.has(item.id)),
        ].slice(0, SEARCH_CANDIDATE_LIMIT);
    };
    // C144 a: the titles TMDB names in French are found by that name too, read
    // from the worker's memory within the query's phase.
    let frenchScores: ReadonlyMap<string, number> = new Map();
    const readCandidates = async () => {
        const own = await selectOwnNames();
        frenchScores = await providerTitlesNamedLike(searchTerm);
        if (frenchScores.size === 0) return own;
        const named = await selectContentNamedInFrench(db, frenchScores, [
            ...sourceConditions,
            ...filterConditions,
        ]);
        const seen = new Set(own.map((item) => item.id));
        return [...own, ...named.filter((item) => !seen.has(item.id))];
    };
    const runQuery = async () => {
        const rows = await readCandidates();
        return { rows, onePerFilm: await readOnePerFilm(db, playlistId, rows) };
    };

    const { rows: candidates, onePerFilm } = capturePhase
        ? await capturePhase.captureAsync(
              XTREAM_DATABASE_PERFORMANCE_PHASE.SQLITE_SEARCH_QUERY,
              runQuery,
              ({ rows }) => ({ itemCount: rows.length })
          )
        : await runQuery();

    const rank = () =>
        rankSearchCandidates(candidates, searchTerm, frenchScores, onePerFilm);
    const found = capturePhase
        ? capturePhase.captureSync(
              XTREAM_DATABASE_PERFORMANCE_PHASE.NORMALIZE_SEARCH_RANK,
              rank,
              (result) => ({ itemCount: result.length })
          )
        : rank();
    if (found.length > 0 || !nearly) return found;

    const near = await readNearTitles(db, searchTerm, (condition, limit) =>
        selectCandidates([condition], limit)
    );
    const oneNearPerFilm = await readOnePerFilm(db, playlistId, near);
    return [...oneNearPerFilm(near, SEARCH_RESULT_LIMIT, [])];
}
