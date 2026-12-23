import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import {
    CARD_POSTER_LOOKUP_PREFIX,
    CARD_TITLE_LOOKUP_PREFIX,
    keepNearest,
    type NearTitleRound,
    type NearTitleScore,
    type TmdbCardPosterAnswer,
    type TmdbCardTitleCandidate,
    type TmdbCardTitleVerdict,
    withoutDirectionMarks,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import {
    frenchContentSql,
    heardFrenchTitles,
} from '../content-language-filter';
import { selectContentFields } from './content-fields';
import { enabledXtreamCatalogCondition } from './xtream-content-selection';
import {
    hasWordJoiner,
    normalizeGluedSearchText,
    normalizeSearchMatchText,
    scoreNormalizedSearchText,
} from './content-search.util';
import {
    matchesWithoutOriginal,
    searchedNameRows,
    withItsOriginalSql,
    writeCardOriginals,
} from './tmdb-card-originals.operations';
import {
    isRecentTitle,
    RECENT_UNNAMED_TTL_MS,
    recentTitleSql,
} from './tmdb-card-titles-recent';

/**
 * C144 a (Hugo, 25 Nov 2026 at 16:01 and 16:22): TMDB's name of each film and
 * series the app shows, in the app's language, kept beside the other TMDB
 * rows (`tmdb_metadata`, no migration; « Vider le cache TMDB » takes them):
 * `media_type` movie or tv, `lookup_key` « cardTitle:<the provider's name> »,
 * `tmdb_id` the match (null: none), `payload` the name to wear (null: none).
 * The renderer's background pass asks TMDB and writes them here; the cards
 * read them all at once; the searches read them too, so « l'odyssée » finds
 * « FR - The Odyssey (2026) ».
 *
 * C161 c (Hugo, 28 Nov 2026 at 01:30: « 161 C »): beside a confident match's
 * name, its poster — `lookup_key` « cardPoster:<the provider's name> »,
 * `tmdb_id` the match it belongs to, `payload` TMDB's file (null: none) —,
 * for the cards left on their letters (`getTmdbCardPosters`).
 */

const MATCH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * S2-17 (Hugo, 28 Nov 2026 at 21:36): the misses written before the matcher
 * learnt the provider's release tag and poster are asked once again at once,
 * not 7 days later; a newer miss keeps its 7 days. Moved on to each matcher
 * change since: S2-17-hq, S2-17-ligature, S2-17-sigle (29 Nov 2026, the last
 * committed at 04:22 UTC; 214 + 10 + ≈ 15 misses of the real catalogue), then
 * 3B-TITRES-TMDB (3 Dec 2026, every poster and the English search: 268 + 871
 * of the 1 988 misses of the real catalogue, measured that morning), then
 * 3B-P1P2-RECHERCHE (4 Dec 2026, its code done at 04:28 UTC: the part mark
 * after the year, « (2019) p1 », left out of the search — 8 misses of the real
 * catalogue, 6 found without it, measured on 3 Dec), then
 * 3B-TITRES-TMDB-SOUS-TITRE (7 Dec 2026, its code done at 08:44 UTC: the head
 * before « : » or a spaced dash (« - », « – », « — »), proven by the
 * provider's TMDB poster — the 33 misses of the real catalogue the 5th
 * window measured on 29 Nov 2026), then 3R-AUSSI-EN-FRANCAIS-TITRE-TMDB (20
 * Dec 2026, its code done at 02:40 UTC: a title of another language asked in
 * its own, then by its poster — 337 of the 373 misses among the 729 names
 * of Hugo's profile heard in French). That one also corrects wrong namesakes
 * matched without a name (`searchedAgain`).
 * Never later than the build of the first exe that carries the change: a miss
 * that exe wrote before this instant would be asked again and again until it.
 */
export const CARD_TITLE_MISSES_STALE_BEFORE = '2026-12-20T02:40:00.000Z';
/**
 * S2-17: a provider poster taken from TMDB itself parts namesakes, over http
 * or https (`tmdbPosterFile` then reads the file out of it).
 */
const TMDB_POSTER_URL_PATTERN = 'http%://image.tmdb.org/t/p/%';
/** The most provider names a search adds through their French one. */
export const FRENCH_NAME_SEARCH_LIMIT = 200;

function mediaTypeOf(type: 'movie' | 'series'): 'movie' | 'tv' {
    return type === 'movie' ? 'movie' : 'tv';
}

/**
 * 3B-TITRES-TMDB-INVISIBLE: the names read, without their direction marks —
 * the base keeps those written before; one made only of them is no name.
 */
function namesWithoutMarks(
    rows: readonly { title: string; name: string }[]
): Array<[string, string]> {
    const names: Array<[string, string]> = [];
    for (const row of rows) {
        const name = withoutDirectionMarks(row.name);
        if (name) names.push([row.title, name]);
    }
    return names;
}

/**
 * 5-LANCEMENT-F4: the names' key range, written out as the index
 * `tmdb_metadata_card_titles` has it (connection.ts): SQLite reads that partial
 * index only for a query that says its condition; `LIKE` walked the table.
 */
const CARD_TITLE_KEYS = sql.raw(
    `lookup_key >= '${CARD_TITLE_LOOKUP_PREFIX}' AND ` +
        `lookup_key < '${CARD_TITLE_LOOKUP_PREFIX.slice(0, -1)};'`
);

/** Every name to wear, as [provider's name, TMDB's]; a film's wins a series'. */
export async function getTmdbCardTitles(
    db: AppDatabase,
    language: string
): Promise<Array<[string, string]>> {
    const rows = (await db.all(sql`
        SELECT substr(lookup_key, ${CARD_TITLE_LOOKUP_PREFIX.length + 1}) AS title,
               payload AS name
        FROM tmdb_metadata
        WHERE ${CARD_TITLE_KEYS}
          AND language = ${language}
          AND payload IS NOT NULL
        ORDER BY media_type DESC
    `)) as { title: string; name: string }[];
    return namesWithoutMarks(rows);
}

/**
 * The shown films and series TMDB has no fresh verdict on, the most recently
 * added first (« Récemment ajouté » is named first): an enabled catalog, a
 * category not hidden by hand, the « Seulement le français » rule as Films and
 * Séries read it (titles heard in French included). One row per name and type.
 * A match is asked again after 30 days, a miss after 7, as the sheet's — and a
 * miss older than the last matcher change at once. S2-17: with the provider's
 * poster when one of its rows has TMDB's own. C419 B: a match of this year or
 * the last still without a name after 3 days, by its number
 * (`tmdb-card-titles-recent.ts`). 3R-AUSSI-EN-FRANCAIS-TITRE-TMDB: a title
 * heard in French and matched without a name before the last matcher change
 * is searched again, once: 17 of those 213 were another film, which their
 * number would only have confirmed.
 */
export async function getTmdbCardTitleCandidates(
    db: AppDatabase,
    language: string,
    limit: number,
    now = Date.now()
): Promise<TmdbCardTitleCandidate[]> {
    const matchCutoff = new Date(now - MATCH_TTL_MS).toISOString();
    const recentCutoff = new Date(now - RECENT_UNNAMED_TTL_MS).toISOString();
    const missCutoff = [
        new Date(now - MISS_TTL_MS).toISOString(),
        CARD_TITLE_MISSES_STALE_BEFORE,
    ].sort()[1];
    const heard = heardFrenchTitles();
    const rows = (await db.all(sql`
        SELECT c.title AS title, c.type AS type
        FROM content AS c
        INNER JOIN categories AS cat ON c.category_id = cat.id
        WHERE c.type IN ('movie', 'series')
          AND ${enabledXtreamCatalogCondition(sql`cat.playlist_id`, sql`c.type`)}
          AND cat.hidden = 0
          AND c.title IS NOT NULL AND c.title <> ''
          ${frenchContentSql(sql`c.title`, sql`cat.name`)}
          AND NOT EXISTS (
              SELECT 1 FROM tmdb_metadata AS t
              WHERE t.media_type = CASE c.type WHEN 'movie' THEN 'movie' ELSE 'tv' END
                AND t.lookup_key = ${CARD_TITLE_LOOKUP_PREFIX} || c.title
                AND t.language = ${language}
                AND t.fetched_at > CASE
                    WHEN t.tmdb_id IS NULL THEN ${missCutoff}
                    WHEN t.payload IS NULL
                        AND ${recentTitleSql(sql`c.title`, now)}
                        THEN ${recentCutoff}
                    ELSE ${matchCutoff} END
                ${notSearchedAgainSql(sql`c.title`, heard)}
                ${withItsOriginalSql(sql`c.title`)}
          )
        GROUP BY c.title, c.type
        ORDER BY MAX(c.added) DESC
        LIMIT ${Math.max(0, Math.floor(limit))}
    `)) as { title: string; type: TmdbCardTitleCandidate['type'] }[];
    const posters = await providerPostersOf(db, rows);
    const heardInFrench = new Set(heard);
    const known = await matchesWithoutOriginal(
        db,
        language,
        rows,
        (title, match) =>
            match.fetchedAt <= matchCutoff ||
            (match.payload === null &&
                match.fetchedAt <= CARD_TITLE_MISSES_STALE_BEFORE &&
                heardInFrench.has(title)),
        (title) => isRecentTitle(title, now)
    );
    return rows.map(({ title, type }) => {
        const providerPoster = posters.get(`${type}|${title}`);
        const tmdbId = known.get(`${type}|${title}`);
        return {
            title,
            type,
            ...(providerPoster ? { providerPoster } : {}),
            ...(tmdbId === undefined ? {} : { tmdbId }),
        };
    });
}

/**
 * The candidates' test of a fresh verdict (`t`): none is for a title heard in
 * French that was matched without a name before the last matcher change.
 */
function notSearchedAgainSql(title: SQL, heard: readonly string[]): SQL {
    if (heard.length === 0) return sql``;
    return sql`AND NOT (t.tmdb_id IS NOT NULL AND t.payload IS NULL
                    AND t.fetched_at <= ${CARD_TITLE_MISSES_STALE_BEFORE}
                    AND ${title} IN (SELECT value FROM json_each(${JSON.stringify(heard)})))`;
}

/**
 * S2-17-garde (Hugo, 28 Nov 2026 at 21:36: « voir si ça ajoute pas des temps
 * de réponse »): the provider's TMDB poster of the batch's names only, read
 * through their title index in a second query — the same rows (shown catalog,
 * category, « Seulement le français ») as the batch, so the same poster —
 * instead of testing every row's poster before the batch is cut (measured on a
 * copy of Hugo's profile, 29 Nov 2026: 259 → 333 ms for that pass's query).
 * The unary « + » keeps SQLite off the type index, which holds nearly every
 * row, so that it walks the title index instead.
 */
export async function providerPostersOf(
    db: AppDatabase,
    rows: ReadonlyArray<{ title: string }>
): Promise<Map<string, string>> {
    if (rows.length === 0) return new Map();
    const titles = JSON.stringify([...new Set(rows.map((row) => row.title))]);
    const found = (await db.all(sql`
        SELECT c.title AS title, c.type AS type,
               MAX(c.poster_url) AS providerPoster
        FROM content AS c
        INNER JOIN categories AS cat ON c.category_id = cat.id
        WHERE c.title IN (SELECT value FROM json_each(${titles}))
          AND +c.type IN ('movie', 'series')
          AND c.poster_url LIKE ${TMDB_POSTER_URL_PATTERN}
          AND ${enabledXtreamCatalogCondition(sql`cat.playlist_id`, sql`c.type`)}
          AND cat.hidden = 0
          ${frenchContentSql(sql`c.title`, sql`cat.name`)}
        GROUP BY c.title, c.type
    `)) as {
        title: string;
        type: TmdbCardTitleCandidate['type'];
        providerPoster: string;
    }[];
    return new Map(
        found.map((row) => [`${row.type}|${row.title}`, row.providerPoster])
    );
}

/**
 * One write for a batch of verdicts; the search's names are read again.
 * C161 c: a verdict that tells its poster writes it beside its name
 * (« cardPoster:<the provider's name> », `tmdb_id` the match it belongs to,
 * `payload` TMDB's file or null); one that does not leaves the last one.
 */
export async function setTmdbCardTitles(
    db: AppDatabase,
    language: string,
    verdicts: readonly TmdbCardTitleVerdict[]
): Promise<{ success: boolean; saved: number }> {
    const fetchedAt = new Date().toISOString();
    const kept = verdicts.filter((verdict) => verdict.title);
    const row = (
        verdict: TmdbCardTitleVerdict,
        prefix: string,
        payload: string | null | undefined
    ) => ({
        mediaType: mediaTypeOf(verdict.type),
        lookupKey: `${prefix}${verdict.title}`,
        language,
        tmdbId: verdict.tmdbId,
        payload: payload?.trim() || null,
        fetchedAt,
    });
    const values = [
        // 3B-TITRES-TMDB-INVISIBLE: the name without its direction marks;
        // one made only of them is none. The poster is written as given.
        ...kept.map((verdict) =>
            row(
                verdict,
                CARD_TITLE_LOOKUP_PREFIX,
                withoutDirectionMarks(verdict.name ?? '')
            )
        ),
        ...kept
            .filter((verdict) => verdict.poster !== undefined)
            .map((verdict) =>
                row(verdict, CARD_POSTER_LOOKUP_PREFIX, verdict.poster)
            ),
    ];
    if (values.length > 0) {
        await db
            .insert(schema.tmdbMetadata)
            .values(values)
            .onConflictDoUpdate({
                target: [
                    schema.tmdbMetadata.mediaType,
                    schema.tmdbMetadata.lookupKey,
                    schema.tmdbMetadata.language,
                ],
                set: {
                    tmdbId: sql`excluded.tmdb_id`,
                    payload: sql`excluded.payload`,
                    fetchedAt: sql`excluded.fetched_at`,
                },
            });
    }
    await writeCardOriginals(db, language, kept, fetchedAt);
    await readFrenchNamesAgain(db);
    return { success: true, saved: kept.length };
}

/** The most titles the cards ask about in one call (C161 c). */
export const CARD_POSTER_ASK_LIMIT = 200;

/**
 * C161 c (Hugo, 28 Nov 2026 at 01:30: « 161 C »): what the database knows of
 * each card's poster, in the order asked — TMDB's file (`path`, null: none,
 * or no confident match); `askId` the match whose poster was never kept,
 * asked once by its number; `judged` false while the pass has not judged the
 * name in that type. One read on the table's unique index.
 */
export async function getTmdbCardPosters(
    db: AppDatabase,
    language: string,
    titles: readonly TmdbCardTitleCandidate[]
): Promise<TmdbCardPosterAnswer[]> {
    const asked = titles.slice(0, CARD_POSTER_ASK_LIMIT);
    if (asked.length === 0) return [];
    const keys = [
        ...new Set(
            asked.flatMap(({ title }) => [
                `${CARD_TITLE_LOOKUP_PREFIX}${title}`,
                `${CARD_POSTER_LOOKUP_PREFIX}${title}`,
            ])
        ),
    ];
    const rows = await db
        .select({
            mediaType: schema.tmdbMetadata.mediaType,
            lookupKey: schema.tmdbMetadata.lookupKey,
            tmdbId: schema.tmdbMetadata.tmdbId,
            payload: schema.tmdbMetadata.payload,
        })
        .from(schema.tmdbMetadata)
        .where(
            and(
                inArray(schema.tmdbMetadata.mediaType, ['movie', 'tv']),
                inArray(schema.tmdbMetadata.lookupKey, keys),
                eq(schema.tmdbMetadata.language, language)
            )
        );
    const found = new Map(
        rows.map((row) => [`${row.mediaType}\n${row.lookupKey}`, row])
    );
    return asked.map(({ title, type }) => {
        const media = mediaTypeOf(type);
        const match = found.get(
            `${media}\n${CARD_TITLE_LOOKUP_PREFIX}${title}`
        );
        if (!match) return { path: null, askId: null, judged: false };
        if (match.tmdbId === null)
            return { path: null, askId: null, judged: true };
        const poster = found.get(
            `${media}\n${CARD_POSTER_LOOKUP_PREFIX}${title}`
        );
        return poster && poster.tmdbId === match.tmdbId
            ? {
                  path: poster.payload?.trim() || null,
                  askId: null,
                  judged: true,
              }
            : { path: null, askId: match.tmdbId, judged: true };
    });
}

interface FrenchName {
    readonly title: string;
    readonly folded: string;
    /** Its glued form (`normalizeGluedSearchText`), when it differs. */
    readonly glued: string | null;
}

/**
 * The names the searches read, folded once, in the worker's memory: read at
 * its first request (`readFrenchNamesOnce`), again after each write and after
 * « Vider le cache TMDB » — never by a search, which only awaits a read in
 * flight. None until then.
 */
let frenchNames: Promise<readonly FrenchName[]> = Promise.resolve([]);
let frenchNamesRead = false;

/** The worker's first request starts the read, outside any search. */
export function readFrenchNamesOnce(db: AppDatabase): void {
    if (!frenchNamesRead) void readFrenchNamesAgain(db);
}

/** After a write or « Vider le cache TMDB »; a failed read is tried again. */
export function readFrenchNamesAgain(db: AppDatabase): Promise<unknown> {
    frenchNamesRead = true;
    frenchNames = readFrenchNames(db).catch((error) => {
        console.warn('[S1-7] French names unread:', error);
        frenchNamesRead = false;
        return [];
    });
    return frenchNames;
}

/** « Vider le cache TMDB » begins: its names go with its rows. */
export function forgetFrenchNames(): void {
    frenchNames = Promise.resolve([]);
}

/**
 * The provider's names whose French name the search finds, with that score
 * (lower is better), at most `FRENCH_NAME_SEARCH_LIMIT`: their rows join the
 * search's own. Read in memory, never per row in SQL (the trap of S1-6), never
 * a query of the search's own. Every language's rows count: a name is a name,
 * whatever the app's language.
 */
export async function providerTitlesNamedLike(
    searchTerm: string
): Promise<Map<string, number>> {
    const searchText = normalizeSearchMatchText(searchTerm);
    const found = new Map<string, number>();
    if (!searchText) return found;
    // Every match holds each word searched (each branch of the score does):
    // a name without the longest one is passed over before being split into
    // words — the same names found, 13-24 ms down to 1-3.6 for 18 615 names
    // (the bench of 25 Nov 2026 at 19:47, both ways in turn, 3 passes).
    const longestOf = (text: string) =>
        text
            .split(' ')
            .reduce(
                (kept, word) => (word.length > kept.length ? word : kept),
                ''
            );
    const longest = longestOf(searchText);
    // 3R-RECHERCHE-SANS-ACCENTS-F5: a name missed as written is compared
    // glued too (« lhomme » → « L'Homme… »), like the provider's names.
    const gluedSearch = normalizeGluedSearchText(searchTerm);
    const gluedLongest = longestOf(gluedSearch);
    for (const name of await frenchNames) {
        let score = name.folded.includes(longest)
            ? scoreNormalizedSearchText(name.folded, searchText)
            : null;
        if (
            score === null &&
            (name.glued !== null || gluedSearch !== searchText)
        ) {
            const glued = name.glued ?? name.folded;
            score = glued.includes(gluedLongest)
                ? scoreNormalizedSearchText(glued, gluedSearch)
                : null;
        }
        if (score === null) continue;
        const known = found.get(name.title);
        if (known === undefined || score < known) found.set(name.title, score);
    }
    if (found.size <= FRENCH_NAME_SEARCH_LIMIT) return found;
    return new Map(
        [...found]
            .sort((a, b) => a[1] - b[1])
            .slice(0, FRENCH_NAME_SEARCH_LIMIT)
    );
}

/**
 * Idea 115: the provider's names whose French name is near what was typed,
 * each with that score, the nearest of its names kept. In memory too.
 */
export async function providerTitlesNear({
    mayBe,
    scoreOf,
}: NearTitleRound): Promise<Map<string, NearTitleScore>> {
    const found = new Map<string, NearTitleScore>();
    for (const { title, folded } of await frenchNames) {
        if (mayBe(folded)) keepNearest(found, title, scoreOf(folded));
    }
    return found;
}

/** C320 b: with the matches' original titles (`tmdb-card-originals.operations.ts`). */
async function readFrenchNames(db: AppDatabase): Promise<FrenchName[]> {
    const rows = await searchedNameRows(db);
    return namesWithoutMarks(rows).map(([title, name]) => {
        const folded = normalizeSearchMatchText(name);
        const glued = hasWordJoiner(name)
            ? normalizeGluedSearchText(name)
            : folded;
        return { title, folded, glued: glued === folded ? null : glued };
    });
}

/**
 * An account's search (`searchContent`): its rows under those provider's
 * names, through the same account, types and filters (`conditions`).
 */
export async function selectContentNamedInFrench(
    db: AppDatabase,
    titles: ReadonlyMap<string, number>,
    conditions: SQL[]
) {
    if (titles.size === 0) return [];
    return db
        .select(selectContentFields())
        .from(schema.content)
        .innerJoin(
            schema.categories,
            eq(schema.content.categoryId, schema.categories.id)
        )
        .where(
            and(
                ...conditions,
                inArray(schema.content.title, [...titles.keys()])
            )
        )
        .limit(FRENCH_NAME_SEARCH_LIMIT);
}
