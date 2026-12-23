import { sql, type SQL } from 'drizzle-orm';
import {
    normalizeTitleKeys,
    titleIndexWords,
    titleYearsCompatible,
    type VodSourceCandidateRow,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { hiddenCopiesBeside } from './title-sources-hidden-copies';
import { ownCopiesBeside } from './title-sources-own-copies';
import { buildFtsMatchQuery, titleWordsCondition } from './title-sources-words';

/**
 * VOD multi-source discovery: find the SAME movie in the user's other
 * playlists.
 *
 * Deliberately not built on `pickTitleMatch()` — that helper resolves a
 * lookup to the ONE best row, because the Similar/trending/actor rails only
 * need "where can I play this". Here every copy in every playlist is a
 * distinct, selectable source, so all of them are returned.
 *
 * Scope is Xtream-only: Stalker items never reach the `content` table (they
 * would need a live authenticated portal search), and M3U playlists are stored
 * as a JSON blob whose search path forces `content_type: 'live'`.
 */

const CANDIDATE_LIMIT = 60;

/** A row as it comes back from SQLite, before match confirmation. */
interface TitleSourceRow {
    content_id: number;
    title: string;
    xtream_id: number;
    poster_url: string | null;
    category_xtream_id: number;
    playlist_id: string;
    playlist_name: string;
    /**
     * Visible category names for this row: `group_concat`-joined on the FTS
     * tier, which returns one row per stream, and a single name on the scan
     * tier, which returns one row per category. Both are read through
     * `splitCategoryNames`, and the caller merges them per stream.
     */
    category_names: string | null;
}

/**
 * The separator for aggregated category names. `group_concat`'s default `,`
 * appears in real category names ("Action, Adventure"), so splitting on it
 * would shred them; the ASCII unit separator cannot. Written as `char(31)` in
 * SQL and `\u001f` in the split.
 */
const CATEGORY_NAME_SEPARATOR = '\u001f';

/**
 * Aggregated category names back into a list. Duplicates are dropped here
 * rather than with `DISTINCT` in SQL, because SQLite refuses a custom
 * separator on a DISTINCT aggregate — and duplicate names change nothing for
 * a reader that only compares language prefixes.
 */
function splitCategoryNames(aggregated: string | null): string[] {
    if (!aggregated) {
        return [];
    }

    const names: string[] = [];
    for (const raw of aggregated.split(CATEGORY_NAME_SEPARATOR)) {
        const name = raw.trim();
        if (name && !names.includes(name)) {
            names.push(name);
        }
    }
    return names;
}

export interface FindTitleSourcesRequest {
    title: string;
    /** Known release year of the movie being viewed, when available. */
    year?: number | null;
    /** The playlist the user is already on — never returned as an alternative. */
    excludePlaylistId?: string | null;
    /**
     * One stream id inside that playlist to keep anyway.
     *
     * A pin can point at another copy of the film in the playlist the user is
     * currently on. Excluding the playlist wholesale would drop the pinned row
     * from the list, and the explicit preference would be silently ignored.
     */
    keepContentId?: number | null;
    /**
     * The film open in that playlist: its other copies there are its sources
     * too (idea 118, `title-sources-own-copies.ts`), and so are those
     * « N'afficher que le français » hides beside it (C614 A,
     * `title-sources-hidden-copies.ts`).
     */
    currentContentId?: number | null;
}

/**
 * A year written in brackets — "Dune (1984)", the commonest catalog form.
 *
 * `normalizeTitleKeys` strips bracketed segments wholesale, because they
 * usually hold quality and language tags. A year written that way therefore
 * survives in neither key, and both Dunes normalize to exactly "dune" — which
 * the exact tier accepts without ever consulting the year, so failover could
 * switch the user to the other film entirely.
 */
export function bracketedYear(title: string): number | null {
    const match = title.match(/[([{]\s*(19\d{2}|20\d{2})\s*[)\]}]/);
    return match ? Number(match[1]) : null;
}

/**
 * The playlist the user is already on, removed IN SQL.
 *
 * Filtering it out afterwards is not enough: a playlist that lists the film in
 * a dozen categories would spend the whole row budget on rows that are then
 * all discarded, and the alternatives it was supposed to make room for would
 * never be read at all.
 */
function excludePlaylistClause(
    excludePlaylistId: string | null | undefined,
    keepContentId: number | null | undefined
): SQL {
    if (!excludePlaylistId) {
        return sql``;
    }

    return typeof keepContentId === 'number'
        ? sql`AND (cat.playlist_id <> ${excludePlaylistId} OR c.xtream_id = ${keepContentId})`
        : sql`AND cat.playlist_id <> ${excludePlaylistId}`;
}

/**
 * Whether the search can find anything: with the open account alone and no
 * copy of it to keep, every row is left out — after the whole library was
 * searched, or read from end to end for a title as short as « It »
 * (5-FICHES-AUTRES-VERSIONS-POUR-RIEN-F4). The account's own other copies are
 * read apart, below.
 */
async function mayBeElsewhere(
    db: AppDatabase,
    { excludePlaylistId, keepContentId }: FindTitleSourcesRequest
): Promise<boolean> {
    if (!excludePlaylistId || typeof keepContentId === 'number') {
        return true;
    }
    const others = await db.all(sql`
        SELECT 1 FROM playlists
        WHERE type = 'xtream' AND id <> ${excludePlaylistId}
        LIMIT 1
    `);
    return others.length > 0;
}

/**
 * The trigram tokenizer cannot index tokens shorter than three characters, so
 * a title like "Up", "It" or "Us" produces an empty MATCH expression. Those are
 * real movies, and silently returning nothing for them means the chip never
 * appears. This fallback scans instead — slower, and only reachable for the
 * handful of titles FTS structurally cannot serve.
 *
 * The predicate is a WORD-boundary match, not a substring one: `LIKE '%it%'`
 * matches "Titanic" and "The Italian Job", so noise could crowd out the real
 * "It" entirely. Padding both sides lets one GLOB pattern cover the start,
 * middle and end of the title at once.
 *
 * And it takes NO row limit, unlike the FTS path. FTS ranks by relevance, so
 * a window keeps the best rows; a scan can only order by title, so a window
 * silently decides which valid sources the user is allowed to see. It is also
 * a false economy — the GLOB cannot use an index, so SQLite reads every row
 * either way and a `LIMIT` saves only transfer. What bounds this instead is
 * the predicate: reaching here means the movie's whole title is one or two
 * characters, and only films carrying that exact word come back. Rows arrive
 * shortest-title-first because a match is the title plus decoration
 * ("IT (2017) 1080p").
 *
 * Still a necessary-not-sufficient filter — `normalizeTitleKeys` below is what
 * confirms a match.
 */
function scanCandidateQuery(
    base: string,
    rawTitle: string,
    excludePlaylist: SQL
) {
    // Deliberately NOT grouped, unlike the FTS tier. `content` is unique per
    // (category, type, stream), so one stream sitting in several categories
    // is several rows and nothing forces their titles to agree. Grouping
    // would hand SQLite a free choice of which title to keep, and the
    // normalized confirmation below would then reject the whole stream on a
    // title that a sibling row would have matched — the source vanishes.
    // The FTS tier can afford the grouping because its window makes it
    // necessary; this tier takes no window at all, so it keeps every row and
    // merges their category names afterwards.
    return sql`
        SELECT
            c.id AS content_id,
            c.title AS title,
            c.xtream_id AS xtream_id,
            c.poster_url AS poster_url,
            cat.xtream_id AS category_xtream_id,
            cat.playlist_id AS playlist_id,
            p.name AS playlist_name,
            cat.name AS category_names
        FROM content AS c
        INNER JOIN categories AS cat ON c.category_id = cat.id
        INNER JOIN playlists AS p ON cat.playlist_id = p.id
        WHERE c.type = 'movie'
        AND cat.hidden = 0
        AND p.type = 'xtream'
        AND ${titleWordsCondition(base, rawTitle)}
        ${excludePlaylist}
        ORDER BY LENGTH(c.title), c.title
    `;
}

/**
 * The relevance-ranked path, and the only one still taking a window.
 *
 * One playlist can list a film in dozens of categories, and those rows are
 * identically ranked — enough of them would fill the window before another
 * playlist was ever read. The TypeScript pass collapses them afterwards,
 * which cannot recover what the query never returned, so the collapse has to
 * happen first: one row per `(playlist_id, xtream_id)`, then the limit.
 */
function ftsCandidateQuery(matchQuery: string, excludePlaylist: SQL) {
    return sql`
        SELECT
            c.id AS content_id,
            c.title AS title,
            c.xtream_id AS xtream_id,
            c.poster_url AS poster_url,
            cat.xtream_id AS category_xtream_id,
            cat.playlist_id AS playlist_id,
            p.name AS playlist_name,
            group_concat(cat.name, char(31)) AS category_names
        FROM content_title_fts
        INNER JOIN content AS c ON c.id = content_title_fts.rowid
        INNER JOIN categories AS cat ON c.category_id = cat.id
        INNER JOIN playlists AS p ON cat.playlist_id = p.id
        WHERE content_title_fts MATCH ${matchQuery}
        AND c.type = 'movie'
        AND cat.hidden = 0
        AND p.type = 'xtream'
        ${excludePlaylist}
        GROUP BY cat.playlist_id, c.xtream_id
        ORDER BY rank, c.title
        LIMIT ${CANDIDATE_LIMIT}
    `;
}

export async function findTitleSources(
    db: AppDatabase,
    request: FindTitleSourcesRequest
): Promise<VodSourceCandidateRow[]> {
    const rawTitle = request?.title;
    if (typeof rawTitle !== 'string' || rawTitle.trim() === '') {
        return [];
    }

    const wanted = normalizeTitleKeys(rawTitle);
    if (!wanted.base) {
        return [];
    }

    // The year the caller knows, falling back to a release tag on the title
    // in either of the two forms providers write it.
    const wantedYear =
        request.year ?? wanted.trailingYear ?? bracketedYear(rawTitle);

    // Search on the year-stripped form so a portal that tags the year and one
    // that does not still find each other; the year gate below re-tightens it.
    // By the words the index holds whole: a piece of one finds nothing.
    const words = titleIndexWords(wanted.base, rawTitle) || wanted.base;
    const matchQuery = buildFtsMatchQuery(words);

    const excludePlaylist = excludePlaylistClause(
        request.excludePlaylistId,
        request.keepContentId
    );

    let rows: TitleSourceRow[] = [];
    try {
        if (await mayBeElsewhere(db, request)) {
            rows = (await db.all(
                matchQuery
                    ? ftsCandidateQuery(matchQuery, excludePlaylist)
                    : scanCandidateQuery(words, rawTitle, excludePlaylist)
            )) as TitleSourceRow[];
        }
    } catch {
        // Malformed FTS query for exotic titles — no sources, not a crash
        return [];
    }

    const matches: VodSourceCandidateRow[] = [];
    // One playlist can list the same film in several categories; the user
    // thinks of that as one source.
    const seen = new Set<string>();
    // Every category the stream sits in AMONG THE ROWS THE QUERY MATCHED,
    // merged. The FTS tier already joined those into one row, so this is a
    // no-op there; the scan tier returns a row per category and must not
    // group (see `scanCandidateQuery`), so this is where its names come
    // together. Rows the confirmation later rejects still contribute — a
    // differently titled sibling row is the same stream, and its category
    // says the same thing about the language.
    //
    // A sibling row whose title did NOT match is invisible here, so a stream
    // listed under a localized title in another category can look
    // unanimous when it is not. That is deliberate. The field is a guess
    // feeding a chip and a browse filter — ranking and failover cannot reach
    // it — and completing it costs real latency: measured on a 3.9 GB
    // catalog, resolving every category through a correlated subquery takes
    // the discovery query from 0.74 s to 2.0 s, and a second bounded lookup
    // for the same 60 streams takes 19.7 s. A detail page pays that on every
    // open, to correct a cosmetic guess in a shape that occurs 0 times in
    // 2.7M rows.
    const categoryNames = new Map<string, string[]>();
    for (const row of rows) {
        const key = `${row.playlist_id}:${row.xtream_id}`;
        const names = categoryNames.get(key) ?? [];
        for (const name of splitCategoryNames(row.category_names)) {
            if (!names.includes(name)) {
                names.push(name);
            }
        }
        categoryNames.set(key, names);
    }

    for (const row of rows) {
        // SQL already excluded these; this keeps the guarantee a property of
        // the function rather than of one WHERE clause — minus the one copy
        // the caller asked to keep.
        if (
            request.excludePlaylistId &&
            row.playlist_id === request.excludePlaylistId &&
            row.xtream_id !== request.keepContentId
        ) {
            continue;
        }

        const rowKeys = normalizeTitleKeys(row.title);
        const rowBracketedYear = bracketedYear(row.title);
        const rowYear = rowKeys.trailingYear ?? rowBracketedYear;
        // Two films share a title far too often for this to be optional, and
        // it applies to BOTH tiers: "Dune (1984)" normalizes to exactly the
        // same string as "Dune", so an exact match says nothing about which
        // film it is. When each side states a year and they disagree, it is
        // not the same movie. An unknown year still never blocks.
        const yearsAgree = titleYearsCompatible(rowYear, wantedYear);
        // The exact tier reads only the BRACKETED year, though. Reaching it
        // means both titles are the same string, so any trailing four digits
        // belong to both — and comparing a number that is part of the NAME
        // against a release year from metadata rejects the very copy it was
        // meant to confirm: "Blade Runner 2049" against a stated 2017 vanishes
        // the moment enrichment lands. Brackets are never part of a name, so
        // that form still decides.
        const exactYearsAgree = titleYearsCompatible(
            rowBracketedYear,
            wantedYear
        );
        const exactMatch =
            rowKeys.exact !== '' &&
            rowKeys.exact === wanted.exact &&
            exactYearsAgree;
        const baseMatch =
            !exactMatch && rowKeys.base === wanted.base && yearsAgree;

        if (!exactMatch && !baseMatch) {
            continue;
        }

        const dedupeKey = `${row.playlist_id}:${row.xtream_id}`;
        if (seen.has(dedupeKey)) {
            continue;
        }
        seen.add(dedupeKey);

        matches.push({
            playlistId: row.playlist_id,
            playlistName: row.playlist_name,
            categoryId: row.category_xtream_id,
            xtreamId: row.xtream_id,
            title: row.title,
            posterUrl: row.poster_url,
            matchConfidence: exactMatch ? 'exact' : 'fuzzy',
            year: rowYear,
            categoryNames: categoryNames.get(dedupeKey) ?? [],
        });
    }

    const openFilm = [
        request.excludePlaylistId,
        request.currentContentId,
    ] as const;
    for (const { row, categoryNames: names } of [
        ...(await hiddenCopiesBeside(db, ...openFilm)),
        ...(await ownCopiesBeside(db, ...openFilm)),
    ]) {
        const dedupeKey = `${row.playlist_id}:${row.xtream_id}`;
        if (seen.has(dedupeKey)) {
            continue;
        }
        seen.add(dedupeKey);
        matches.push({
            playlistId: row.playlist_id,
            playlistName: row.playlist_name,
            categoryId: row.category_xtream_id,
            xtreamId: row.xtream_id,
            title: row.title,
            posterUrl: row.poster_url,
            // The same film, not the title guess « fuzzy » flags with « ~ »:
            // the listening proved it — by its name in the same year, or by
            // TMDB's number —, or only the picture's quality tells them apart.
            matchConfidence: 'exact',
            year:
                normalizeTitleKeys(row.title).trailingYear ??
                bracketedYear(row.title),
            categoryNames: names,
        });
    }

    return matches;
}
